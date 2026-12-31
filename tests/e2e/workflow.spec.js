// Teacher and student workflows against the local synthetic API, adapted from the original acceptance
// specs (teacher-core-workflow, student-lookup-and-teacher-auth, export-reports-backup) to the GAS
// design: shared password login, several courses, no publish step (Portal switch), grade confirmation,
// enrollment across courses and system-wide backup. Runs serially: one in-memory store per run.
import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import * as XLSX from 'xlsx';
import { collectConsoleErrors, loginAsTeacher, selectCourse, waitForIdle } from './helpers.js';

test.describe.configure({ mode: 'serial' });

const NOT_FOUND = 'ไม่พบข้อมูลคะแนนสำหรับเลขประจำตัวนักเรียนนี้ กรุณาตรวจสอบข้อมูลหรือติดต่อครูผู้สอน';
// 25 synthetic assessments of course phy5 (tests/synthetic-seed.js).
const PHY5_ITEMS = [
  ...[1, 2, 3, 4, 5].flatMap((chapter) => [
    ...[1, 2, 3, 4].map((work) => `phy5-w${chapter}${work}`),
    ...(chapter <= 3 ? [`phy5-q${chapter}`] : []),
  ]),
  'phy5-mid',
  'phy5-fin',
];

async function openTeacherPage(page, path) {
  await page.goto(`./#${path}`);
  await waitForIdle(page);
}

async function setPortal(page, open) {
  await openTeacherPage(page, '/teacher/settings');
  const toggle = page.locator('[data-action="toggle-portal"]');
  await expect(toggle).toContainText(open ? 'เปิดระบบตรวจคะแนน' : 'ปิดระบบตรวจคะแนน');
  await toggle.click();
  await page.locator('[data-action="confirm-portal"]').click();
  await expect(page.locator('[data-action="toggle-portal"]')).toContainText(open ? 'ปิดระบบตรวจคะแนน' : 'เปิดระบบตรวจคะแนน');
}

async function signOut(page) {
  await page.getByRole('button', { name: 'ออกจากระบบ' }).first().click();
  await expect(page.locator('[data-role="student-lookup-card"], [data-action="password-login"]').first()).toBeVisible();
}

async function lookup(page, studentId) {
  await page.goto('./');
  await page.locator('#student-lookup-id').fill(studentId);
  await page.locator('[data-action="student-lookup-submit"]').click();
}

test('score entry validates, saves only changed cells, and grades are confirmed on the server', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAsTeacher(page);
  await selectCourse(page, 'ฟิสิกส์ 5');
  await openTeacherPage(page, '/teacher/scores');
  await expect(page.locator('#score-room-select')).toBeVisible();

  const first = page.locator('input[data-student-id="10001"][data-assessment-id="phy5-w11"]');
  await expect(first).toBeVisible();
  const save = page.locator('[data-action="save-drafts"]').first();

  // Over the maximum blocks saving; a valid value enables it (T07).
  await first.fill('99');
  await first.dispatchEvent('change');
  await expect(save).toBeDisabled();
  await first.fill('8.5');
  await first.dispatchEvent('change');
  await expect(save).toBeEnabled();

  // Complete every item for 10001 so the student becomes gradable.
  for (const id of PHY5_ITEMS.slice(1)) {
    const cell = page.locator(`input[data-student-id="10001"][data-assessment-id="${id}"]`);
    await cell.fill(id.endsWith('fin') ? '40' : id.endsWith('mid') ? '32' : id.includes('-q') ? '16' : '8');
    await cell.dispatchEvent('change');
  }
  await save.click();
  await expect(page.getByText(/บันทึกคะแนนสำเร็จ 1 คน/)).toBeVisible({ timeout: 30000 });

  // OD04 grade panel: 10001 is ready, confirm it, then revoke it.
  const panel = page.locator('[data-role="grade-confirm-panel"]');
  await expect(panel).toBeVisible();
  const row = panel.locator('[data-grade-row="10001"]');
  await expect(row).toContainText('พร้อมยืนยัน');
  await panel.getByLabel('เลือก 10001', { exact: true }).check();
  await panel.locator('[data-action="confirm-selected-grades"]').click();
  await expect(panel.locator('[data-role="grade-banner"]')).toContainText('ยืนยันเกรดแล้ว 1 คน', { timeout: 30000 });
  await expect(row.locator('td').last()).not.toHaveText('ยังไม่ยืนยัน');
  await panel.getByLabel('เลือก 10001', { exact: true }).check();
  await panel.locator('[data-action="revoke-selected-grades"]').click();
  await expect(panel.locator('[data-role="grade-banner"]')).toContainText('ยกเลิกการยืนยันเกรดแล้ว 1 คน', { timeout: 30000 });
  await expect(row.locator('td').last()).toHaveText('ยังไม่ยืนยัน');

  // Confirm again and check that editing a score clears the confirmation on the server.
  await panel.getByLabel('เลือก 10001', { exact: true }).check();
  await panel.locator('[data-action="confirm-selected-grades"]').click();
  await expect(panel.locator('[data-role="grade-banner"]')).toContainText('ยืนยันเกรดแล้ว 1 คน', { timeout: 30000 });
  await first.fill('9');
  await first.dispatchEvent('change');
  await save.click();
  await expect(page.getByText(/บันทึกคะแนนสำเร็จ 1 คน/)).toBeVisible({ timeout: 30000 });
  await expect(panel.locator('[data-grade-row="10001"] td').last()).toHaveText('ยังไม่ยืนยัน');
  expect(errors).toEqual([]);
});

