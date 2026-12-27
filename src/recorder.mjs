/**
 * Live Playwright recorder for `traceforge record <url> "<goal>"`.
 * Uses `playwright` when installed; falls back with clear setup instructions otherwise.
 */

import fs from 'node:fs';
import path from 'node:path';

async function loadPlaywright() {
  try {
    return await import('playwright');
  } catch {
    throw new Error(
      'Playwright is not installed yet. Run:\n  npm install -D playwright && npx playwright install chromium'
    );
  }
}

export async function recordLiveTrace({ url, goal, outPath }) {
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext();
  const page = await context.newPage();

  const steps = [];
  await page.exposeFunction('__tfCapture', (payload) => {
    const idx = steps.length + 1;
    steps.push({
      id: `step_${idx}`,
      action: payload.action,
      value: payload.value,
      idempotent: payload.action === 'click',
      intent: payload.intent,
      locators: payload.locators,
      element: payload.element,
    });
    console.log(`  [rec] ${idx}. ${payload.action.toUpperCase()} -> ${payload.locators[0]?.kind}("${payload.locators[0]?.value}")`);
  });

  await page.addInitScript(() => {
    function buildLocators(el) {
      const locs = [];
      const testId = el.getAttribute?.('data-testid');
      const ariaLabel = el.getAttribute?.('aria-label');
      const role = el.getAttribute?.('role') || (el.tagName === 'BUTTON' ? 'button' : el.tagName === 'INPUT' ? 'textbox' : el.tagName === 'SELECT' ? 'combobox' : el.tagName.toLowerCase());
      const text = (el.innerText || el.value || '').trim().slice(0, 60);
      if (testId) locs.push({ kind: 'testId', value: testId });
      if (ariaLabel) locs.push({ kind: 'label', value: ariaLabel });
      if (role && text && el.tagName === 'BUTTON') locs.push({ kind: 'role', value: role, name: text });
      if (el.id) locs.push({ kind: 'css', value: `#${el.id}` });
      return {
        locs,
        meta: { tag: el.tagName.toLowerCase(), role, text, ariaLabel: ariaLabel || '', testId: testId || '' },
      };
    }

    window.addEventListener('click', (e) => {
      const target = e.target?.closest?.('button, a, [role="button"]');
      if (!target) return;
      const { locs, meta } = buildLocators(target);
      if (!locs.length) return;
      window.__tfCapture({
        action: 'click',
        intent: `Click ${meta.ariaLabel || meta.text || meta.tag}`,
        locators: locs,
        element: meta,
      });
    }, true);

    window.addEventListener('change', (e) => {
      const el = e.target;
      if (!el || !['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)) return;
      const { locs, meta } = buildLocators(el);
      if (!locs.length) return;
      window.__tfCapture({
        action: el.tagName === 'SELECT' ? 'select' : 'fill',
        value: el.value || '',
        intent: `${el.tagName === 'SELECT' ? 'Select' : 'Fill'} ${meta.ariaLabel || el.name || meta.tag}`,
        locators: locs,
        element: meta,
      });
    }, true);
  });

  console.log(`[record] Opening ${url}`);
  console.log('[record] Perform your workflow in the browser, then press Enter in this terminal to save.');
  await page.goto(url, { waitUntil: 'domcontentloaded' });

  await new Promise((resolve) => {
    process.stdin.resume();
    process.stdin.once('data', resolve);
  });

  await browser.close();

  const trace = {
    name: path.basename(outPath, '.json').replace(/[^a-zA-Z0-9_]/g, '_'),
    url,
    goal: goal || 'Recorded workflow',
    recordedAt: new Date().toISOString(),
    steps,
  };
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(trace, null, 2), 'utf-8');
  console.log(`[record] Saved ${steps.length} steps to ${outPath}`);
  return trace;
}
