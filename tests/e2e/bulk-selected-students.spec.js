// Port of the original bulk-selected-students acceptance spec (D023) to the synthetic seed:
// course ฟิสิกส์ 5, room ม.6/1 = students 10001–10040, ม.6/2 = 10041–10080. In the demo fill the final
// exam (phy5-fin) is still blank for everyone, which plays the role of the original empty quiz column.
import { expect, test } from '@playwright/test';
import { loginAsTeacher, selectCourse, waitForIdle } from './helpers.js';

test.describe.configure({ mode: 'serial' });

const FINAL = 'phy5-fin';
const WORK = 'phy5-w11';
const checkbox = (page, id) => page.locator(`input[data-bulk-student="${id}"]`);
const score = (page, id, assessmentId = FINAL) =>
  page.locator(`input[data-student-id="${id}"][data-assessment-id="${assessmentId}"]`);

test.beforeEach(async ({ page }) => {
  await loginAsTeacher(page);
  await selectCourse(page, 'ฟิสิกส์ 5');
  await page.goto('./#/teacher/scores');
  await waitForIdle(page);
  await expect(score(page, '10001')).toBeVisible();
});

test('selects visible student IDs only, clears on search and room changes, and supports the visible group', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const bulk = page.getByRole('button', { name: 'กรอกแบบกลุ่ม (Bulk)', exact: true });
  const count = page.locator('#bulk-selection-count');
  const apply = page.locator('[data-action="apply-bulk"]');
  const search = page.getByRole('searchbox', { name: 'ค้นหานักเรียน' });
  const room = page.getByLabel('ห้องเรียน', { exact: true });
  const selectVisible = page.getByRole('button', { name: 'เลือกทุกคนที่แสดง' });
  const clear = page.getByRole('button', { name: 'ล้างการเลือก' });

  await expect(checkbox(page, '10001')).toHaveCount(0);
  await bulk.click();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(count).toContainText('เลือก 0/40 คน');
  await expect(apply).toBeDisabled();
  await checkbox(page, '10001').press('Space');
  await expect(checkbox(page, '10001')).toBeChecked();
  await expect(count).toContainText('เลือก 1/40 คน');
  await expect(apply).toBeDisabled();

  await search.fill('10005');
  await expect(count).toContainText('เลือก 0/1 คน');
  await selectVisible.click();
  await expect(checkbox(page, '10005')).toBeChecked();
  await expect(page.locator('.score-row-selected')).toHaveAttribute('data-student-row', '10005');
  await expect(apply).toBeDisabled();
  await search.fill('ไม่มีนักเรียนตรงกับคำค้นทดสอบ');
  await expect(count).toContainText('เลือก 0/0 คน');
  await expect(selectVisible).toBeDisabled();
  await expect(apply).toBeDisabled();
  await search.clear();
  await expect(count).toContainText('เลือก 0/40 คน');
  await selectVisible.click();
  await expect(page.locator('.score-row-selected')).toHaveCount(40);
  await expect(apply).toBeEnabled();
  await checkbox(page, '10002').uncheck();
  await expect(count).toContainText('เลือก 39/40 คน');
  await clear.click();
  await expect(count).toContainText('เลือก 0/40 คน');
  await expect(page.locator('.score-row-selected')).toHaveCount(0);
  await expect(apply).toBeDisabled();

  await selectVisible.click();
  await room.selectOption('m6-2');
  await expect(count).toContainText('เลือก 0/40 คน');
  await expect(checkbox(page, '10041')).not.toBeChecked();
  await expect(apply).toBeDisabled();
  await room.selectOption('m6-1');
  await expect(count).toContainText('เลือก 0/40 คน');
  await expect(page.locator('[data-bulk-student]:checked')).toHaveCount(0);

  await room.selectOption('m6-2');
  await expect(checkbox(page, '10041')).toBeVisible();
  await page.getByLabel('กลุ่มนักเรียน').selectOption('visible');
  await page.locator('#bulk-assessment').selectOption(FINAL);
  await page.locator('#bulk-score-val').fill('3');
  await apply.click();
  await expect(score(page, '10041')).toHaveValue('3');
});

