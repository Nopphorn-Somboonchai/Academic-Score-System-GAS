import assert from 'node:assert/strict';
import { createHash, createHmac, pbkdf2Sync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createContext, Script } from 'node:vm';
import { fileURLToPath } from 'node:url';
import { build, transformWithOxc } from 'vite';

const configFile = new URL('../gas/vite.config.js', import.meta.url);
const outputs = await build({
  configFile: fileURLToPath(configFile),
  logLevel: 'silent',
  build: { write: false },
});
const files = outputs.flatMap(output => output.output);
const code = files.find(file => file.fileName === 'Code.gs').code;
const manifest = JSON.parse(Buffer.from(files.find(file => file.fileName === 'appsscript.json').source));
const stagingOutputs = await build({
  configFile: fileURLToPath(configFile),
  mode: 'staging',
  logLevel: 'silent',
  build: { write: false },
});
const stagingFiles = stagingOutputs.flatMap(output => output.output);

test('GAS artifact needs no further ES2019 syntax lowering and preserves V8 and the MIT notice', async () => {
  const modern = await transformWithOxc(code, 'Code.js', { target: 'esnext' });
  const es2019 = await transformWithOxc(code, 'Code.js', { target: 'es2019' });
  assert.ok(modern.code === es2019.code, 'The GAS artifact still contains syntax that needs ES2019 lowering');
  assert.equal(manifest.runtimeVersion, 'V8');

  const license = await readFile(new URL('../node_modules/@noble/hashes/LICENSE', import.meta.url), 'utf8');
  const notice = license.trimEnd().split(/\r?\n/).map(line => line ? '// ' + line : '//').join('\n');
  assert.ok(code.startsWith(notice));
});

test('the bundled GAS endpoint verifies passwords and sessions without browser or recent Object APIs', () => {
  const password = 'synthetic-\u0e01';
  const salt = Buffer.alloc(16, 23);
  const key = Buffer.alloc(32, 42);
  const verifier = pbkdf2Sync('"synthetic-\\u0e01"', salt, 600_000, 32, 'sha256').toString('hex');
  const props = new Map([
    ['TEST_MODE', 'isolated'],
    ['SHEET_ID', 'synthetic-test-sheet-id'],
    ['PASSWORD_SALT', salt.toString('hex')],
    ['PASSWORD_VERIFIER', verifier],
    ['SESSION_KEY', key.toString('hex')],
    ['AUTH_STATE', JSON.stringify({ failures: 0, blockedUntil: 0, counter: 0, session: null })],
  ]);
  const context = createContext({
    PropertiesService: { getScriptProperties: () => ({
      getProperty: name => props.get(name) ?? null,
      setProperty: (name, value) => props.set(name, value),
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock() {} }) },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: text => ({ setMimeType: () => text }),
    },
    Sheets: {
      Spreadsheets: { Values: { batchGet: (_id, { ranges }) => ({
        valueRanges: ranges.map(range => ({
          values: [['id', 'record'], ...(range.startsWith('Settings!') ? [['system', JSON.stringify({
            id: 'system', schoolName: '', portalEnabled: false, restoring: false, version: 0,
          })]] : [])],
        })),
      }) } },
    },
    TextEncoder: undefined,
    TextDecoder: undefined,
    crypto: undefined,
  });

  new Script('delete Object.hasOwn;').runInContext(context);
  new Script(code, { filename: 'Code.gs' }).runInContext(context);
  assert.equal(typeof context.initializeDatabase, 'function');
  assert.equal(typeof context.runSyntheticDiagnostics, 'function');

  const call = (action, payload = {}, token) => JSON.parse(context.doPost({ postData: {
    contents: JSON.stringify({ version: 1, action, payload, token }),
  } }));
  const login = call('admin.login', { password });
  assert.equal(login.ok, true, JSON.stringify(login));
  const expectedToken = createHmac('sha256', key).update('"gas-poc-session:1"').digest('hex');
  assert.equal(login.data.token, expectedToken);
  assert.equal(JSON.parse(props.get('AUTH_STATE')).session.digest,
    createHash('sha256').update(JSON.stringify(expectedToken)).digest('hex'));
  assert.equal(call('admin.session', {}, expectedToken).data.active, true);
  assert.equal(call('portal.set', { enabled: true }, expectedToken).error.code, 'INVALID_PAYLOAD');
  assert.equal(call('student.lookup', { studentId: '0007' }).error.code, 'PORTAL_CLOSED');
  assert.equal(call('admin.logout', {}, expectedToken).ok, true);
  assert.equal(call('admin.session', {}, expectedToken).error.code, 'UNAUTHORIZED');
  props.delete('TEST_MODE');
  assert.equal(call('app.info').data.transportOnly, true);
  assert.equal(call('admin.login').error.code, 'TRANSPORT_ONLY');
});

