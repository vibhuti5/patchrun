/**
 * Live Chromium integration suite covering all v0.3.2 edge cases:
 *   1. Open Shadow DOM (JS attachShadow) extraction & live heal
 *   2. contenteditable="true" rich-text healing & fill
 *   3. placeholder-only input -> page.getByPlaceholder() live heal
 *   4. checkbox ARIA role preservation (never textbox)
 *   5. trace/workflow mismatch -> exit 1, UNHEALED, NO 0-byte patch
 *   6. duplicate buttons -> count=2 (ambiguous) marker
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { extractInteractiveElements, compactDomForLlm } from '../src/dom_diff.mjs';
import { healStep } from '../src/healer.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'patchrun-int-'));
let passed = 0;

async function test(name, fn) {
  await fn();
  console.log(`  PASS  ${name}`);
  passed++;
}

async function runCli(args) {
  try {
    const out = execFileSync('node', [path.join(ROOT, 'bin', 'patchrun.mjs'), ...args], {
      encoding: 'utf-8',
      stdio: 'pipe',
    });
    return { code: 0, stdout: out, stderr: '' };
  } catch (err) {
    return { code: err.status ?? 1, stdout: err.stdout || '', stderr: err.stderr || '' };
  }
}

console.log('=== PatchRun v0.3.2 Live Chromium Integration Suite ===');
const browser = await chromium.launch({ headless: true });

try {
  // 1. Open Shadow DOM extraction + healing inside real Chromium
  await test('extracts & heals button inside live JS open shadowRoot', async () => {
    const htmlPath = path.join(TMP, 'shadow.html');
    fs.writeFileSync(htmlPath, `<!doctype html><html><body>
      <div id="host"></div>
      <script>
        const host = document.getElementById('host');
        const sr = host.attachShadow({ mode: 'open' });
        sr.innerHTML = '<button data-testid="shadow-confirm" aria-label="Confirm Order">Confirm Order</button>';
      </script>
    </body></html>`);
    const page = await browser.newPage();
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' });
    const combinedHtml = await page.evaluate(() => {
      let extra = '';
      for (const el of document.querySelectorAll('*')) {
        if (el.shadowRoot) {
          for (const child of el.shadowRoot.querySelectorAll('*')) extra += child.outerHTML || '';
        }
      }
      return document.documentElement.outerHTML + '\n' + extra;
    });
    const els = extractInteractiveElements(combinedHtml);
    assert.ok(els.some((e) => e.testId === 'shadow-confirm'), 'Expected shadow-confirm button');
    // Playwright pierces open shadow roots natively
    await page.getByTestId('shadow-confirm').click();
    await page.close();
  });

  // 2. contenteditable live heal + fill in real Chromium
  await test('heals & fills contenteditable rich-text editor in live Chromium', async () => {
    const htmlPath = path.join(TMP, 'ce.html');
    const wfPath = path.join(TMP, 'ce_wf.ts');
    const tracePath = path.join(TMP, 'ce_trace.json');
    fs.writeFileSync(htmlPath, `<!doctype html><html><body>
      <div contenteditable="true" aria-label="Message body" style="min-height:40px;border:1px solid #ccc;"></div>
    </body></html>`);
    fs.writeFileSync(wfPath, `import { type Page } from '@playwright/test';\nexport async function run(page: Page) {\n  await page.getByLabel("Old body box").fill("hello world");\n}\n`);
    fs.writeFileSync(tracePath, JSON.stringify({
      name: 'ce_int_test',
      url: pathToFileURL(htmlPath).href,
      goal: 'Fill rich text',
      steps: [{
        id: 's1',
        action: 'fill',
        value: 'hello world',
        intent: 'Fill message body',
        locators: [{ kind: 'label', value: 'Old body box' }],
        element: { tag: 'div', role: 'textbox', text: '', ariaLabel: 'Message body', testId: '' },
      }],
    }));
    const res = await runCli(['run', wfPath, '--trace', tracePath, '--live', '--heal']);
    assert.equal(res.code, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /HEAL\s+\[s1\]/);
    const patchFile = path.join(ROOT, 'patches', 'ce_int_test.patch');
    assert.ok(fs.existsSync(patchFile), 'Expected patch file to exist');
    assert.ok(fs.readFileSync(patchFile, 'utf-8').includes('Message body'));
    fs.unlinkSync(patchFile);
  });

  // 3. placeholder-only input -> page.getByPlaceholder() live heal
  await test('heals placeholder-only input to getByPlaceholder in live Chromium', async () => {
    const htmlPath = path.join(TMP, 'ph.html');
    const wfPath = path.join(TMP, 'ph_wf.ts');
    const tracePath = path.join(TMP, 'ph_trace.json');
    fs.writeFileSync(htmlPath, `<!doctype html><html><body>
      <input type="text" placeholder="Search invoices..." />
    </body></html>`);
    fs.writeFileSync(wfPath, `import { type Page } from '@playwright/test';\nexport async function run(page: Page) {\n  await page.getByTestId("old-search").fill("INV-101");\n}\n`);
    fs.writeFileSync(tracePath, JSON.stringify({
      name: 'ph_int_test',
      url: pathToFileURL(htmlPath).href,
      goal: 'Search invoices',
      steps: [{
        id: 's1',
        action: 'fill',
        value: 'INV-101',
        intent: 'Search invoices',
        locators: [{ kind: 'testId', value: 'old-search' }],
        element: { tag: 'input', role: 'textbox', text: 'Search invoices', ariaLabel: '', testId: 'old-search' },
      }],
    }));
    const res = await runCli(['run', wfPath, '--trace', tracePath, '--live', '--heal']);
    assert.equal(res.code, 0, res.stdout + res.stderr);
    assert.match(res.stdout, /getByPlaceholder\("Search invoices\.\.\."\)/);
    const patchFile = path.join(ROOT, 'patches', 'ph_int_test.patch');
    assert.ok(fs.existsSync(patchFile));
    fs.unlinkSync(patchFile);
  });

  // 4. Checkbox role preserved strictly during heal
  await test('preserves checkbox ARIA role during heal (never textbox)', async () => {
    const els = extractInteractiveElements(`
      <input type="text" aria-label="Accept terms note" />
      <input type="checkbox" data-testid="agree-box" aria-label="Accept terms" />
    `);
    const fix = await healStep({
      id: 'cb1',
      action: 'click',
      intent: 'Check accept terms checkbox',
      locators: [{ kind: 'testId', value: 'old-agree' }],
      element: { tag: 'input', role: 'checkbox', text: '', ariaLabel: 'Accept terms', testId: 'old-agree' },
    }, els);
    assert.ok(fix);
    assert.equal(fix.locator.value, 'agree-box');
  });

  // 5. Trace/workflow mismatch returns exit 1 and writes NO 0-byte patch
  await test('trace/workflow mismatch exits 1 with UNHEALED and NO 0-byte patch', async () => {
    const htmlPath = path.join(TMP, 'mm.html');
    const wfPath = path.join(TMP, 'mm_wf.ts');
    const tracePath = path.join(TMP, 'mm_trace.json');
    fs.writeFileSync(htmlPath, `<!doctype html><html><body><input type="email" aria-label="Email address" /></body></html>`);
    fs.writeFileSync(wfPath, `export async function run(page: any) { await page.getByLabel("Different label").fill("a@b.com"); }\n`);
    fs.writeFileSync(tracePath, JSON.stringify({
      name: 'mm_int_test',
      url: pathToFileURL(htmlPath).href,
      goal: 'Fill email',
      steps: [{
        id: 's1',
        action: 'fill',
        value: 'a@b.com',
        intent: 'Enter email',
        locators: [{ kind: 'label', value: 'Enter Email' }],
        element: { tag: 'input', role: 'textbox', text: '', ariaLabel: 'Enter Email', testId: '' },
      }],
    }));
    const patchFile = path.join(ROOT, 'patches', 'mm_int_test.patch');
    if (fs.existsSync(patchFile)) fs.unlinkSync(patchFile);
    const res = await runCli(['run', wfPath, '--trace', tracePath, '--live', '--heal']);
    assert.equal(res.code, 1);
    assert.match(res.stdout, /UNHEALED \[s1\]/);
    assert.equal(fs.existsSync(patchFile), false, 'Must NOT create 0-byte patch file');
  });

  // 6. Duplicate buttons flagged ambiguous on live DOM
  await test('flags duplicate live buttons with count=2 (ambiguous)', async () => {
    const page = await browser.newPage();
    await page.setContent(`<button>Delete</button><button>Delete</button><button>Cancel</button>`);
    const els = extractInteractiveElements(await page.content());
    const compact = compactDomForLlm(els, { dedupe: true });
    assert.match(compact, /text="Delete" count=2 \(ambiguous\)/);
    assert.doesNotMatch(compact, /text="Cancel" count=/);
    await page.close();
  });
} finally {
  await browser.close();
  fs.rmSync(TMP, { recursive: true, force: true });
}

console.log(`\nAll ${passed} live Chromium integration tests PASSED.`);