test('applies selected scores or statuses, requires overwrite confirmation, and saves only edited cells', async ({ page }) => {
  const apply = page.locator('[data-action="apply-bulk"]');
  const undo = page.locator('[data-action="undo-edit"]');
  const save = page.locator('[data-action="save-drafts"]').first();
  const banner = page.locator('[data-role="score-banner"]');
  const overwrite = page.getByRole('dialog', { name: 'ยืนยันการเขียนทับแบบกลุ่ม' });
  const room = page.getByLabel('ห้องเรียน', { exact: true });

  // 10001 already has a final score (the original seed had 00101 = 18 in its quiz column).
  await score(page, '10001').fill('18');
  await score(page, '10001').dispatchEvent('change');
  await save.click();
  await expect(banner).toContainText('บันทึกคะแนนสำเร็จ 1 คน', { timeout: 30000 });

  await page.getByRole('button', { name: 'กรอกแบบกลุ่ม (Bulk)', exact: true }).click();
  await expect(page.getByLabel('นโยบายการกรอก')).toHaveValue('empty_only');
  await page.locator('#bulk-assessment').selectOption(FINAL);
  await checkbox(page, '10005').check();
  await checkbox(page, '10006').check();
  await page.locator('#bulk-score-val').fill('51');
  await apply.click();
  await expect(page.locator('[data-role="bulk-entry-panel"]').getByRole('alert')).toBeVisible();
  await expect(save).toBeDisabled();
  await page.locator('#bulk-score-val').fill('0');
  await apply.click();
  await expect(score(page, '10005')).toHaveValue('0');
  await expect(score(page, '10006')).toHaveValue('0');
  await expect(score(page, '10001')).toHaveValue('18');
  await expect(undo).toHaveText('ย้อนกลับ (1)');
  await room.selectOption('m6-2');
  await page.locator('[data-action="cancel-inline-dialog"]').click();
  await expect(room).toHaveValue('m6-1');
  await expect(checkbox(page, '10005')).toBeChecked();
  await undo.click();
  await expect(score(page, '10005')).toHaveValue('');
  await expect(score(page, '10006')).toHaveValue('');
  await expect(save).toBeDisabled();

  await checkbox(page, '10006').uncheck();
  await checkbox(page, '10001').check();
  await page.locator('#bulk-mode').selectOption('status');
  await page.locator('#bulk-status-val').selectOption('missing');
  await apply.click();
  await expect(banner).toContainText('1 คน (ข้าม 1 คน)');
  await expect(score(page, '10001')).toHaveValue('18');
  await undo.click();

  await page.getByLabel('นโยบายการกรอก').selectOption('overwrite');
  await apply.click();
  await expect(overwrite).toBeVisible();
  await expect(score(page, '10001')).toHaveValue('18');
  await overwrite.getByRole('button', { name: 'ยกเลิก', exact: true }).click();
  await expect(overwrite).toHaveCount(0);
  await expect(save).toBeDisabled();
  await apply.click();
  await page.keyboard.press('Escape');
  await expect(overwrite).toHaveCount(0);
  await apply.click();
  await overwrite.getByRole('button', { name: 'ยืนยันการเขียนทับ' }).click();
  await expect(banner).toContainText('2 คน (ข้าม 0 คน)');
  await expect(undo).toHaveText('ย้อนกลับ (1)');
  await expect(score(page, '10001')).toHaveValue('');
  await expect(score(page, '10006')).toHaveValue('');
  await save.click();
  await expect(banner).toContainText('บันทึกคะแนนสำเร็จ 2 คน', { timeout: 30000 });
  await expect(undo).toBeDisabled();

  await room.selectOption('m6-2');
  await expect(score(page, '10041')).toBeVisible();
  await room.selectOption('m6-1');
  await score(page, '10001').press('F2');
  await expect(page.locator('#cell-detail-status')).toHaveValue('missing');
  await page.locator('[data-action="close-cell-detail"]').click();
  await score(page, '10005').press('F2');
  await expect(page.locator('#cell-detail-status')).toHaveValue('missing');
  await page.locator('[data-action="close-cell-detail"]').click();
  await score(page, '10006').press('F2');
  await expect(page.locator('#cell-detail-status')).toHaveValue('pending');
});

test('keeps grid keyboard navigation and Excel paste aligned while row selection is enabled', async ({ page }) => {
  const first = await score(page, '10001', WORK).inputValue();
  const second = await score(page, '10002', WORK).inputValue();
  await page.getByRole('button', { name: 'กรอกแบบกลุ่ม (Bulk)', exact: true }).click();
  await checkbox(page, '10005').check();
  await score(page, '10001', WORK).press('Enter');
  await expect(score(page, '10002', WORK)).toBeFocused();
  await score(page, '10001', WORK).evaluate((input) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', '2\r\n3');
    input.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }));
  });
  await page.locator('[data-action="confirm-paste"]').click();
  await expect(score(page, '10001', WORK)).toHaveValue('2');
  await expect(score(page, '10002', WORK)).toHaveValue('3');
  await expect(checkbox(page, '10005')).toBeChecked();
  await score(page, '10006', WORK).fill('99');
  await score(page, '10006', WORK).dispatchEvent('change');
  await page.locator('[data-action="undo-edit"]').click();
  await expect(score(page, '10001', WORK)).toHaveValue(first);
  await expect(score(page, '10002', WORK)).toHaveValue(second);
  await expect(score(page, '10006', WORK)).toHaveValue('99');
  await expect(score(page, '10006', WORK)).toHaveAttribute('aria-invalid', 'true');
});