test('the staging build is owner-only and checks only the fixed ranges needed for readiness', () => {
  const stagingManifest = JSON.parse(Buffer.from(stagingFiles.find(file => file.fileName === 'appsscript.json').source));
  assert.deepEqual(stagingManifest.webapp, { access: 'MYSELF', executeAs: 'USER_DEPLOYING' });
  assert.deepEqual(stagingManifest.oauthScopes, ['https://www.googleapis.com/auth/spreadsheets.readonly']);
  assert.ok(stagingFiles.some(file => file.fileName === 'Environment.html'));
  assert.ok(!files.some(file => file.fileName === 'Environment.html'));
  assert.equal(manifest.webapp, undefined);

  const props = new Map([['SHEET_ID', 'synthetic-staging-sheet-id']]);
  let batchCalls = 0;
  let validHeaders = true;
  let portalEnabled = false;
  let readable = true;
  const context = createContext({
    PropertiesService: { getScriptProperties: () => ({ getProperty: name => props.get(name) ?? null }) },
    Sheets: { Spreadsheets: { Values: { batchGet: (_id, { ranges }) => {
      batchCalls++;
      assert.equal(ranges.join(','), [
        'Settings!A1:B2', 'Courses!A1:B1', 'Classrooms!A1:B1', 'Students!A1:B1', 'Chapters!A1:B1',
        'Assessments!A1:B1', 'Scores!A1:B1', 'GradingPolicy!A1:B1', 'ExportPresets!A1:B1', 'AuditLogs!A1:B1',
      ].join(','));
      if (!readable) throw new Error('private details');
      return { valueRanges: ranges.map((_, index) => ({
        values: index === 0 ? [['id', 'record'], ['system', JSON.stringify({
          id: 'system', schoolName: 'synthetic', portalEnabled, restoring: false,
        })]] : [[validHeaders ? 'id' : 'wrong', 'record']],
      })) };
    } } } },
  });
  const stagingCode = stagingFiles.find(file => file.fileName === 'Code.gs').code;
  new Script(stagingCode, { filename: 'Code.gs' }).runInContext(context);

  assert.equal(typeof context.doGet, 'function');
  assert.equal(context.doPost, undefined);
  assert.equal(context.initializeDatabase, undefined);
  assert.equal(context.runSyntheticDiagnostics, undefined);
  const check = () => JSON.parse(JSON.stringify(context.checkStaging()));
  assert.deepEqual(check(), { ok: false, code: 'ISOLATED_API_REQUIRED' });
  assert.equal(batchCalls, 0);

  props.set('TEST_MODE', 'isolated');
  assert.deepEqual(check(), { ok: true, apiVersion: 1, checkedTabs: 10, portalOff: true });
  portalEnabled = true;
  assert.deepEqual(check(), { ok: false, code: 'PORTAL_NOT_READY', checkedTabs: 10 });
  validHeaders = false;
  assert.deepEqual(check(), { ok: false, code: 'INVALID_SCHEMA', checkedTabs: 1 });
  readable = false;
  assert.deepEqual(check(), { ok: false, code: 'SHEET_CHECK_FAILED' });
});

test('the full build exposes only the HTML entry and the isolated API dispatcher', async () => {
  const [output] = await build({
    configFile: fileURLToPath(configFile), mode: 'gas-app', logLevel: 'silent', build: { write: false },
  });
  const fullCode = output.output.find(file => file.fileName === 'Code.gs').code;
  const fullManifest = JSON.parse(Buffer.from(output.output.find(file => file.fileName === 'appsscript.json').source));
  assert.deepEqual(fullManifest.webapp, { access: 'MYSELF', executeAs: 'USER_DEPLOYING' });
  assert.deepEqual(fullManifest.oauthScopes, ['https://www.googleapis.com/auth/spreadsheets']);
  let isolated = false;
  let locked = true;
  const context = createContext({
    PropertiesService: { getScriptProperties: () => ({
      getProperty: name => name === 'TEST_MODE' ? (isolated ? 'isolated' : null) : 'synthetic-test-sheet-id',
    }) },
    LockService: { getScriptLock: () => ({ tryLock: () => locked, releaseLock() {} }) },
    Sheets: {},
    HtmlService: {
      createHtmlOutput: text => text,
      createHtmlOutputFromFile: name => ({ setTitle: () => ({ addMetaTag: () => name }) }),
    },
  });
  new Script(fullCode).runInContext(context);
  for (const endpoint of ['doPost', 'initializeDatabase', 'runSyntheticDiagnostics', 'checkStaging']) {
    assert.equal(context[endpoint], undefined);
  }
  const request = (action, token) => JSON.stringify({ version: 1, action, payload: {}, token });
  const rpc = context.dispatchApplication;
  assert.equal(context.doGet(), 'TRANSPORT_ONLY');
  assert.equal(rpc(request('app.info')).error.code, 'TRANSPORT_ONLY');
  isolated = true;
  assert.equal(context.doGet(), 'Application');
  assert.equal(rpc(request('app.info')).data.apiVersion, 1);
  assert.equal(rpc('{').error.code, 'INVALID_REQUEST');
  assert.equal(rpc(request('admin.data', 'synthetic-invalid')).error.code, 'UNAUTHORIZED');
  locked = false;
  assert.equal(rpc(request('admin.data')).error.code, 'UNAVAILABLE');
});
