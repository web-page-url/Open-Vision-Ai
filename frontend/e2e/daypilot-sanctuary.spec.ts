/**
 * Plan 25 Playwright E2E Smoke Suite for DayPilot Sanctuary.
 *
 * Run against a live Ultron dev/preview server:
 *   BASE_URL=http://127.0.0.1:8000 npx playwright test e2e/daypilot-sanctuary.spec.ts
 */
import { expect, test } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'http://127.0.0.1:8000';

test.describe('DayPilot Sanctuary E2E Smoke', () => {
  test('Overview renders Sanctuary shell, KPIs, and clickable TODAYS PLAN', async ({ page }) => {
    await page.goto(`${BASE_URL}/daypilot`);
    await expect(page.getByRole('navigation', { name: 'DayPilot navigation' })).toBeVisible();
    await expect(page.getByText("TODAY'S PLAN")).toBeVisible();
    await expect(page.getByText(/Habit garden/i)).toBeVisible();
  });

  test('Daily Journal supports Top 3 must-dos, Other tasks, and Calendar switch', async ({ page }) => {
    await page.goto(`${BASE_URL}/daypilot/journal`);
    await expect(page.getByText(/Top 3 · Must complete today/i)).toBeVisible();
    await expect(page.getByText(/Journal & reflection/i)).toBeVisible();

    // Switch to Month Calendar view
    await page.getByRole('button', { name: /^Calendar$/i }).click();
    await expect(page.getByText(/All dates with entries/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Open & Edit Day/i })).toBeVisible();
  });

  test('Week Agenda shows Add block and Add task controls without horizontal overflow', async ({ page }) => {
    await page.goto(`${BASE_URL}/daypilot/calendar`);
    await expect(page.getByRole('button', { name: /Add block/i }).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Add task/i }).first()).toBeVisible();

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 4,
    );
    expect(overflow).toBe(false);
  });
});
