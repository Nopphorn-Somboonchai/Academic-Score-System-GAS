import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Script } from 'node:vm';
import { expect, test } from '@playwright/test';
import { createApplication } from '../../gas/application.js';
import { createAuth, initialAuth, passwordVerifier } from '../../gas/auth.js';
import { initialDatabase } from '../../gas/database.js';
import { protectHtmlServiceScript } from '../../scripts/html-service-script.js';
import { createSyntheticSheetStore } from '../fake-sheets-service.js';
import { syntheticDatabase } from '../synthetic-seed.js';

let document;
test.beforeAll(async () => {
  execFileSync(process.execPath, ['scripts/build-gas-app.js']);
  document = await readFile('dist-gas-app/Application.html', 'utf8');
});

// The production application and auth on the production Sheets adapter over the Sheets fake.
function syntheticServer(store) {
  const password = process.env.POC_BROWSER_PASSWORD;
  const salt = randomBytes(16).toString('hex');
  let state = initialAuth();
  const auth = createAuth({
    verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
    read: () => state, write: next => { state = next; },
  });
  return { password, dispatch: createApplication({ store, auth }) };
}

// Serves Application.html in a sandboxed iframe the way HTML Service does, with google.script.run
// answered by `rpc`. Every other request is blocked and recorded.
async function openPackagedApp(page, rpc) {
  await page.exposeFunction('dispatchSyntheticRpc', rpc);
  await page.addInitScript(() => {
    if (location.hostname !== 'app.gas-fixture.test') return;
    window.google = { script: { run: {
      withSuccessHandler(success) {
        return { withFailureHandler: failure => ({
          dispatchApplication: body => window.dispatchSyntheticRpc(body).then(success, failure),
        }) };
      },
    } } };
  });
  const blockedRequests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.route('**/*', route => {
    switch (route.request().url()) {
      case 'https://host.gas-fixture.test/':
        return route.fulfill({ contentType: 'text/html', body:
          '<iframe style="width: 100%; height: 90vh" sandbox="allow-same-origin allow-scripts allow-forms allow-downloads" src="https://app.gas-fixture.test/"></iframe>' });
      case 'https://app.gas-fixture.test/':
        return route.fulfill({ contentType: 'text/html; charset=utf-8', body: document });
      default:
        blockedRequests.push(new URL(route.request().url()).origin);
        return route.abort();
    }
  });
  await page.goto('https://host.gas-fixture.test/');
  const frame = () => page.frames().find(item => item.url().startsWith('https://app.gas-fixture.test/'));
  return { app: page.frameLocator('iframe'), frame, blockedRequests, errors };
}

test('the packaged app uses RPC in a sandbox and retries a committed write exactly once', async ({ page }) => {
  test.setTimeout(45000);
  expect(document).not.toMatch(/<script\b[^>]*\bsrc=|<link\b[^>]*\brel="stylesheet"/i);
  const inline = document.match(/<script>\n([\s\S]*?)\n<\/script>/)?.[1];
  expect(inline).toBeDefined();
  new Script(inline, { filename: 'Application.inline.js' });
  expect(protectHtmlServiceScript(inline) === inline).toBe(true);
  // Fresh 200-row grids, as initializeDatabase makes them.
  const store = createSyntheticSheetStore(initialDatabase());
  const { password, dispatch } = syntheticServer(store);
  const writes = [];
  let currentToken;
  const { app, frame, blockedRequests, errors } = await openPackagedApp(page, body => {
    const request = JSON.parse(body);
    const result = dispatch(request);
    if (request.action === 'admin.login' && result.ok) currentToken = result.data.token;
    if (request.action === 'records.save') {
      writes.push(request.payload);
      if (writes.length === 1 && result.ok) return null; // The write committed and the acknowledgement was lost.
    }
    return result;
  });
  const loginButton = app.locator('[data-action="password-login"]');
  const loginLink = app.locator('[data-role="teacher-login-link"]');
  const login = async () => {
    await app.getByLabel('รหัสผ่าน', { exact: true }).fill(password);
    await loginButton.click();
  };
  const call = (action, token, payload = {}) => dispatch({ version: 1, action, payload, token });
  const createCourse = async (code, title) => {
    for (const [field, value] of Object.entries({ subjectCode: code, title, term: '1', academicYear: '2569', semesterMax: '100' })) {
      await app.locator('#new-course-' + field).fill(value);
    }
    await app.locator('[data-action="create-course"]').click();
  };

  await loginLink.click();
  await expect(loginButton).toBeEnabled();
  await login();
  await app.getByRole('link', { name: 'ไปหน้าตั้งค่าเพื่อสร้างรายวิชา' }).click();
  await expect(app.locator('[data-portal-state]')).toHaveAttribute('data-portal-state', 'off');
  await createCourse('INT502', 'Synthetic RPC course');
  await expect.poll(() => writes.length).toBe(2);
  expect(writes[1]).toEqual(writes[0]);
  expect(store.state().Courses).toHaveLength(1);
  expect(store.state().AuditLogs).toHaveLength(1);
  expect(call('records.save', currentToken, { ...writes[0], revision: 1 }).error.code).toBe('DUPLICATE_OPERATION');
  expect(call('records.save', currentToken, { ...writes[0], operationId: 'synthetic-stale-operation' }).error.code)
    .toBe('VERSION_CONFLICT');
  expect(call('admin.session', currentToken).data.active).toBe(true);
  await expect(app.locator('[data-settings-banner]')).toContainText('Synthetic RPC course');
  // GAS-BUG-001: the audit tab lists the receipt that the Sheets adapter appended below the grid end.
  const appFrame = frame();
  await appFrame.evaluate(() => { location.hash = '#/teacher/reports'; });
  await app.getByRole('tab', { name: /ประวัติการใช้งาน/ }).click();
  await expect(app.locator('[data-audit-table] tbody tr')).toHaveCount(1);
  await expect(app.locator('[data-audit-table] tbody')).toContainText('บันทึกข้อมูล');
  await appFrame.evaluate(() => { location.hash = '#/teacher/settings'; });

  const downloadReady = page.waitForEvent('download', { timeout: 8000 });
  await app.locator('[data-action="export-full-backup"]').click();
  const download = await downloadReady;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
  await download.delete();

  const previousToken = currentToken;
  await page.reload();
  await loginLink.click();
  await login();
  await expect(app.getByRole('heading', { name: /Synthetic RPC course/ }).first()).toBeVisible();
  expect(call('admin.session', previousToken).error.code).toBe('UNAUTHORIZED');
  const signedInToken = currentToken;
  await app.locator('[data-action="header-sign-out"]').click();
  await expect(loginButton).toBeVisible();
  expect(call('admin.session', signedInToken).error.code).toBe('UNAUTHORIZED');
  expect(call('admin.data').error.code).toBe('UNAUTHORIZED');
  expect(call('student.lookup', undefined, { studentId: '0007' }).error.code).toBe('PORTAL_CLOSED');
  expect(blockedRequests).toEqual([]);
  expect(errors).toEqual([]);
});

