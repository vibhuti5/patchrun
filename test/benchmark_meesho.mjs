/**
 * Read-only real-world heavy-DOM benchmark for TraceForge on https://www.meesho.com
 * - No login, no purchases, no anti-bot bypass.
 * - Measures raw HTML size, stripped interactive element count, extraction latency,
 *   token reduction estimate, and whether bot protection blocks headless Chromium.
 */

import { chromium } from 'playwright';
import { extractInteractiveElements, compactDomForLlm } from '../src/dom_diff.mjs';

const TARGET = 'https://www.meesho.com/';

async function main() {
  const t0 = performance.now();
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  const page = await context.newPage();

  let status = null;
  let errorMsg = null;

  try {
    const resp = await page.goto(TARGET, { waitUntil: 'domcontentloaded', timeout: 25000 });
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
    lower.includes('verify you are human') ||
    lower.includes('akamai') && lower.includes('reference #');

  const tExtract = performance.now();
  const elements = extractInteractiveElements(html);
  const compact = compactDomForLlm(elements);
  const extractMs = (performance.now() - tExtract).toFixed(2);

  // Rough token estimate (~4 chars/token)
  const rawTokens = Math.round(html.length / 4);
  const compactTokens = Math.round(compact.length / 4);
  const reductionPct = rawTokens > 0 ? (((rawTokens - compactTokens) / rawTokens) * 100).toFixed(1) : '0.0';

  const roleCounts = {};
  for (const el of elements) {
    roleCounts[el.role] = (roleCounts[el.role] || 0) + 1;
  }

  console.log('=== TraceForge Heavy-DOM Benchmark: www.meesho.com ===');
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
  console.log(`Role Breakdown:   ${JSON.stringify(roleCounts)}`);

  if (!botBlocked && elements.length > 0) {
    console.log('\nSample Extracted Elements (first 10):');
    console.log(compact.split('\n').slice(0, 10).join('\n'));
  }

  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
