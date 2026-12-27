/**
 * Read-only real-world DOM benchmark for TraceForge on user-specified targets.
 * No logins, no mutations, no anti-bot bypass.
 */

import { chromium } from 'playwright';
import { extractInteractiveElements, compactDomForLlm } from '../src/dom_diff.mjs';

const TARGETS = [
  'https://unintellect.com/',
  'https://www.sarvam.ai/',
];

async function benchmarkUrl(browser, targetUrl) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const t0 = performance.now();

  let status = null;
  let errorMsg = null;
  try {
    const resp = await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: 25000 });
    status = resp ? resp.status() : null;
    await page.waitForTimeout(3000);
  } catch (err) {
    errorMsg = err.message;
  }

  const loadMs = Math.round(performance.now() - t0);
  const title = await page.title().catch(() => '');
  const html = await page.content().catch(() => '');
  const lower = html.toLowerCase();

  const botBlocked =
    status === 403 ||
    status === 429 ||
    lower.includes('access denied') ||
    lower.includes('captcha') ||
    lower.includes('verify you are human');

  const tExtract = performance.now();
  const elements = extractInteractiveElements(html);
  const compact = compactDomForLlm(elements);
  const extractMs = (performance.now() - tExtract).toFixed(2);

  const rawTokens = Math.round(html.length / 4);
  const compactTokens = Math.round(compact.length / 4);
  const reductionPct = rawTokens > 0 ? (((rawTokens - compactTokens) / rawTokens) * 100).toFixed(1) : '0.0';

  const roleCounts = {};
  for (const el of elements) {
    roleCounts[el.role] = (roleCounts[el.role] || 0) + 1;
  }

  const withTestId = elements.filter((e) => e.testId).length;
  const withAria = elements.filter((e) => e.ariaLabel).length;
  const withId = elements.filter((e) => e.id).length;

  console.log(`\n=== Benchmark: ${targetUrl} ===`);
  console.log(`HTTP Status:      ${status ?? 'N/A'}`);
  console.log(`Page Title:       ${title || '(empty)'}`);
  console.log(`Load Time:        ${loadMs} ms`);
  console.log(`Bot/Block Check:  ${botBlocked ? 'BLOCKED / CHALLENGE DETECTED' : 'CLEAN LOAD'}`);
  if (errorMsg) console.log(`Navigation Error: ${errorMsg}`);
  console.log(`Raw HTML Size:    ${html.length.toLocaleString()} bytes (~${rawTokens.toLocaleString()} est. tokens)`);
  console.log(`Interactive Els:  ${elements.length}`);
  console.log(`Compact DOM Size: ${compact.length.toLocaleString()} chars (~${compactTokens.toLocaleString()} est. tokens)`);
  console.log(`Token Reduction:  ${reductionPct}%`);
  console.log(`Extract Latency:  ${extractMs} ms`);
  console.log(`Locator Health:   data-testid=${withTestId} | aria-label=${withAria} | id=${withId}`);
  console.log(`Role Breakdown:   ${JSON.stringify(roleCounts)}`);

  if (!botBlocked && elements.length > 0) {
    console.log('Sample Extracted Elements (first 8):');
    console.log(compact.split('\n').slice(0, 8).join('\n'));
  }

  await context.close();
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  for (const url of TARGETS) {
    await benchmarkUrl(browser, url);
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
