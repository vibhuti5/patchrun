import { type Page, expect } from '@playwright/test';

/**
 * Compiled by TraceForge v0.1 — 100% deterministic happy path ($0 LLM cost).
 * Goal: Create two tasks and complete the first one on live TodoMVC
 * Source URL: https://demo.playwright.dev/todomvc/
 */
export async function run_todomvc_external(page: Page): Promise<void> {
  await page.goto("https://demo.playwright.dev/todomvc/", { waitUntil: 'networkidle' });

  // [step_1] Add first task
  await expect(page.locator(".new-todo")).toBeVisible({ timeout: 5000 });
  await page.locator(".new-todo").fill("Ship TraceForge Show HN");

  // [step_2] Toggle first task completed
  await expect(page.locator(".toggle")).toBeVisible({ timeout: 5000 });
  await page.locator(".toggle").click();

}
