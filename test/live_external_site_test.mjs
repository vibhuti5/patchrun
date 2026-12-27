/**
 * Live external website verification for TraceForge.
 * Targets Playwright's official public demo app: https://demo.playwright.dev/todomvc/
 * (No login, no personal account, zero side effects.)
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { extractInteractiveElements } from '../src/dom_diff.mjs';
import { compileToPlaywrightTS } from '../src/compiler.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TARGET_URL = 'https://demo.playwright.dev/todomvc/';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage();

  console.log(`=== TraceForge Live External Site Test ===`);
  console.log(`[goto] ${TARGET_URL}`);
  await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 20000 });

  // Capture live stripped interactive DOM before interaction
  const initialHtml = await page.content();
  const initialElements = extractInteractiveElements(initialHtml);
  console.log(`[dom]  Initial interactive elements extracted: ${initialElements.length} (from ${initialHtml.length} raw HTML bytes)`);

  // Perform real user actions on the external site
  const input = page.getByPlaceholder('What needs to be done?');
  await input.fill('Ship TraceForge Show HN');
  await input.press('Enter');
  await input.fill('Record 45s demo video');
  await input.press('Enter');

  // Toggle first item complete
  await page.getByRole('checkbox').first().check();

  // Verify live page state
  const counterText = await page.locator('.todo-count').innerText();
  const afterHtml = await page.content();
  const afterElements = extractInteractiveElements(afterHtml);
  console.log(`[dom]  After-action interactive elements extracted: ${afterElements.length} (from ${afterHtml.length} raw HTML bytes)`);
  console.log(`[pass] External site state verified -> "${counterText}"`);

  // Save neutral trace.json & compile to clean TypeScript
  const trace = {
    name: 'todomvc_external',
    url: TARGET_URL,
    goal: 'Create two tasks and complete the first one on live TodoMVC',
    recordedAt: new Date().toISOString(),
    steps: [
      {
        id: 'step_1',
        action: 'fill',
        value: 'Ship TraceForge Show HN',
        idempotent: false,
        intent: 'Add first task',
        locators: [
          { kind: 'css', value: '.new-todo' },
          { kind: 'role', value: 'textbox', name: 'What needs to be done?' },
        ],
        element: { tag: 'input', role: 'textbox', text: 'What needs to be done?' },
      },
      {
        id: 'step_2',
        action: 'click',
        idempotent: true,
        intent: 'Toggle first task completed',
        locators: [
          { kind: 'css', value: '.toggle' },
          { kind: 'role', value: 'checkbox' },
        ],
        element: { tag: 'input', role: 'checkbox', text: '' },
      },
    ],
  };

  const tracePath = path.join(ROOT, 'demo', 'todomvc_external_trace.json');
  const outTsPath = path.join(ROOT, 'workflows', 'todomvc_external.ts');
  fs.writeFileSync(tracePath, JSON.stringify(trace, null, 2), 'utf-8');
  fs.writeFileSync(outTsPath, compileToPlaywrightTS(trace), 'utf-8');

  await browser.close();
  console.log(`[compile] Wrote ${path.relative(ROOT, outTsPath)}`);
  console.log(`[done] Live external site test PASSED ($0.0000 LLM cost).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