test('the packaged Portal answers a synthetic student only while the teacher keeps it ON', async ({ page }) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 390, height: 844 });
  const store = createSyntheticSheetStore(syntheticDatabase());
  const { password, dispatch } = syntheticServer(store);
  const lookups = [];
  const { app, frame, blockedRequests, errors } = await openPackagedApp(page, body => {
    const request = JSON.parse(body);
    const result = dispatch(request);
    if (request.action === 'student.lookup') lookups.push({ token: request.token, text: JSON.stringify(result) });
    return result;
  });
  const lookup = async studentId => {
    await frame().evaluate(() => { location.hash = '#/'; });
    await app.locator('#student-lookup-id').fill(studentId);
    await app.locator('[data-action="student-lookup-submit"]').click();
  };
  const setPortal = async open => {
    await app.locator('[data-role="teacher-login-link"]').click();
    await app.getByLabel('รหัสผ่าน', { exact: true }).fill(password);
    await app.locator('[data-action="password-login"]').click();
    await expect(app.locator('[data-action="header-sign-out"]')).toBeVisible({ timeout: 30000 });
    await frame().evaluate(() => { location.hash = '#/teacher/settings'; });
    await app.locator('[data-action="toggle-portal"]').click();
    await app.locator('[data-action="confirm-portal"]').click();
    await expect(app.locator('[data-portal-state]')).toHaveAttribute('data-portal-state', open ? 'on' : 'off');
    await app.locator('[data-action="header-sign-out"]').click();
    await expect(app.locator('[data-action="password-login"]')).toBeVisible();
  };

  await lookup('10001');
  await expect(app.locator('[data-role="student-portal-closed"]')).toBeVisible();

  await setPortal(true);
  await lookup('10001');
  // 10001 (ม.6/1, number 1) studies all four synthetic courses.
  await expect(app.locator('[data-role="student-course-tabs"] [data-course-index]')).toHaveCount(4);
  await expect(app.locator('[data-role="student-identity-meta"]')).toContainText('ม.6/1');
  await expect(app.locator('[data-role="student-cumulative-ratio"]')).toBeVisible();
  const body = await app.locator('body').innerText();
  expect(body).not.toContain('นักเรียนสมมติ');
  expect(lookups.at(-1).token).toBeUndefined();
  expect(lookups.at(-1).text).not.toMatch(/fullName|privateNote|"grade"|นักเรียนสมมติ|enrollments|10002/);
  // The page fits the phone width and the night theme applies to the result.
  expect(await frame().evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await app.locator('[data-action="theme-toggle"]').first().click();
  expect(await frame().evaluate(() => document.documentElement.getAttribute('data-bs-theme'))).toBe('dark');
  await expect(app.locator('[data-role="student-cumulative-ratio"]')).toBeVisible();

  await lookup('99999');
  await expect(app.locator('[data-role="student-not-found-message"]')).toBeVisible();

  await setPortal(false);
  await lookup('10001');
  await expect(app.locator('[data-role="student-portal-closed"]')).toBeVisible();
  expect(dispatch({ version: 1, action: 'student.lookup', payload: { studentId: '10001' } }).error.code).toBe('PORTAL_CLOSED');
  expect(store.state().Settings[0].portalEnabled).toBe(false);
  expect(blockedRequests).toEqual([]);
  expect(errors).toEqual([]);
});
