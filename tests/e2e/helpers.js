// Shared helpers for the browser tests. The teacher password is the disposable POC_BROWSER_PASSWORD
// that playwright.config.js generates for the local synthetic API; it never leaves this machine.
import { expect } from '@playwright/test';

export const TEACHER_PAGES = Object.freeze([
  { path: '/teacher', heading: /ฟิสิกส์|วิทยาศาสตร์|การสื่อสาร/ },
  { path: '/teacher/students', heading: /จัดการห้องเรียนและทะเบียนนักเรียน/ },
  { path: '/teacher/assessments', heading: /โครงสร้างบทเรียนและเกณฑ์คะแนน/ },
  { path: '/teacher/scores', heading: /บันทึกคะแนน/ },
  { path: '/teacher/export', heading: /ตัวสร้างไฟล์ส่งออกคะแนน/ },
  { path: '/teacher/reports', heading: /รายงานสถิติและประวัติการใช้งาน/ },
  { path: '/teacher/settings', heading: /ตั้งค่าระบบ/ },
]);

/** Console errors and uncaught page errors, for "no console errors" checks. */
export function collectConsoleErrors(page) {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
  return errors;
}

export async function loginAsTeacher(page) {
  await page.goto('./#/login');
  await page.getByLabel('รหัสผ่าน', { exact: true }).fill(process.env.POC_BROWSER_PASSWORD);
  await page.locator('[data-action="password-login"]').click();
  await expect(page.getByRole('region', { name: 'สรุปภาพรวมรายวิชา' })).toBeVisible({ timeout: 30000 });
}

/** Select the course the teacher works on from the header switcher. */
export async function selectCourse(page, label) {
  const select = page.locator('[data-action="select-course"]');
  const value = await select.locator('option', { hasText: label }).first().getAttribute('value');
  await select.selectOption(value);
  await expect(select).toHaveValue(value);
}

export async function waitForIdle(page) {
  await expect(page.locator('.kt-overlay-fullscreen[data-state="visible"]')).toHaveCount(0, { timeout: 30000 });
}
