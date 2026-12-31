import assert from 'node:assert/strict';
import { extractInteractiveElements, compactDomForLlm, isUnstableId, matchLocator } from '../src/dom_diff.mjs';
import { compileToPlaywrightTS } from '../src/compiler.mjs';
import { healStep, buildUnifiedDiff } from '../src/healer.mjs';

let passed = 0;
async function test(name, fn) {
  await fn();
  console.log(`  PASS  ${name}`);
  passed++;
}

console.log('=== PatchRun Unit Tests ===');

await test('strips script, style, svg, and comments', () => {
  const html = `
    <!-- ignore me -->
    <script>alert(1)</script>
    <style>.a{color:red}</style>
    <svg><path d="M0 0"/></svg>
    <button data-testid="save-btn" aria-label="Save">Save</button>
  `;
  const els = extractInteractiveElements(html);
  assert.equal(els.length, 1);
  assert.equal(els[0].testId, 'save-btn');
});

await test('filters unstable React/Radix/hash IDs and keeps stable IDs', () => {
  assert.equal(isUnstableId('_r25R_0_-platform-trigger'), true);
  assert.equal(isUnstableId(':r1a:-menu'), true);
  assert.equal(isUnstableId('radix-:r4:'), true);
  assert.equal(isUnstableId('headlessui-menu-button'), true);
  assert.equal(isUnstableId('a1b2c3d4e5f6a7b8'), true);
  assert.equal(isUnstableId('checkout-submit'), false);
});

await test('deduplicates identical interactive elements', () => {
  const html = `
    <a href="/x">Banner</a>
    <a href="/x">Banner</a>
    <a href="/y">Docs</a>
  `;
  const els = extractInteractiveElements(html);
  assert.equal(els.length, 3);
  const compact = compactDomForLlm(els, { dedupe: true });
  assert.equal(compact.split('\n').length, 2);
});

await test('compiles clean Playwright TS with idempotency guard', () => {
  const ts = compileToPlaywrightTS({
    name: 'sample_flow',
    url: 'https://example.com',
    goal: 'Submit safely',
    steps: [
      {
        id: 'step_1',
        action: 'click',
        idempotent: true,
        idempotencyGuard: 'Done',
        intent: 'Click submit',
        locators: [{ kind: 'testId', value: 'submit-btn' }],
      },
    ],
  });
  assert.match(ts, /export async function run_sample_flow/);
  assert.match(ts, /getByText\("Done"\)/);
  assert.match(ts, /getByTestId\("submit-btn"\)\.click\(\)/);
});

await test('heals mutated button offline and respects strict tag/role guard', async () => {
  const html = `
    <a href="/export" data-testid="export-link">Export CSV</a>
    <button data-testid="trigger-csv-download" aria-label="Download CSV">Download CSV</button>
  `;
  const els = extractInteractiveElements(html);
  const fix = await healStep(
    {
      id: 'step_3',
      action: 'click',
      intent: 'Click Export CSV button',
      locators: [{ kind: 'testId', value: 'btn-export-csv' }],
      element: { tag: 'button', role: 'button', text: 'Export CSV', ariaLabel: 'Export CSV', testId: 'btn-export-csv' },
    },
    els
  );
  assert.ok(fix);
  assert.equal(fix.locator.value, 'trigger-csv-download');
  assert.ok(matchLocator(fix.locator, els));
});

await test('emits contiguous non-overlapping unified diff', () => {
  const oldCode = ['a', 'b', 'c', 'd', 'e', 'f'].join('\n');
  const newCode = ['a', 'B', 'c', 'D', 'e', 'f'].join('\n');
  const diff = buildUnifiedDiff('workflows/test.ts', oldCode, newCode);
  assert.match(diff, /--- a\/workflows\/test\.ts/);
  assert.match(diff, /\+\+\+ b\/workflows\/test\.ts/);
  assert.equal((diff.match(/@@ /g) || []).length, 1); // merged into 1 contiguous hunk
});

await test('infers accurate ARIA roles for input types (checkbox, radio, search, submit)', () => {
  const html = `
    <input type="checkbox" class="toggle" />
    <input type="radio" name="opt" />
    <input type="search" placeholder="Search" />
    <input type="submit" value="Go" />
    <input type="text" placeholder="Name" />
  `;
  const els = extractInteractiveElements(html);
  assert.deepEqual(els.map((e) => e.role), ['checkbox', 'radio', 'searchbox', 'button', 'textbox']);
});

await test('flags duplicate elements with count=N (ambiguous) when deduping', () => {
  const html = `<button>Delete</button><button>Delete</button><button>Save</button>`;
  const els = extractInteractiveElements(html);
  const compact = compactDomForLlm(els, { dedupe: true });
  assert.match(compact, /text="Delete" count=2 \(ambiguous\)/);
  assert.doesNotMatch(compact, /text="Save" count=/);
});

await test('matches placeholder-only inputs via getByPlaceholder', () => {
  const html = `<input type="text" placeholder="Search orders..." />`;
  const els = extractInteractiveElements(html);
  assert.ok(matchLocator({ kind: 'placeholder', value: 'Search orders...' }, els));
  const ts = compileToPlaywrightTS({
    name: 'search_flow',
    url: 'https://example.com',
    goal: 'Search',
    steps: [{ id: 's1', action: 'fill', value: 'shoes', intent: 'Search', locators: [{ kind: 'placeholder', value: 'Search orders...' }] }],
  });
  assert.match(ts, /page\.getByPlaceholder\("Search orders\.\.\."\)\.fill\("shoes"\)/);
});

await test('extracts contenteditable regions, declarative shadow DOM, and iframe boundaries', () => {
  const html = `
    <div contenteditable="true" aria-label="Editor">Hello</div>
    <my-widget><template shadowrootmode="open"><button data-testid="shadow-btn">Go</button></template></my-widget>
    <iframe title="Billing Frame" src="/embed"></iframe>
  `;
  const els = extractInteractiveElements(html);
  assert.ok(els.some((e) => e.type === 'contenteditable' && e.role === 'textbox' && e.ariaLabel === 'Editor'));
  assert.ok(els.some((e) => e.testId === 'shadow-btn' && e.role === 'button'));
  assert.ok(els.some((e) => e.tag === 'iframe' && e.ariaLabel === 'Billing Frame'));
});

await test('emits empty diff when code is unchanged (never writes 0-byte patch)', () => {
  assert.equal(buildUnifiedDiff('workflows/test.ts', 'same\nline', 'same\nline'), '');
});

console.log(`\nAll ${passed} unit tests PASSED.`);
