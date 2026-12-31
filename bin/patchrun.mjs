#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { compileToPlaywrightTS, formatLocatorExpr } from '../src/compiler.mjs';
import { extractInteractiveElements, matchLocator } from '../src/dom_diff.mjs';
import { healStep, buildUnifiedDiff } from '../src/healer.mjs';
import { recordLiveTrace } from '../src/recorder.mjs';
import { runLiveWorkflow } from '../src/live_runner.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

function ensureDir(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function cmdCompile(tracePath, outPath) {
  const trace = JSON.parse(fs.readFileSync(tracePath, 'utf-8'));
  const tsCode = compileToPlaywrightTS(trace);
  ensureDir(outPath);
  fs.writeFileSync(outPath, tsCode, 'utf-8');
  console.log(`[compile] Generated ${path.relative(ROOT, outPath)} (${trace.steps.length} deterministic steps, $0 runtime LLM cost)`);
  return { trace, tsCode };
}

async function cmdRun(tracePath, workflowPath, fixturePath, shouldHeal) {
  const trace = JSON.parse(fs.readFileSync(tracePath, 'utf-8'));
  const originalCode = fs.readFileSync(workflowPath, 'utf-8');
  const html = fs.readFileSync(fixturePath, 'utf-8');
  const elements = extractInteractiveElements(html);

  let updatedCode = originalCode;
  let totalCost = 0;
  let healedCount = 0;
  let failedCount = 0;

  console.log(`\n[run] Target: ${path.basename(fixturePath)} | Stripped interactive elements: ${elements.length} | Heal: ${shouldHeal ? 'ON' : 'OFF'}`);

  for (const step of trace.steps) {
    const primary = step.locators[0];
    const matched = matchLocator(primary, elements);
    if (matched) {
      console.log(`  PASS  [${step.id}] ${step.action.toUpperCase()} via ${formatLocatorExpr(primary)} ($0.0000)`);
      continue;
    }

    console.log(`  FAIL  [${step.id}] Broken locator: ${formatLocatorExpr(primary)}`);
    if (!shouldHeal) {
      failedCount++;
      continue;
    }

    const fix = await healStep(step, elements);
    if (!fix || !matchLocator(fix.locator, elements)) {
      console.log(`  UNHEALED [${step.id}] Could not verify replacement selector.`);
      failedCount++;
      continue;
    }

    const oldExpr = formatLocatorExpr(primary);
    const newExpr = formatLocatorExpr(fix.locator);
    totalCost += fix.estimatedCostUsd;
    const matchCount = updatedCode.split(oldExpr).length - 1;
    if (matchCount === 0) {
      console.log(`  UNHEALED [${step.id}] Repaired locator ${newExpr} matched DOM, but "${oldExpr}" was not found in ${path.basename(workflowPath)} (trace/workflow mismatch).`);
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
    console.log(`  PASS  [${step.id}] Verified repaired locator matches live DOM.`);
  }

  console.log(`\n[summary] Healed=${healedCount} | Failed=${failedCount} | Total LLM Cost=$${totalCost.toFixed(4)}`);

  if (healedCount > 0) {
    const relWorkflow = path.relative(ROOT, workflowPath).replace(/\\/g, '/');
    const diff = buildUnifiedDiff(relWorkflow, originalCode, updatedCode);
    if (!diff.trim()) {
      console.log('[patch] Skipped writing empty patch (no diff produced).');
    } else {
      const patchPath = path.join(ROOT, 'patches', `${trace.name}.patch`);
      ensureDir(patchPath);
      fs.writeFileSync(patchPath, diff, 'utf-8');
      console.log(`[patch] Wrote reviewable git diff to ${path.relative(ROOT, patchPath)}`);
      console.log(`\n${diff}`);
    }
  }

  return failedCount === 0 ? 0 : 1;
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] || 'demo';

  if (cmd === 'demo') {
    const tracePath = path.join(ROOT, 'demo', 'trace.json');
    const outPath = path.join(ROOT, 'workflows', 'export_csv.ts');
    const v1 = path.join(ROOT, 'demo', 'page_v1.html');
    const v2 = path.join(ROOT, 'demo', 'page_v2.html');

    console.log('=== PatchRun End-to-End Test ===');
    cmdCompile(tracePath, outPath);
    console.log('\n--- Phase 1: Run against Page v1 (happy path) ---');
    await cmdRun(tracePath, outPath, v1, false);
    console.log('\n--- Phase 2: Run against Page v2 (mutated UI, heal OFF) ---');
    await cmdRun(tracePath, outPath, v2, false);
    console.log('\n--- Phase 3: Run against Page v2 (mutated UI, heal ON) ---');
    const code = await cmdRun(tracePath, outPath, v2, true);
    process.exitCode = code;
    return;
  }

  if (cmd === 'compile') {
    const tracePath = path.resolve(args[1] || path.join(ROOT, 'demo', 'trace.json'));
    const outIdx = args.indexOf('-o');
    const outPath = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : path.join(ROOT, 'workflows', 'compiled.ts');
    cmdCompile(tracePath, outPath);
    return;
  }

  if (cmd === 'run') {
    const workflowPath = path.resolve(args[1] || path.join(ROOT, 'workflows', 'export_csv.ts'));
    const traceIdx = args.indexOf('--trace');
    const tracePath = traceIdx >= 0 ? path.resolve(args[traceIdx + 1]) : path.join(ROOT, 'demo', 'trace.json');
    const shouldHeal = args.includes('--heal');
    const isLive = args.includes('--live');

    if (isLive) {
      const urlIdx = args.indexOf('--url');
      const urlOverride = urlIdx >= 0 ? args[urlIdx + 1] : undefined;
      const storIdx = args.indexOf('--storage');
      const storagePath = storIdx >= 0 ? path.resolve(args[storIdx + 1]) : undefined;
      const headed = args.includes('--headed');
      process.exitCode = await runLiveWorkflow({
        rootDir: ROOT,
        tracePath,
        workflowPath,
        urlOverride,
        storagePath,
        shouldHeal,
        headless: !headed,
      });
      return;
    }

    const fixIdx = args.indexOf('--fixture');
    const fixturePath = fixIdx >= 0 ? path.resolve(args[fixIdx + 1]) : path.join(ROOT, 'demo', 'page_v1.html');
    process.exitCode = await cmdRun(tracePath, workflowPath, fixturePath, shouldHeal);
    return;
  }

  if (cmd === 'record') {
    const url = args[1];
    const goal = args[2] || 'Recorded workflow';
    const outIdx = args.indexOf('-o');
    const outPath = outIdx >= 0 ? path.resolve(args[outIdx + 1]) : path.join(ROOT, 'demo', 'recorded_trace.json');
    const storIdx = args.indexOf('--storage');
    const storagePath = storIdx >= 0 ? path.resolve(args[storIdx + 1]) : undefined;
    if (!url) {
      console.error('Usage: patchrun record <url> "<goal>" [-o trace.json] [--storage auth.json]');
      process.exitCode = 1;
      return;
    }
    try {
      await recordLiveTrace({ url, goal, outPath, storagePath });
    } catch (err) {
      console.error(`[record] ${err.message}`);
      process.exitCode = 1;
    }
    return;
  }

  console.error(
    'Usage:\n' +
    '  patchrun demo\n' +
    '  patchrun record <url> "<goal>" [-o trace.json] [--storage auth.json]\n' +
    '  patchrun compile <trace.json> -o <out.ts>\n' +
    '  patchrun run <workflow.ts> [--trace <trace.json>] [--fixture <page.html> | --live [--url <url>] [--storage auth.json] [--headed]] [--heal]'
  );
  process.exitCode = 1;
}

main();
