import { expect, test } from '@playwright/test';

test('Thai routing, authorization, score editing, Portal and file export', async ({ page }) => {
  await page.goto('#/admin/scores');
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบครูผู้สอน' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบครูผู้สอน' })).toBeVisible();
  await page.getByRole('link', { name: 'นักเรียน', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'ตรวจสอบคะแนน' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบครูผู้สอน' })).toBeVisible();
  await page.goForward();
  await page.getByLabel('รหัสนักเรียน').fill('0007');
  await page.getByRole('button', { name: 'ตรวจสอบคะแนน' }).click();
  await expect(page.getByRole('status')).toHaveText('ระบบตรวจคะแนนยังปิดอยู่');
  await page.getByRole('link', { name: 'ครูผู้สอน' }).click();
  await page.getByLabel('รหัสผ่านทดสอบ').fill(process.env.POC_BROWSER_PASSWORD);
  await page.getByRole('button', { name: 'เข้าสู่ระบบ' }).click();
  await expect(page.getByRole('heading', { name: 'ภาพรวม' })).toBeVisible();
  await expect(page.getByText('150', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'กรอกคะแนน' }).click();
  await page.getByRole('button', { name: 'แก้ไข 0007' }).click();
  await page.getByLabel('คะแนนดิบ').fill('5');
  await page.getByRole('button', { name: 'บันทึกคะแนน' }).click();
  await expect(page.getByRole('status')).toContainText('บันทึก 1 รายการ');
  await page.getByRole('button', { name: 'กรอกคะแนนหลายรายการ' }).click();
  await expect(page.getByLabel('กลุ่มเป้าหมาย')).toHaveValue('selected');
  await expect(page.getByLabel('วิธีบันทึก')).toHaveValue('pending');
  await page.getByLabel('คะแนนเดียวกันทั้งกลุ่ม').fill('3');
  await page.getByRole('button', { name: 'ตรวจรายการก่อนบันทึก' }).click();
  await expect(page.getByRole('status')).toContainText('อย่างน้อยสองคน');
  await page.getByLabel('เลือก 0008').check();
  await page.getByLabel('เลือก 0009').check();
  await page.getByRole('button', { name: 'กรอกคะแนนหลายรายการ' }).click();
  await page.getByLabel('คะแนนเดียวกันทั้งกลุ่ม').fill('3');
  await page.getByRole('button', { name: 'ตรวจรายการก่อนบันทึก' }).click();
  await expect(page.getByText('ใบงานคลื่น · 2 คน')).toBeVisible();
  await page.getByRole('button', { name: 'ยืนยันบันทึกเฉพาะรายการรอตรวจ' }).click();
  await expect(page.getByRole('status')).toContainText('บันทึก 2 รายการ');
  for (const pageName of ['รายวิชา', 'ห้องเรียนและนักเรียน', 'รายการประเมิน', 'รายงาน']) {
    await page.getByRole('link', { name: pageName, exact: true }).click();
    await expect(page.getByRole('heading', { level: 1, name: pageName, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'แสดงรายงาน' }).click();
  await expect(page.getByRole('heading', { name: 'แยกตามรายการประเมิน' })).toBeVisible();
  await page.getByRole('link', { name: 'ตั้งค่า' }).click();
  await page.getByRole('button', { name: 'เปิดระบบตรวจคะแนน' }).click();
  await expect(page.getByText('สถานะ เปิด')).toBeVisible();
  await page.getByRole('link', { name: 'นักเรียน', exact: true }).click();
  await page.getByLabel('รหัสนักเรียน').fill('0007');
  await page.getByRole('button', { name: 'ตรวจสอบคะแนน' }).click();
  await expect(page.getByText('5 / 10')).toBeVisible();
  await expect(page.getByText('นักเรียนสมมติ 1', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'ครูผู้สอน' }).click();
  await page.getByRole('link', { name: 'ส่งออก' }).click();
  await page.getByLabel('ประเภทไฟล์').selectOption('xlsx');
  const [download] = await Promise.all([
    page.waitForEvent('download'), page.getByRole('button', { name: 'ดาวน์โหลดรายงาน' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('academic-scores.xlsx');
  await page.getByRole('button', { name: 'ออกจากระบบ' }).click();
  await expect(page.getByRole('heading', { name: 'เข้าสู่ระบบครูผู้สอน' })).toBeVisible();
});

test('mobile Thai layout keeps content in viewport with keyboard focus and dark mode', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('#/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'ข้ามไปยังเนื้อหา' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#content')).toBeFocused();
  await page.getByRole('button', { name: 'โหมดกลางคืน' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-bs-theme', 'dark');
  await expect(page.getByRole('button', { name: 'ตรวจสอบคะแนน' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
});

test('Pages build sends credential-free transport requests only', async ({ page }) => {
  const { build, preview } = await import('vite');
  const endpoint = 'https://script.google.com/macros/s/local-build-check/exec';
  const previous = process.env.VITE_GAS_TRANSPORT_URL;
  process.env.VITE_GAS_TRANSPORT_URL = endpoint;
  try {
    await build({ logLevel: 'silent', build: { outDir: 'dist/pages-test' } });
  } finally {
    if (previous === undefined) delete process.env.VITE_GAS_TRANSPORT_URL;
    else process.env.VITE_GAS_TRANSPORT_URL = previous;
  }
  const server = await preview({ logLevel: 'silent', build: { outDir: 'dist/pages-test' },
    preview: { host: '127.0.0.1', port: 4181, strictPort: true } });
  try {
    const outgoing = [];
    await page.route(endpoint, async route => {
      const request = route.request();
      outgoing.push(request.postDataJSON());
      expect(request.method()).toBe('POST');
      expect(await request.headerValue('cookie')).toBeNull();
      expect(await request.headerValue('authorization')).toBeNull();
      expect(await request.headerValue('content-type')).toContain('text/plain');
      await route.fulfill({ json: { version: 1, ok: true, data: { apiVersion: 1, transportOnly: true } },
        headers: { 'access-control-allow-origin': '*' } });
    });
    await page.goto('http://127.0.0.1:4181/Academic-Score-System-GAS/');
    await page.getByRole('button', { name: 'ทดสอบการเชื่อมต่อ' }).click();
    await expect(page.getByRole('status')).toHaveText('เชื่อมต่อสำเร็จ รุ่น API 1');
    await expect(page.getByLabel('รหัสนักเรียน')).toHaveCount(0);
    await page.getByRole('link', { name: 'ครูผู้สอน' }).click();
    await expect(page.getByLabel('รหัสผ่านทดสอบ')).toHaveCount(0);
    expect(outgoing).toEqual([{ version: 1, action: 'app.info', payload: {} }]);
  } finally {
    await new Promise(resolve => server.httpServer.close(resolve));
  }
});
