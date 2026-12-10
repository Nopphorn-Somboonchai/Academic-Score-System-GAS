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
