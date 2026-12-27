/**
 * Read-only 6-site diverse live DOM benchmark suite for TraceForge v0.2+.
 * Measures: HTTP status, bot-block rate, raw HTML tokens, compact tokens,
 * token reduction %, extraction latency, deduped count, and unstable React/Radix IDs caught.
 */

import { chromium } from 'playwright';
import { extractInteractiveElements, compactDomForLlm, isUnstableId } from '../src/dom_diff.mjs';

const TARGETS = [
  'https://news.ycombinator.com/',
  'https://github.com/microsoft/playwright',
  'https://stripe.com/',
  'https://vercel.com/',
  'https://en.wikipedia.org/wiki/Playwright_(software)',
  'https://docs.python.org/3/',
];

async function runOne(browser, url) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  let status = null;
  let err = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    status = resp ? resp.status() : null;
    await page.waitForTimeout(2000);
  } catch (e) {
    err = e.message;
  }

  const html = await page.content().catch(() => '');
  const lower = html.toLowerCase();
  const blocked =
    status === 403 || status === 429 ||
    lower.includes('access denied') || lower.includes('verify you are human');

  const t0 = performance.now();
  const elements = extractInteractiveElements(html);
  const compact = compactDomForLlm(elements, { dedupe: true });
  const ms = (performance.now() - t0).toFixed(2);

  const rawTok = Math.round(html.length / 4);
  const cmpTok = Math.round(compact.length / 4);
  const pct = rawTok > 0 ? (((rawTok - cmpTok) / rawTok) * 100).toFixed(1) : '0.0';
  const keptLines = compact ? compact.split('\n').length : 0;
  const unstableIds = elements.filter((e) => isUnstableId(e.id)).length;
  const withTestId = elements.filter((e) => e.testId).length;
  const withAria = elements.filter((e) => e.ariaLabel).length;

  await ctx.close();
  return { url, status, blocked, err, rawKB: (html.length / 1024).toFixed(1), rawTok, els: elements.length, keptLines, cmpTok, pct, ms, unstableIds, withTestId, withAria };
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  const results = [];
  for (const url of TARGETS) {
    const r = await runOne(browser, url);
    results.push(r);
    console.log(
      `${r.blocked ? '[BLOCKED]' : '[OK]     '} ${r.url} | HTTP=${r.status} | raw=${r.rawKB}KB (~${r.rawTok} tok) -> ${r.keptLines}/${r.els} els (~${r.cmpTok} tok, -${r.pct}%) | ${r.ms}ms | testId=${r.withTestId} aria=${r.withAria} unstableIds=${r.unstableIds}${r.err ? ' | ERR=' + r.err : ''}`
    );
  }
  await browser.close();

  const ok = results.filter((r) => !r.blocked && !r.err && r.rawTok > 0);
  const totalRaw = ok.reduce((a, r) => a + r.rawTok, 0);
  const totalCmp = ok.reduce((a, r) => a + r.cmpTok, 0);
  const avgMs = (ok.reduce((a, r) => a + Number(r.ms), 0) / Math.max(1, ok.length)).toFixed(2);
  console.log('\n=== SUMMARY ===');
  console.log(`Clean Loads: ${ok.length}/${results.length}`);
  console.log(`Total Raw Est. Tokens:     ${totalRaw.toLocaleString()}`);
  console.log(`Total Compact Est. Tokens: ${totalCmp.toLocaleString()}`);
  console.log(`Aggregate Token Savings:   ${(((totalRaw - totalCmp) / Math.max(1, totalRaw)) * 100).toFixed(1)}%`);
  console.log(`Avg Extract Latency:       ${avgMs} ms`);
  console.log(`Total Unstable IDs Caught: ${ok.reduce((a, r) => a + r.unstableIds, 0)}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