test('score entry table expands downward for 20, 30, and 50 students and persists in localStorage', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await loginAsTeacher(page);
  await selectCourse(page, 'ฟิสิกส์ 5');
  await page.evaluate(() => localStorage.removeItem('kt-score-table-rows'));
  await openTeacherPage(page, '/teacher/scores');

  const wrap = page.locator('[data-role="score-table-wrap"]');
  const control = page.locator('[data-role="score-table-expand-control"]');
  const btn20 = control.locator('[data-rows="20"]');
  const btn30 = control.locator('[data-rows="30"]');
  const btn50 = control.locator('[data-rows="50"]');
  await expect(wrap).toBeVisible();
  await expect(btn20).toHaveAttribute('aria-pressed', 'true');
  await expect(wrap).toHaveAttribute('data-table-rows', '20');
  await expect(wrap).toHaveAttribute('data-table-height-mode', 'capped');

  const measureWrap = () => wrap.evaluate((el) => {
    const rows = Array.from(el.querySelectorAll('tbody tr'));
    const rect = el.getBoundingClientRect();
    const row20Bottom = rows[19] ? rows[19].getBoundingClientRect().bottom - rect.top : 0;
    const row30Bottom = rows[29] ? rows[29].getBoundingClientRect().bottom - rect.top : 0;
    return {
      rowCount: rows.length,
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
      row20Bottom,
      row30Bottom,
    };
  });

  // Room ม.6/1 has 40 synthetic students: 20 rows fit completely with rows 21-40 scrollable inside.
  const m20 = await measureWrap();
  expect(m20.rowCount).toBe(40);
  expect(m20.clientHeight).toBeGreaterThanOrEqual(Math.floor(m20.row20Bottom) - 1);
  expect(m20.scrollHeight).toBeGreaterThan(m20.clientHeight);

  // An unsaved typed value must survive switching table expand size without full re-render loss.
  const firstCell = page.locator('input[data-student-id="10001"][data-assessment-id="phy5-w11"]');
  await firstCell.fill('7.5');

  await btn30.click();
  await expect(btn30).toHaveAttribute('aria-pressed', 'true');
  await expect(btn20).toHaveAttribute('aria-pressed', 'false');
  await expect(wrap).toHaveAttribute('data-table-rows', '30');
  await expect(wrap).toHaveAttribute('data-table-height-mode', 'capped');
  await expect(firstCell).toHaveValue('7.5');
  expect(await page.evaluate(() => localStorage.getItem('kt-score-table-rows'))).toBe('30');

  const m30 = await measureWrap();
  expect(m30.clientHeight).toBeGreaterThan(m20.clientHeight);
  expect(m30.clientHeight).toBeGreaterThanOrEqual(Math.floor(m30.row30Bottom) - 1);
  expect(m30.scrollHeight).toBeGreaterThan(m30.clientHeight);

  // 40 <= 50: expands to fit all 40 students with no inner vertical scrollbar.
  await btn50.click();
  await expect(btn50).toHaveAttribute('aria-pressed', 'true');
  await expect(wrap).toHaveAttribute('data-table-rows', '50');
  await expect(wrap).toHaveAttribute('data-table-height-mode', 'fit-all');
  await expect(wrap).toHaveClass(/score-table-wrap--expanded-all/);
  await expect(firstCell).toHaveValue('7.5');
  expect(await page.evaluate(() => localStorage.getItem('kt-score-table-rows'))).toBe('50');

  const m50 = await measureWrap();
  expect(m50.clientHeight).toBeGreaterThan(m30.clientHeight);
  expect(m50.scrollHeight).toBeLessThanOrEqual(m50.clientHeight + 2);

  // Reloading restores the saved 50-row preference from localStorage.
  await page.locator('[data-action="discard-edits"]').first().click();
  await page.locator('[data-action="confirm-inline-dialog"]').click();
  await page.reload();
  await loginAsTeacher(page);
  await selectCourse(page, 'ฟิสิกส์ 5');
  await openTeacherPage(page, '/teacher/scores');
  await expect(page.locator('[data-role="score-table-expand-control"] [data-rows="50"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-role="score-table-wrap"]')).toHaveAttribute('data-table-rows', '50');
  await expect(page.locator('[data-role="score-table-wrap"]')).toHaveAttribute('data-table-height-mode', 'fit-all');

  await page.evaluate(() => localStorage.removeItem('kt-score-table-rows'));
  expect(errors).toEqual([]);
});

