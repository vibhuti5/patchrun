/**
 * Compiles a neutral PatchRun trace.json into clean, typed TypeScript/Playwright code.
 */

export function formatLocatorExpr(loc) {
  if (loc.kind === 'testId') return `page.getByTestId(${JSON.stringify(loc.value)})`;
  if (loc.kind === 'label') return `page.getByLabel(${JSON.stringify(loc.value)})`;
  if (loc.kind === 'placeholder') return `page.getByPlaceholder(${JSON.stringify(loc.value)})`;
  if (loc.kind === 'role') {
    const opts = loc.name ? `, { name: ${JSON.stringify(loc.name)} }` : '';
    return `page.getByRole(${JSON.stringify(loc.value)}${opts})`;
  }
  return `page.locator(${JSON.stringify(loc.value)})`;
}

export function compileToPlaywrightTS(trace) {
  const fnName = `run_${trace.name.replace(/[^a-zA-Z0-9_]/g, '_')}`;
  const lines = [
    `import { type Page, expect } from '@playwright/test';`,
    ``,
    `/**`,
    ` * Compiled by PatchRun v0.3 — 100% deterministic happy path ($0 LLM cost).`,
    ` * Goal: ${trace.goal}`,
    ` * Source URL: ${trace.url}`,
    ` */`,
    `export async function ${fnName}(page: Page): Promise<void> {`,
    `  await page.goto(${JSON.stringify(trace.url)}, { waitUntil: 'networkidle' });`,
    ``,
  ];

  for (const step of trace.steps) {
    const primary = step.locators[0];
    const expr = formatLocatorExpr(primary);
    lines.push(`  // [${step.id}] ${step.intent}`);
    if (step.idempotent && step.idempotencyGuard) {
      lines.push(`  if (await page.getByText(${JSON.stringify(step.idempotencyGuard)}).isVisible().catch(() => false)) {`);
      lines.push(`    return; // Idempotency guard: already executed`);
      lines.push(`  }`);
    }
    lines.push(`  await expect(${expr}).toBeVisible({ timeout: 5000 });`);
    if (step.action === 'fill') {
      lines.push(`  await ${expr}.fill(${JSON.stringify(step.value)});`);
    } else if (step.action === 'select') {
      lines.push(`  await ${expr}.selectOption(${JSON.stringify(step.value)});`);
    } else if (step.action === 'click') {
      lines.push(`  await ${expr}.click();`);
    }
    lines.push(``);
  }

  lines.push(`}`);
  lines.push(``);
  return lines.join('\n');
}
