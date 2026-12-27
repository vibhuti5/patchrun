import { type Page, expect } from '@playwright/test';

/**
 * Compiled by TraceForge v0.1 — 100% deterministic happy path ($0 LLM cost).
 * Goal: Export the Q4 Billing Summary CSV report safely without double-triggering.
 * Source URL: https://app.example.com/billing/reports
 */
export async function run_export_csv(page: Page): Promise<void> {
  await page.goto("https://app.example.com/billing/reports", { waitUntil: 'networkidle' });

  // [step_1] Enter recipient email for CSV report
  await expect(page.getByTestId("report-email-input")).toBeVisible({ timeout: 5000 });
  await page.getByTestId("report-email-input").fill("finance@acme.io");

  // [step_2] Select Q4 2026 billing period
  await expect(page.getByTestId("period-dropdown")).toBeVisible({ timeout: 5000 });
  await page.getByTestId("period-dropdown").selectOption("Q4_2026");

  // [step_3] Click Export CSV button to generate report
  if (await page.getByText("Export queued").isVisible().catch(() => false)) {
    return; // Idempotency guard: already executed
  }
  await expect(page.getByTestId("btn-export-csv")).toBeVisible({ timeout: 5000 });
  await page.getByTestId("btn-export-csv").click();

}