test('Portal switch: closed by default, open shows every enrolled course without names or notes', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await lookup(page, '10001');
  await expect(page.locator('[data-role="student-portal-closed"]')).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 900 });
  await loginAsTeacher(page);
  await setPortal(page, true);
  await signOut(page);

  await page.setViewportSize({ width: 390, height: 844 });
  const responsePromise = page.waitForResponse((response) => response.url().endsWith('/local-api'));
  await lookup(page, '10001');
  const payload = await (await responsePromise).text();
  // The Portal response carries no names, notes or grades (OD03 / D021).
  expect(payload).not.toMatch(/fullName|privateNote|"grade"|นักเรียนสมมติ/);
  const tabs = page.locator('[data-role="student-course-tabs"] [data-course-index]');
  await expect(tabs).toHaveCount(4);
  await page.locator('[data-role="student-course-tabs"] button', { hasText: 'ฟิสิกส์ 5' }).click();
  await expect(page.locator('[data-role="student-course-meta"]')).toContainText('ว33205');
  await expect(page.locator('[data-role="student-cumulative-ratio"]')).toBeVisible();
  const body = await page.locator('body').innerText();
  expect(body).not.toContain('นักเรียนสมมติ 001');
  expect(body).not.toContain('10002');

  await lookup(page, '99999');
  await expect(page.locator('[data-role="student-not-found-message"]')).toHaveText(NOT_FOUND);
  await lookup(page, 'abc');
  await expect(page.locator('[data-role="student-lookup-validation"]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('students: add from another course, withdraw a mistake, and scores block withdrawal', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAsTeacher(page);
  await selectCourse(page, 'ฟิสิกส์ 5');
  await openTeacherPage(page, '/teacher/students');

  // 10151 (ม.6/4 no. 31) is not in ฟิสิกส์ 5 in the synthetic seed.
  await page.locator('[data-action="open-enroll-existing"]').click();
  const panel = page.locator('[data-role="enroll-panel"]');
  await expect(panel.getByLabel('เลือก 10151', { exact: true })).toBeVisible();
  await panel.getByLabel('เลือก 10151', { exact: true }).check();
  await panel.locator('[data-action="confirm-enroll"]').click();
  await expect(page.getByText('เพิ่มนักเรียนเข้ารายวิชานี้แล้ว 1 คน')).toBeVisible({ timeout: 30000 });

  await page.locator('#roster-search-input').fill('10151');
  await page.locator('[data-action="withdraw-student"][data-student-id="10151"]').click();
  await page.locator('[data-action="confirm-archive"]').click();
  await expect(page.getByText(/ถอนนักเรียนรหัส 10151/)).toBeVisible({ timeout: 30000 });

  // 10001 has scores in this course: the server refuses to withdraw (use "close in course" instead).
  await page.locator('#roster-search-input').fill('10001');
  await page.locator('[data-action="withdraw-student"][data-student-id="10001"]').click();
  await page.locator('[data-action="confirm-archive"]').click();
  await expect(page.locator('.app-alert--error')).toBeVisible({ timeout: 30000 });
  expect(errors).toEqual([]);
});

