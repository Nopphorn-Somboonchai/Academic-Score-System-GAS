// Smoke pass over every route against the local synthetic API: each page renders its heading and
// the browser console stays free of errors. Synthetic data only (tests/synthetic-seed.js).
import { expect, test } from '@playwright/test';
import { collectConsoleErrors, loginAsTeacher, TEACHER_PAGES, waitForIdle } from './helpers.js';

test('public pages render without console errors', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.goto('./');
  await expect(page.locator('[data-role="student-lookup-card"]')).toBeVisible();
  await page.goto('./#/privacy');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.goto('./#/login');
  await expect(page.getByLabel('รหัสผ่าน', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('every teacher page renders without console errors', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAsTeacher(page);
  for (const { path, heading } of TEACHER_PAGES) {
    await page.goto(`./#${path}`);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30000 });
    await waitForIdle(page);
  }
  expect(errors).toEqual([]);
});

test('no page scrolls sideways at 390 px (tables scroll inside their own frame)', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const overflow = async () => page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth);
  await page.goto('./');
  expect(await overflow()).toBeLessThanOrEqual(0);
  await page.goto('./#/privacy');
  expect(await overflow()).toBeLessThanOrEqual(0);
  await loginAsTeacher(page);
  for (const { path, heading } of TEACHER_PAGES) {
    await page.goto(`./#${path}`);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible({ timeout: 30000 });
    await waitForIdle(page);
    expect(await overflow(), path).toBeLessThanOrEqual(0);
  }
});

test('dashboard lists every course and switches the active course', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAsTeacher(page);
  const overview = page.locator('[data-role="course-overview"]');
  await expect(overview.locator('tbody tr')).toHaveCount(4);
  await overview.locator('[data-action="dashboard-select-course"]').first().click();
  await expect(overview.locator('tbody tr.score-row-selected')).toHaveCount(1);
  const selectedCode = await overview.locator('tbody tr.score-row-selected td').first().innerText();
  await expect(page.locator('[data-action="select-course"] option:checked')).toContainText(selectedCode);
  await expect(page.getByRole('heading', { level: 1 })).toContainText(selectedCode);
  expect(errors).toEqual([]);
});
