/**
 * Live Playwright recorder for `patchrun record <url> "<goal>"`.
 * Ranks locators for real-world stability:
 *   data-testid > aria-label > role+name > stable #id (filters React/Radix/hash auto-IDs)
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

export async function recordLiveTrace({ url, goal, outPath, storagePath }) {
  const { chromium } = await loadPlaywright();
  const launchOpts = { headless: false };
  if (process.env.PATCHRUN_CHROMIUM) {
    launchOpts.executablePath = process.env.PATCHRUN_CHROMIUM;
  }
  const browser = await chromium.launch(launchOpts);
  const ctxOpts = storagePath && fs.existsSync(storagePath) ? { storageState: storagePath } : {};
  const context = await browser.newContext(ctxOpts);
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
    function isUnstableId(id) {
      if (!id) return false;
      return /^([_:]r[a-z0-9]+[:_-]|radix-|headlessui-)/i.test(id) || /[a-f0-9]{12,}/i.test(id);
    }

    function buildLocators(el) {
      const locs = [];
      const testId = el.getAttribute?.('data-testid');
      const ariaLabel = el.getAttribute?.('aria-label');
      const inputType = (el.getAttribute?.('type') || 'text').toLowerCase();
      const inputRole = { checkbox: 'checkbox', radio: 'radio', submit: 'button', button: 'button', reset: 'button', search: 'searchbox' }[inputType] || 'textbox';
      const isCE = el.getAttribute?.('contenteditable') === '' || el.getAttribute?.('contenteditable') === 'true';
      const role =
        el.getAttribute?.('role') ||
        (isCE ? 'textbox' : el.tagName === 'BUTTON' ? 'button' : el.tagName === 'INPUT' ? inputRole : el.tagName === 'SELECT' ? 'combobox' : el.tagName.toLowerCase());
      const text = (el.innerText || el.value || '').trim().slice(0, 60);

      const placeholder = el.getAttribute?.('placeholder');
      // Ranked strictly by real-world stability observed in multi-site benchmark
      if (testId) locs.push({ kind: 'testId', value: testId });
      if (ariaLabel) locs.push({ kind: 'label', value: ariaLabel });
      if (placeholder && ['INPUT', 'TEXTAREA'].includes(el.tagName)) locs.push({ kind: 'placeholder', value: placeholder });
      if (role && text && ['BUTTON', 'A'].includes(el.tagName)) locs.push({ kind: 'role', value: role, name: text });
      if (el.id && !isUnstableId(el.id)) locs.push({ kind: 'css', value: `#${el.id}` });

      return {
        locs,
        meta: {
          tag: el.tagName.toLowerCase(),
          role,
          text,
          ariaLabel: ariaLabel || '',
          testId: testId || '',
        },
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
