# PatchRun (`patchrun`)

Compile browser agent runs into clean, typed, **\$0-cost Playwright TypeScript** committed to Git. When a UI changes, PatchRun strips the DOM, heals only the broken selector via a cached Flash LLM (or offline semantic matcher), verifies the fix in real Chromium, and outputs a **`git apply`-ready patch**.

## Quickstart (Zero Dependencies)

```bash
npx patchrun demo
```

Or locally from this repo:

```bash
npm test
npm run demo
```

## Commands

> **Note:** `demo` runs with zero dependencies. For `record` and `run --live`, install Playwright first (`npm install -D playwright && npx playwright install chromium`). You can also point to an existing Chromium binary via `PATCHRUN_CHROMIUM=/path/to/chromium`.

```bash
# 1. Record a real browser workflow (requires Playwright)
npm install -D playwright && npx playwright install chromium
node ./bin/patchrun.mjs record https://app.example.com "Export billing CSV" -o ./demo/my_trace.json

# 2. Compile trace.json -> clean Playwright TypeScript ($0 runtime LLM cost)
node ./bin/patchrun.mjs compile ./demo/trace.json -o ./workflows/export_csv.ts

# 3. Run & emit a reviewable git diff on selector breakage
export GEMINI_API_KEY="your-key"   # optional; offline semantic matcher runs by default
node ./bin/patchrun.mjs run ./workflows/export_csv.ts --trace ./demo/trace.json --live --heal

# 4. Apply the verified patch
git apply ./patches/export_csv.patch
```

## Live Real-World DOM Benchmarks (Playwright Chromium 161)

Full end-to-end mutation & healing report (**9/9 exact heals on GitHub, Stripe, and Vercel**, **97.9% aggregate token savings**, and factual comparison) → **[BENCHMARK.md](./BENCHMARK.md)**.

## Architecture
- `bin/patchrun.mjs` — CLI (`demo`, `record`, `compile`, `run --live --heal`)
- `src/recorder.mjs` — Live Playwright event recorder (ranked semantic locators + unstable ID filter)
- `src/compiler.mjs` — Typed Playwright TypeScript compiler with idempotency guards
- `src/live_runner.mjs` — Live Chromium runner with `storageState` auth support
- `src/dom_diff.mjs` — Noise-stripping interactive DOM extractor (dedupe + React/Radix/hash ID filter)
- `src/healer.mjs` — Cached Gemini 2.5 Flash healer + offline fallback + contiguous `git apply` unified diff generator
- `action.yml` — Composite GitHub Action wrapper
- `test/` — Unit tests, live Chromium verification & real-world DOM benchmark suite

## Install / Publish (`patchrun`)
```bash
npm login
npm publish
```

## License
MIT