test('students bulk checklist: remembers selection across filters, guides scored withdraw, closes and reactivates in batch', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAsTeacher(page);
  await selectCourse(page, 'ฟิสิกส์ 5');
  await openTeacherPage(page, '/teacher/students');

  // Mobile 390px: checking students and showing the sticky bulk bar must not cause horizontal document overflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('input[data-roster-select="10002"]').check();
  await expect(page.locator('[data-role="roster-bulk-bar"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.locator('[data-action="clear-roster-selection"]').click();
  await expect(page.locator('[data-role="roster-bulk-bar"]')).toBeHidden();

  await page.setViewportSize({ width: 1280, height: 900 });

  // Enroll three students (10153–10155) into ฟิสิกส์ 5 to simulate adding students to the wrong subject (no scores yet).
  await page.locator('[data-action="open-enroll-existing"]').click();
  const enrollPanel = page.locator('[data-role="enroll-panel"]');
  for (const id of ['10153', '10154', '10155']) {
    await enrollPanel.getByLabel(`เลือก ${id}`, { exact: true }).check();
  }
  await enrollPanel.locator('[data-action="confirm-enroll"]').click();
  await expect(page.getByText('เพิ่มนักเรียนเข้ารายวิชานี้แล้ว 3 คน')).toBeVisible({ timeout: 30000 });

  // Option A: selection persists across search filters while clearly indicating hidden selected count.
  const search = page.locator('#roster-search-input');
  await search.fill('10153');
  await page.locator('input[data-roster-select="10153"]').check();
  await expect(page.locator('tr[data-student-id="10153"]')).toHaveClass(/roster-row-selected/);

  await search.fill('10154');
  await expect(page.locator('[data-role="roster-bulk-summary"]')).toContainText('อยู่นอกตัวกรองปัจจุบัน 1 คน');
  await page.locator('input[data-roster-select="10154"]').check();
  await expect(page.locator('[data-role="roster-bulk-summary"]')).toContainText('เลือกแล้ว 2 คน');

  // Also check 10002 (who already has scores in ฟิสิกส์ 5) to verify mixed withdraw guidance.
  await search.fill('10002');
  await page.locator('input[data-roster-select="10002"]').check();
  await expect(page.locator('[data-role="roster-bulk-summary"]')).toContainText('เลือกแล้ว 3 คน');

  await page.locator('[data-action="bulk-withdraw-students"]').click();
  const dialog = page.locator('[data-role="bulk-confirm-dialog"]');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-role="bulk-withdraw-blocked"]')).toContainText('10002');
  await expect(dialog.locator('[data-role="bulk-confirm-list"]')).toContainText('10153');
  await expect(dialog.locator('[data-role="bulk-confirm-list"]')).toContainText('10154');
  await expect(dialog.locator('[data-action="switch-bulk-to-deactivate"]')).toBeVisible();

  // Confirm withdrawing only the 2 unscored students; 10002 stays selected so teacher can deactivate next.
  await dialog.locator('[data-action="confirm-bulk-action"]').click();
  await expect(page.getByText('ถอนนักเรียนออกจากรายวิชานี้เรียบร้อยแล้ว 2 คน')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-role="roster-bulk-summary"]')).toContainText('เลือกแล้ว 1 คน');

  // Select 10155 as well, open withdraw dialog, and switch directly to "ปิดในรายวิชา" instead.
  await search.fill('10155');
  await page.locator('input[data-roster-select="10155"]').check();
  await page.locator('[data-action="bulk-withdraw-students"]').click();
  await expect(dialog).toHaveAttribute('data-bulk-action', 'withdraw');
  await dialog.locator('[data-action="switch-bulk-to-deactivate"]').click();
  await expect(dialog).toHaveAttribute('data-bulk-action', 'deactivate');
  await expect(dialog.locator('[data-role="bulk-confirm-list"]')).toContainText('10002');
  await expect(dialog.locator('[data-role="bulk-confirm-list"]')).toContainText('10155');
  await dialog.locator('[data-action="confirm-bulk-action"]').click();
  await expect(page.getByText('ปิดนักเรียนในรายวิชานี้เรียบร้อยแล้ว 2 คน')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('[data-role="roster-bulk-bar"]')).toBeHidden();

  // Show inactive students, select both closed students, verify Portal ON blocks bulk reactivation (GAS-OD03).
  await page.locator('#roster-show-inactive').check();
  await search.fill('10002');
  await expect(page.locator('tr[data-student-id="10002"] [data-role="student-status"]')).toHaveText('ปิดในรายวิชานี้');
  await page.locator('input[data-roster-select="10002"]').check();
  await search.fill('10155');
  await page.locator('input[data-roster-select="10155"]').check();
  await page.locator('[data-action="bulk-reactivate-students"]').click();
  await dialog.locator('[data-action="confirm-bulk-action"]').click();
  await expect(page.locator('.app-alert--error')).toContainText('กรุณาปิดระบบตรวจคะแนนของนักเรียนก่อนเปิดใช้งานนักเรียนอีกครั้ง', { timeout: 30000 });

  // Turn Portal OFF, then bulk-reactivate both students cleanly, and finally clean up 10155 via master select-all withdraw.
  await setPortal(page, false);
  await openTeacherPage(page, '/teacher/students');
  await page.locator('#roster-show-inactive').check();
  await page.locator('#roster-search-input').fill('10002');
  await page.locator('input[data-roster-select="10002"]').check();
  await page.locator('#roster-search-input').fill('10155');
  await page.locator('input[data-roster-select="10155"]').check();
  await page.locator('[data-action="bulk-reactivate-students"]').click();
  await page.locator('[data-role="bulk-confirm-dialog"] [data-action="confirm-bulk-action"]').click();
  await expect(page.getByText('เปิดใช้งานนักเรียนในรายวิชานี้อีกครั้งแล้ว 2 คน')).toBeVisible({ timeout: 30000 });

  // Use the header master checkbox on filtered 10155 to withdraw cleanly so the seed roster returns to baseline.
  await page.locator('#roster-search-input').fill('10155');
  await page.locator('[data-action="roster-select-all-visible"]').check();
  await page.locator('[data-action="bulk-withdraw-students"]').click();
  await page.locator('[data-role="bulk-confirm-dialog"] [data-action="confirm-bulk-action"]').click();
  await expect(page.getByText('ถอนนักเรียนออกจากรายวิชานี้เรียบร้อยแล้ว 1 คน')).toBeVisible({ timeout: 30000 });
  expect(errors).toEqual([]);
});

