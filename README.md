# TraceForge

Compile browser agent runs into clean, typed, **\$0-cost Playwright TypeScript** committed to Git. When a UI changes, TraceForge strips the DOM, heals only the broken selector via a cached Flash LLM (or offline semantic matcher), verifies the fix in real Chromium, and outputs a **`git apply`-ready patch**.

## Quickstart (Zero Dependencies)

```bash
npx @patchrun/cli demo
```

Or locally from this repo:

```bash
npm test
npm run demo
```

## Commands

```bash
# 1. Record a real browser workflow (requires Playwright)
npm install -D playwright && npx playwright install chromium
node ./bin/traceforge.mjs record https://app.example.com "Export billing CSV" -o ./demo/my_trace.json

# 2. Compile trace.json -> clean Playwright TypeScript ($0 runtime LLM cost)
node ./bin/traceforge.mjs compile ./demo/trace.json -o ./workflows/export_csv.ts

# 3. Run & emit a reviewable git diff on selector breakage
export GEMINI_API_KEY="your-key"   # optional; offline semantic matcher runs by default
node ./bin/traceforge.mjs run ./workflows/export_csv.ts --fixture ./demo/page_v2.html --heal

# 4. Apply the verified patch
git apply ./patches/export_csv.patch
```

## Live Real-World DOM Benchmarks (Playwright Chromium 161)

Full end-to-end mutation & healing report (including **9/9 exact heals on GitHub, Stripe, and Vercel**, **97.9% aggregate token savings**, and honest competitor comparison) → **[BENCHMARK.md](./BENCHMARK.md)**.

| Site | Raw HTML | Raw Est. Tokens | Deduped Els | Compact Tokens | Token Savings | Latency | `testId` / `aria` |
| :--- | ---: | ---: | :---: | ---: | ---: | ---: | :---: |
| `vercel.com` | 632.6 KB | 161,944 | 117 / 186 | **1,257** | **99.2%** | 3.70 ms | 2 / 10 |
| `stripe.com` | 553.2 KB | 141,618 | 171 / 225 | **2,272** | **98.4%** | 4.71 ms | 4 / 30 |
| `github.com/microsoft/playwright` | 468.5 KB | 119,937 | 264 / 386 | **3,647** | **97.0%** | 4.46 ms | 9 / 94 |
| `en.wikipedia.org` (Playwright) | 370.6 KB | 94,877 | 443 / 562 | **4,934** | **94.8%** | 3.39 ms | 0 / 35 |
| `docs.python.org/3/` | 23.6 KB | 6,048 | 70 / 113 | **831** | **86.3%** | 0.56 ms | 0 / 10 |
| `news.ycombinator.com` | 31.9 KB | 8,178 | 147 / 200 | **1,741** | **78.7%** | 2.21 ms | 0 / 0 |
| **TOTAL (6-site suite)** | — | **532,602** | — | **14,682** | **97.2% (36×)** | **3.17 ms avg** | **15 / 179** |

Additional checks: `unintellect.com` (**-99.2%**), `sarvam.ai` (**-98.7%**), `meesho.com` (**HTTP 403** bot-blocked — confirms TraceForge's sweet spot is **first-party E2E/QA and authenticated B2B SaaS**, not stealth scraping).

## Architecture
- `bin/traceforge.mjs` — CLI (`demo`, `record`, `compile`, `run --heal`)
- `src/recorder.mjs` — Live Playwright event recorder (ranked semantic locators)
- `src/compiler.mjs` — Typed Playwright TypeScript compiler with idempotency guards
- `src/dom_diff.mjs` — Noise-stripping interactive DOM extractor (dedupe + unstable React/Radix/hash ID filter)
- `src/healer.mjs` — Cached Gemini 2.5 Flash healer + offline fallback + contiguous `git apply` unified diff generator
- `test/` — Live Chromium verification & real-world DOM benchmark suite

## Install / Publish (`@patchrun/cli`)
Unscoped `traceforge` is already taken on npm (`0.3.1`), so this package publishes under **`@patchrun/cli`**.

```bash
npm login
npm publish --access public
```

## License
MIT (open-core CLI)
