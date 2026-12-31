# `@patchrun/cli` — Live Production Benchmarks

> **Method:** Every number below was measured live in **Playwright Chromium 161** against public production sites (read-only, no logins, no anti-bot bypass). Re-run anytime with `npm run bench` or `node ./test/e2e_big_sites_bench.mjs`.

---

## 1. End-to-End Mutation & Self-Healing Benchmark (Live Sites)

For each site, we loaded the live rendered DOM, took 3 real interactive elements, replaced their selectors with simulated broken legacy `data-testid`s (confirming genuine failure), ran `healStep()`, and checked **exact-match recovery**:

| Site | HTTP | Raw HTML | Raw Est. Tokens | Compact Tokens | Token Savings | Extract Time | Exact-Match Heals | Avg Heal Latency | LLM Cost (Offline Fallback) |
| :--- | :---: | ---: | ---: | ---: | ---: | ---: | :---: | ---: | ---: |
| **`vercel.com`** | `200` | `632.5 KB` | `161,911` | **`1,257`** | **`99.2%`** | `2.64 ms` | **`3 / 3`** | `612 ms` | **`$0.0000`** |
| **`stripe.com`** | `200` | `553.5 KB` | `141,707` | **`2,272`** | **`98.4%`** | `4.44 ms` | **`3 / 3`** | `810 ms` | **`$0.0000`** |
| **`github.com/microsoft/playwright`** | `200` | `469.3 KB` | `120,146` | **`3,628`** | **`97.0%`** | `7.88 ms` | **`3 / 3`** | `711 ms` | **`$0.0000`** |
| **`news.ycombinator.com`** | `200` | `31.5 KB` | `8,074` | **`1,705`** | **`78.9%`** | `0.96 ms` | `0 / 3` * | `593 ms` | **`$0.0000`** |
| **TOTAL (4-site E2E)** | **`4/4`** | — | **`431,838`** | **`8,862`** | **`97.9%` (`49×`)** | `3.98 ms` avg | **`9 / 12` (`75%`)** | — | **`$0.0000`** |

*\*Honest failure analysis:* On modern React/SaaS DOMs (**GitHub, Stripe, Vercel**), exact-match healing hit **`9 / 9` (`100%`)** offline. On **Hacker News**, there are **`0` `data-testid`s and `0` `aria-label`s** with terse 1-word nav links—our offline matcher intentionally declined ambiguous low-confidence hits rather than guessing wrong.

---

## 2. Broader 9-Site DOM Compression & Locator Reality Audit

| Site | Status | Raw Tokens | Compact Tokens | Savings | `testId` / `aria-label` |
| :--- | :---: | ---: | ---: | ---: | :---: |
| `vercel.com` | `200` | `161,944` | `1,257` | **`99.2%`** | `2 / 10` |
| `unintellect.com` | `200` | `35,398` | `297` | **`99.2%`** | `0 / 3` |
| `sarvam.ai` | `200` | `106,158` | `1,342` | **`98.7%`** | `0 / 15` |
| `stripe.com` | `200` | `141,618` | `2,272` | **`98.4%`** | `4 / 30` |
| `github.com/microsoft/playwright` | `200` | `119,937` | `3,647` | **`97.0%`** | `9 / 94` |
| `en.wikipedia.org` (Playwright) | `200` | `94,877` | `4,934` | **`94.8%`** | `0 / 35` |
| `docs.python.org/3/` | `200` | `6,048` | `831` | **`86.3%`** | `0 / 10` |
| `news.ycombinator.com` | `200` | `8,178` | `1,741` | **`78.7%`** | `0 / 0` |
| `meesho.com` | `403` | — | — | *(bot-blocked)* | — |

**Key Takeaway:** Across 8 clean production sites, **`aria-label` is ~12× more common than `data-testid` (`197` vs. `15`)**—and `5 / 8` sites have zero `data-testid`s. That's why `@patchrun/cli` ranks `aria-label` and `role + name` ahead of brittle CSS/auto-generated React IDs.

---

## 3. How `@patchrun/cli` Compares (Factual Architecture Comparison)

| Approach | Happy-Path LLM Cost | Requires SDK Rewrite? | Output Artifact | Self-Healing Strategy |
| :--- | :---: | :---: | :--- | :--- |
| **Pure Vision/GUI Agent** (`browser-use`, Computer-Use) | High (every run) | Yes | None (ephemeral loop) | Re-reasons every step |
| **Playwright Codegen** | `$0` | No | Plain `.ts` | None (manual fix) |
| **Agent-Cached SDK** (`Stagehand` / `Browserbase`) | `$0` (after cache) | **Yes** (`page.act()`) | Opaque cache dir | Runtime SDK re-resolution |
| **`@patchrun/cli`** | **`$0`** | **No** (drop-in CLI) | **Plain `.ts` + `git apply` PR diff** | **97.9%-compressed DOM → verified in Chromium → reviewable diff** |

*Note:* Bot-guarded public e-commerce sites (like `meesho.com` returning `HTTP 403`) are intentionally **out of scope**. `@patchrun/cli` is built for **first-party E2E/QA suites and authenticated internal/B2B SaaS workflows**.