test('roster import enrolls existing students and stops the whole file on mismatched details', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAsTeacher(page);
  await selectCourse(page, 'วิทยาศาสตร์ทั่วไป');
  await openTeacherPage(page, '/teacher/students');
  const csv = (name) => ({
    name: 'roster.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(`รหัสนักเรียน,ชื่อนามสกุล,ห้อง,เลขที่\n10151,${name},ม.6/4,31\n10152,นักเรียนสมมติ 152,ม.6/4,32\n`, 'utf8'),
  });

  await page.locator('[data-action="open-import-roster"]').click();
  await page.locator('#roster-import-file').setInputFiles(csv('ชื่อไม่ตรง'));
  await page.locator('[data-action="confirm-import-roster"]').click();
  await expect(page.locator('[data-panel="roster-import"]')).toContainText('ไม่ได้นำเข้า: รหัส 10151', { timeout: 30000 });
  await page.locator('[data-action="close-import-roster"]').click();
  await page.locator('#roster-search-input').fill('10152');
  await expect(page.locator('[data-action="withdraw-student"][data-student-id="10152"]')).toHaveCount(0);

  await page.locator('[data-action="open-import-roster"]').click();
  await page.locator('#roster-import-file').setInputFiles(csv('นักเรียนสมมติ 151'));
  await page.locator('[data-action="confirm-import-roster"]').click();
  await expect(page.getByText('นำเข้านักเรียนสำเร็จ 2 รายการ')).toBeVisible({ timeout: 30000 });
  await page.locator('#roster-search-input').fill('1015');
  await expect(page.locator('[data-action="withdraw-student"][data-student-id="10151"]')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('export downloads a real XLSX with text student IDs and formula-safe cells', async ({ page }) => {
  await loginAsTeacher(page);
  await selectCourse(page, 'ฟิสิกส์ 5');
  await openTeacherPage(page, '/teacher/export');
  const downloadButton = page.locator('[data-action="download-export"]').first();
  await expect(downloadButton).toBeEnabled({ timeout: 30000 });
  const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()]);
  expect(download.suggestedFilename()).toMatch(/^Scores_ว33205_\d{8}\.xlsx$/);
  const workbook = XLSX.read(await readFile(await download.path()), { type: 'buffer' });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  const cells = Object.entries(sheet).filter(([key]) => !key.startsWith('!'));
  const idCell = cells.find(([, cell]) => cell.v === '10001');
  expect(idCell?.[1].t).toBe('s');
  expect(cells.some(([, cell]) => cell.f)).toBe(false);
});

