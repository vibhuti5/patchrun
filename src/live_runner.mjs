/**
 * Real Playwright live runner for `patchrun run <workflow.ts> --trace <trace.json> --live [--url <override>] [--storage <auth.json>] [--heal]`.
 * Executes compiled semantic locators in real Chromium, strips live rendered DOM on failure,
 * heals broken selectors, re-verifies in-browser, and emits a git-apply unified diff.
 */

import fs from 'node:fs';
import path from 'node:path';
import { formatLocatorExpr } from './compiler.mjs';
import { extractInteractiveElements } from './dom_diff.mjs';
import { healStep, buildUnifiedDiff } from './healer.mjs';

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    throw new Error(
      'Playwright is not installed. Run:\n  npm install -D playwright && npx playwright install chromium'
    );
  }
}

function resolvePwLocator(page, loc) {
  if (loc.kind === 'testId') return page.getByTestId(loc.value);
  if (loc.kind === 'label') return page.getByLabel(loc.value);
  if (loc.kind === 'placeholder') return page.getByPlaceholder(loc.value);
  if (loc.kind === 'role') return page.getByRole(loc.value, loc.name ? { name: loc.name } : undefined);
  return page.locator(loc.value);
}

async function execStep(page, step, loc, timeout = 3000) {
  const target = resolvePwLocator(page, loc);
  await target.waitFor({ state: 'visible', timeout });
  if (step.action === 'fill') await target.fill(step.value ?? '', { timeout });
  else if (step.action === 'select') await target.selectOption(step.value ?? '', { timeout });
  else if (step.action === 'click') await target.click({ timeout });
}

export async function runLiveWorkflow({
  rootDir,
  tracePath,
  workflowPath,
  urlOverride,
  storagePath,
  shouldHeal = false,
  headless = true,
  timeout = 1800,
}) {
  const { chromium } = await loadPlaywright();
  const trace = JSON.parse(fs.readFileSync(tracePath, 'utf-8'));
  const originalCode = fs.readFileSync(workflowPath, 'utf-8');
  const targetUrl = urlOverride || trace.url;

  const launchOpts = { headless };
  if (process.env.PATCHRUN_CHROMIUM) {
    launchOpts.executablePath = process.env.PATCHRUN_CHROMIUM;
  }
  const browser = await chromium.launch(launchOpts);
  const ctxOpts = {};
  if (storagePath && fs.existsSync(storagePath)) {
    ctxOpts.storageState = storagePath;
  }
  const context = await browser.newContext(ctxOpts);
  const page = await context.newPage();

  console.log(`\n[live] Target: ${targetUrl} | Auth state: ${ctxOpts.storageState ? storagePath : 'none'} | Heal: ${shouldHeal ? 'ON' : 'OFF'}`);
  await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
  // Prevent demo/test forms from navigating away mid-flow when testing static fixtures
  if (targetUrl.startsWith('file://')) {
    await page.evaluate(() => {
      document.querySelector('form')?.addEventListener('submit', (e) => e.preventDefault());
    });
  }

  let updatedCode = originalCode;
  let totalCost = 0;
  let healedCount = 0;
  let failedCount = 0;

  for (const step of trace.steps) {
    const primary = step.locators[0];
    try {
      await execStep(page, step, primary, timeout);
      console.log(`  PASS  [${step.id}] ${step.action.toUpperCase()} via ${formatLocatorExpr(primary)} ($0.0000)`);
      continue;
    } catch {
      console.log(`  FAIL  [${step.id}] Broken/timed-out locator: ${formatLocatorExpr(primary)}`);
    }

    if (!shouldHeal) {
      failedCount++;
      continue;
    }

    // Include open shadow DOM markup alongside light DOM when healing
    const liveHtml = await page.evaluate(() => {
      function serialize(node) {
        if (!node || !node.shadowRoot) return '';
        let extra = '';
        for (const el of node.shadowRoot.querySelectorAll('*')) {
          extra += el.outerHTML || '';
          if (el.shadowRoot) extra += serialize(el);
        }
        return extra;
      }
      let shadowMarkup = '';
      for (const el of document.querySelectorAll('*')) {
        if (el.shadowRoot) shadowMarkup += serialize(el);
      }
      return document.documentElement.outerHTML + '\n' + shadowMarkup;
    });
    const elements = extractInteractiveElements(liveHtml);
    const fix = await healStep(step, elements);
    if (!fix) {
      console.log(`  UNHEALED [${step.id}] No candidate selector found.`);
      failedCount++;
      continue;
    }

    try {
      await execStep(page, step, fix.locator, Math.max(timeout, 2500));
    } catch {
      console.log(`  UNHEALED [${step.id}] Candidate ${formatLocatorExpr(fix.locator)} failed live re-verification.`);
      failedCount++;
      continue;
    }

    const oldExpr = formatLocatorExpr(primary);
    const newExpr = formatLocatorExpr(fix.locator);
    totalCost += fix.estimatedCostUsd;
    const matchCount = updatedCode.split(oldExpr).length - 1;
    if (matchCount === 0) {
      console.log(`  UNHEALED [${step.id}] Repaired locator ${newExpr} verified live, but "${oldExpr}" was not found in ${path.basename(workflowPath)} (trace/workflow mismatch).`);
      failedCount++;
      continue;
    }
    const nextCode = updatedCode.replaceAll(oldExpr, newExpr);
    if (nextCode === updatedCode) {
      console.log(`  UNHEALED [${step.id}] Replacing "${oldExpr}" produced no change in ${path.basename(workflowPath)}.`);
      failedCount++;
      continue;
    }
    updatedCode = nextCode;
    healedCount++;
    console.log(`  HEAL  [${step.id}] ${oldExpr}  -->  ${newExpr}  (${matchCount} replacement(s), provider=${fix.provider}, est=$${fix.estimatedCostUsd.toFixed(4)})`);
    console.log(`  PASS  [${step.id}] Verified in live Chromium and patched workflow diff.`);
  }

  await browser.close();

  console.log(`\n[summary] Healed=${healedCount} | Failed=${failedCount} | Total LLM Cost=$${totalCost.toFixed(4)}`);

  if (healedCount > 0) {
    const relWorkflow = path.relative(rootDir, workflowPath).replace(/\\/g, '/');
    const diff = buildUnifiedDiff(relWorkflow, originalCode, updatedCode);
    if (!diff.trim()) {
      console.log('[patch] Skipped writing empty patch (no diff produced).');
    } else {
      const patchPath = path.join(rootDir, 'patches', `${trace.name}.patch`);
      fs.mkdirSync(path.dirname(patchPath), { recursive: true });
      fs.writeFileSync(patchPath, diff, 'utf-8');
      console.log(`[patch] Wrote reviewable git diff to ${path.relative(rootDir, patchPath)}`);
      console.log(`\n${diff}`);
    }
  }

  return failedCount === 0 ? 0 : 1;
}
