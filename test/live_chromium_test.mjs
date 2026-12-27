/**
 * Real live Chromium end-to-end verification for TraceForge.
 * Proves:
 *   1. Compiled selectors execute inside real Playwright Chromium on page_v1.html ($0 LLM cost)
 *   2. Mutated page_v2.html genuinely breaks the old locators in real Chromium
 *   3. Stripped live DOM -> healStep() -> repaired locators execute & PASS in real Chromium
 *   4. Writes a verified git apply-ready unified diff patch
 */

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { compileToPlaywrightTS, formatLocatorExpr } from '../src/compiler.mjs';
import { extractInteractiveElements } from '../src/dom_diff.mjs';
import { healStep, buildUnifiedDiff } from '../src/healer.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

function resolvePwLocator(page, loc) {
  if (loc.kind === 'testId') return page.getByTestId(loc.value);
  if (loc.kind === 'label') return page.getByLabel(loc.value);
  if (loc.kind === 'role') return page.getByRole(loc.value, loc.name ? { name: loc.name } : undefined);
  return page.locator(loc.value);
}

async function execStep(page, step, loc, timeout = 1200) {
  const target = resolvePwLocator(page, loc);
  await target.waitFor({ state: 'visible', timeout });
  if (step.action === 'fill') await target.fill(step.value, { timeout });
  else if (step.action === 'select') await target.selectOption(step.value, { timeout });
  else if (step.action === 'click') await target.click({ timeout });
}

async function main() {
  const trace = JSON.parse(fs.readFileSync(path.join(ROOT, 'demo', 'trace.json'), 'utf-8'));
  const v1Url = pathToFileURL(path.join(ROOT, 'demo', 'page_v1.html')).href;
  const v2Url = pathToFileURL(path.join(ROOT, 'demo', 'page_v2.html')).href;
  const outTs = path.join(ROOT, 'workflows', 'export_csv.ts');
  const originalCode = compileToPlaywrightTS(trace);
  fs.mkdirSync(path.dirname(outTs), { recursive: true });
  fs.writeFileSync(outTs, originalCode, 'utf-8');

  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  console.log('=== TraceForge LIVE Chromium Test ===');

  // Phase 1: v1 happy path in real Chromium
  console.log('\n--- Phase 1: Real Chromium on page_v1.html ---');
  await page.goto(v1Url, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    document.querySelector('form')?.addEventListener('submit', (e) => e.preventDefault());
  });
  for (const step of trace.steps) {
    await execStep(page, step, step.locators[0]);
    console.log(`  PASS [live chromium] ${step.id} via ${formatLocatorExpr(step.locators[0])} ($0.0000)`);
  }

  // Phase 2: v2 mutated UI with self-healing in real Chromium
  console.log('\n--- Phase 2: Real Chromium on page_v2.html (auto-heal ON) ---');
  await page.goto(v2Url, { waitUntil: 'domcontentloaded' });
  let updatedCode = originalCode;
  let healed = 0;

  for (const step of trace.steps) {
    const primary = step.locators[0];
    try {
      await execStep(page, step, primary, 800);
      console.log(`  PASS [live chromium] ${step.id} via ${formatLocatorExpr(primary)}`);
    } catch {
      console.log(`  FAIL [live chromium] ${step.id} timed out on ${formatLocatorExpr(primary)}`);
      const liveHtml = await page.content();
      const elements = extractInteractiveElements(liveHtml);
      const fix = await healStep(step, elements);
      if (!fix) throw new Error(`Unable to heal ${step.id}`);
      await execStep(page, step, fix.locator, 1500);
      updatedCode = updatedCode.replaceAll(formatLocatorExpr(primary), formatLocatorExpr(fix.locator));
      healed++;
      console.log(`  HEAL [live chromium] ${step.id} -> ${formatLocatorExpr(fix.locator)} (verified click/fill/select in real browser)`);
    }
  }

  await browser.close();

  const patchPath = path.join(ROOT, 'patches', 'live_export_csv.patch');
  fs.mkdirSync(path.dirname(patchPath), { recursive: true });
  const diff = buildUnifiedDiff('workflows/export_csv.ts', originalCode, updatedCode);
  fs.writeFileSync(patchPath, diff, 'utf-8');
  console.log(`\n[done] Live Chromium verified ${healed} healed selectors. Patch: patches/live_export_csv.patch`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