test('reports render charts and the audit list; system backup downloads and restores', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAsTeacher(page);
  await openTeacherPage(page, '/teacher/reports');
  await page.getByRole('button', { name: /แสดงกราฟประกอบ/ }).click();
  await expect(page.locator('canvas').first()).toBeVisible({ timeout: 30000 });
  await page.getByRole('tab', { name: /ประวัติการใช้งาน/ }).click();
  await expect(page.getByRole('cell', { name: /ยืนยันเกรด|บันทึกคะแนน/ }).first()).toBeVisible({ timeout: 30000 });

  await openTeacherPage(page, '/teacher/settings');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('[data-action="export-full-backup"]').click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^AcademicScore_backup_\d{8}\.json$/);
  const backupPath = await download.path();
  const backup = JSON.parse(await readFile(backupPath, 'utf8'));
  expect(backup.data.Students.length).toBe(200);

  await page.locator('#restore-file-input').setInputFiles(backupPath);
  await expect(page.locator('[data-restore-dryrun="true"]')).toBeVisible({ timeout: 30000 });
  await page.locator('[data-confirm-pre-backup="true"]').check();
  await page.locator('[data-action="request-execute-restore"]').click();
  await page.locator('[data-action="confirm-execute-restore"]').click();
  await expect(page.getByText(/กู้คืนข้อมูลเสร็จสมบูรณ์/)).toBeVisible({ timeout: 60000 });
  // Restore closes the Portal.
  await expect(page.locator('[data-action="toggle-portal"]')).toContainText('เปิดระบบตรวจคะแนน');
  expect(errors).toEqual([]);
});

test('structure and settings: a new chapter, assessment and school name are saved and appear in the audit list', async ({ page }) => {
  const errors = collectConsoleErrors(page);
  await loginAsTeacher(page);
  await openTeacherPage(page, '/teacher/assessments');
  await page.locator('[data-action="open-create-chapter"]').click();
  await page.locator('#chapter-title-input').fill('บทสมมติสำหรับทดสอบ');
  await page.locator('#chapter-order-input').fill('9');
  await page.locator('[data-action="submit-chapter"]').click();
  await waitForIdle(page);
  await expect(page.getByText('บทสมมติสำหรับทดสอบ').first()).toBeVisible();

  await page.locator('[data-action="open-create-assessment"]').click();
  await page.locator('#assessment-category-select').selectOption('work');
  const chapter = page.locator('#assessment-chapter-select');
  await chapter.selectOption(await chapter.locator('option', { hasText: 'บทสมมติสำหรับทดสอบ' }).getAttribute('value'));
  await page.locator('#assessment-title-input').fill('ใบงานสมมติ 9.1');
  await page.locator('#assessment-order-input').fill('99');
  await page.locator('#assessment-raw-max-input').fill('10');
  await page.locator('#assessment-weighted-max-input').fill('1');
  await page.locator('[data-action="submit-assessment"]').click();
  await waitForIdle(page);
  await expect(page.getByText('ใบงานสมมติ 9.1').first()).toBeVisible();

  await openTeacherPage(page, '/teacher/settings');
  await page.locator('#settings-school-name').fill('โรงเรียนสมมติเพื่อการทดสอบ');
  await page.locator('[data-action="save-school-name"]').click();
  await waitForIdle(page);
  await page.reload(); // The token lives in page memory, so a reload signs out; the value must come from the server.
  await loginAsTeacher(page);
  await openTeacherPage(page, '/teacher/settings');
  await expect(page.locator('#settings-school-name')).toHaveValue('โรงเรียนสมมติเพื่อการทดสอบ');

  await openTeacherPage(page, '/teacher/reports');
  await page.getByRole('tab', { name: /ประวัติการใช้งาน/ }).click();
  const audit = page.locator('[data-audit-table] tbody');
  await expect(audit.locator('tr').first()).toContainText('บันทึกชื่อโรงเรียน', { timeout: 30000 });
  await expect(audit.locator('tr').nth(1)).toContainText('บันทึกข้อมูล');
  await expect(audit.locator('tr').nth(2)).toContainText('บันทึกข้อมูล');
  expect(errors).toEqual([]);
});
