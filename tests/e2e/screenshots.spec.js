// Review screenshots for the Owner: every page at desktop (1280) and phone (390) width, in day and
// night mode, from the local synthetic API. Run on demand only: SCREENSHOTS=1 npx playwright test screenshots
// Output: audit/gas-03-reaudit/port/ (synthetic data only).
import { expect, test } from '@playwright/test';
import { collectConsoleErrors, loginAsTeacher, selectCourse, waitForIdle } from './helpers.js';

test.skip(!process.env.SCREENSHOTS, 'Set SCREENSHOTS=1 to capture review screenshots.');
test.describe.configure({ mode: 'serial' });

const OUT = 'audit/gas-03-reaudit/port';
const WIDTHS = [
  { name: 'desktop', width: 1280, height: 900 },
  { name: 'phone', width: 390, height: 844 },
];
const THEMES = ['day', 'night'];

async function setTheme(page, theme) {
  await page.evaluate((value) => {
    localStorage.setItem('kt-theme', value);
    document.documentElement.setAttribute('data-bs-theme', value);
  }, theme === 'night' ? 'dark' : 'light');
}

async function shoot(page, name) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
}

for (const theme of THEMES) {
  for (const size of WIDTHS) {
    test(`public pages · ${theme} · ${size.name}`, async ({ page }) => {
      const errors = collectConsoleErrors(page);
      await page.setViewportSize(size);
      await page.goto('./');
      await setTheme(page, theme);
      await expect(page.locator('[data-role="student-lookup-card"]')).toBeVisible();
      await shoot(page, `01-student-lookup-${theme}-${size.name}`);
      await page.locator('#student-lookup-id').fill('10001');
      await page.locator('[data-action="student-lookup-submit"]').click();
      await expect(page.locator('[data-role="student-portal-closed"], [data-role="student-course-tabs"]').first())
        .toBeVisible();
      await shoot(page, `02-student-result-${theme}-${size.name}`);
      await page.goto('./#/login');
      await expect(page.locator('[data-action="password-login"]')).toBeVisible();
      await shoot(page, `03-teacher-login-${theme}-${size.name}`);
      await page.goto('./#/privacy');
      await shoot(page, `04-privacy-${theme}-${size.name}`);
      expect(errors).toEqual([]);
    });

    test(`teacher pages · ${theme} · ${size.name}`, async ({ page }) => {
      const errors = collectConsoleErrors(page);
      await page.setViewportSize(size);
      await page.goto('./');
      await setTheme(page, theme);
      await loginAsTeacher(page);
      await selectCourse(page, 'ฟิสิกส์ 5');
      const pages = [
        ['05-dashboard', '/teacher'],
        ['06-students', '/teacher/students'],
        ['07-assessments', '/teacher/assessments'],
        ['08-score-entry', '/teacher/scores'],
        ['09-export', '/teacher/export'],
        ['10-reports', '/teacher/reports'],
        ['11-settings', '/teacher/settings'],
      ];
      for (const [name, path] of pages) {
        await page.goto(`./#${path}`);
        await expect(page.locator('#page-heading')).toBeVisible({ timeout: 30000 });
        await waitForIdle(page);
        if (path === '/teacher/reports') {
          await page.getByRole('button', { name: /แสดงกราฟประกอบ/ }).click();
          await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30000 });
        }
        if (path === '/teacher/students' && size.name === 'desktop' && theme === 'day') {
          await page.locator('[data-action="open-enroll-existing"]').click();
          await expect(page.locator('[data-role="enroll-panel"] table')).toBeVisible();
          await shoot(page, `06b-students-enroll-panel-${theme}-${size.name}`);
          await page.locator('[data-action="close-enroll"]').click();
        }
        if (path === '/teacher/scores') {
          await expect(page.locator('[data-role="grade-confirm-panel"]')).toBeVisible();
        }
        await shoot(page, `${name}-${theme}-${size.name}`);
      }
      expect(errors).toEqual([]);
    });
  }
}

test('student result with the Portal open · day and night · desktop and phone', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.setViewportSize(WIDTHS[0]);
  await loginAsTeacher(page);
  await page.goto('./#/teacher/settings');
  await waitForIdle(page);
  await page.locator('[data-action="toggle-portal"]').click();
  await page.locator('[data-action="confirm-portal"]').click();
  await expect(page.locator('[data-action="toggle-portal"]')).toContainText('ปิดระบบตรวจคะแนน');
  await page.getByRole('button', { name: 'ออกจากระบบ' }).first().click();
  for (const theme of THEMES) {
    for (const size of WIDTHS) {
      await page.setViewportSize(size);
      await page.goto('./');
      await setTheme(page, theme);
      await page.locator('#student-lookup-id').fill('10001');
      await page.locator('[data-action="student-lookup-submit"]').click();
      await expect(page.locator('[data-role="student-course-tabs"]')).toBeVisible();
      await shoot(page, `02b-student-result-open-${theme}-${size.name}`);
    }
  }
  expect(errors).toEqual([]);
});
