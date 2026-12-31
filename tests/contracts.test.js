import { randomBytes, pbkdf2Sync } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { passwordVerifier } from '../gas/auth.js';
import { createLocalAdapter } from './local-adapter.js';

function setup() {
  const password = randomBytes(20).toString('hex');
  let time = 1000;
  const { dispatch, store } = createLocalAdapter(password, () => time);
  const call = (action, payload = {}, token) => dispatch({ version: 1, action, payload, token });
  const login = () => call('admin.login', { password }).data.token;
  return { dispatch, store, call, login, advance: ms => { time += ms; } };
}

const denied = (response, code) => assert.deepEqual(response, { version: 1, ok: false, error: { code } });

test('version, allowlist, payload, and server authorization', () => {
  const { dispatch, call } = setup();
  assert.deepEqual(call('app.info'), { version: 1, ok: true, data: { synthetic: true } });
  denied(dispatch({ version: 2 }), 'INVALID_REQUEST');
  denied(call('constructor'), 'UNKNOWN_ACTION');
  denied(call('app.info', { extra: true }), 'INVALID_PAYLOAD');
  for (const [action, payload] of [
    ['admin.session', {}], ['admin.logout', {}], ['portal.set', { enabled: true }],
    ['score.read', {}], ['score.write', { score: 1, expectedVersion: 0, operationId: 'operation-1' }],
    ['student.setActive', { active: true }],
  ]) denied(call(action, payload), 'UNAUTHORIZED');
  assert.deepEqual(call('portal.get').data, { enabled: false });
});

test('PBKDF2 output matches Node reference', () => {
  const password = randomBytes(16).toString('hex') + 'ครู';
  const salt = randomBytes(16);
  const escaped = JSON.stringify(password).replace(/[^\x00-\x7f]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  assert.equal(passwordVerifier(password, salt.toString('hex')),
    pbkdf2Sync(escaped, salt, 600_000, 32, 'sha256').toString('hex'));
});

test('cooldown, malformed token, expiry, replacement and logout', () => {
  const { call, login, advance } = setup();
  for (let index = 0; index < 3; index++) {
    denied(call('admin.login', { password: randomBytes(20).toString('hex') }), 'INVALID_CREDENTIALS');
  }
  denied(call('admin.login', { password: randomBytes(20).toString('hex') }), 'COOLDOWN');
  advance(30_000);
  const first = login();
  assert.match(first, /^[a-f0-9]{64}$/);
  assert.equal(call('admin.session', {}, first).ok, true);
  denied(call('admin.session', {}, [first]), 'UNAUTHORIZED');
  const second = login();
  assert.notEqual(first, second);
  denied(call('score.read', {}, first), 'UNAUTHORIZED');
  advance(10 * 60 * 60_000);
  denied(call('score.read', {}, second), 'UNAUTHORIZED');
  const third = login();
  assert.equal(call('admin.logout', {}, third).ok, true);
  denied(call('score.read', {}, third), 'UNAUTHORIZED');
});

test('Portal lifecycle, fail-closed states, active status and nested allowlist', () => {
  const { store, call, login } = setup();
  const token = login();
  const lookup = (studentId = '0007') => call('student.lookup', { studentId });
  denied(lookup(), 'PORTAL_CLOSED');
  denied(lookup(7), 'INVALID_PAYLOAD');
  assert.equal(call('portal.set', { enabled: true }, token).ok, true);
  store.saveScore({ ...store.score(), fullName: 'fixture', grade: 'fixture', notes: 'fixture' });
  assert.deepEqual(lookup().data, { student: { id: '0007', result: { score: 0 } } });
  denied(lookup('0008'), 'NOT_FOUND');
  assert.equal(call('student.setActive', { active: false }, token).ok, true);
  denied(lookup(), 'NOT_FOUND');
  denied(call('student.setActive', { active: true }, token), 'PORTAL_MUST_BE_OFF');
  assert.equal(call('portal.set', { enabled: false }, token).ok, true);
  assert.equal(call('student.setActive', { active: true }, token).ok, true);
  store.saveSettings({ enabled: true, restoring: true, gateVersion: 3 });
  denied(lookup(), 'PORTAL_CLOSED');
  store.saveSettings({ enabled: true, gateVersion: 4 });
  denied(lookup(), 'PORTAL_CLOSED');
  store.settings = () => { throw Error('read failed'); };
  denied(lookup(), 'UNAVAILABLE');
});

test('in-flight closure, reopen and changed score fail the final check', () => {
  const { call, login, store } = setup();
  const token = login();
  const original = store.score;
  const set = enabled => assert.equal(call('portal.set', { enabled }, token).ok, true);
  const lookup = () => call('student.lookup', { studentId: '0007' });
  for (const transition of [
    () => set(false),
    () => { set(false); set(true); },
  ]) {
    set(true);
    store.score = () => {
      const row = original();
      store.score = original;
      transition();
      return row;
    };
    denied(lookup(), 'PORTAL_CLOSED');
  }
  store.score = () => {
    const row = original();
    store.score = original;
    store.saveScore({ ...row, score: null, version: row.version + 1 });
    return row;
  };
  denied(lookup(), 'STALE_READ');
  assert.equal(lookup().data.student.result.score, null);
});

test('atomic mock, validation, conflict and lost response reconciliation', () => {
  const { call, login, store } = setup();
  const token = login();
  const write = (payload = {}) => call('score.write', {
    score: null, expectedVersion: 0, operationId: 'operation-1', ...payload,
  }, token);
  for (const score of [-1, 101, '0', NaN, Infinity]) denied(write({ score }), 'INVALID_PAYLOAD');
  denied(write({ expectedVersion: 1 }), 'VERSION_CONFLICT');
  const commit = store.commitScore;
  store.commitScore = () => { throw Error('before commit'); };
  denied(write(), 'UNAVAILABLE');
  assert.equal(store.score().score, 0);
  assert.equal(store.score().version, 0);
  assert.deepEqual(store.receipts(), []);
  store.commitScore = (...args) => { commit(...args); throw Error('lost response'); };
  denied(write(), 'UNAVAILABLE');
  assert.deepEqual(write().data, { score: null, scoreVersion: 1, reconciled: true });
  denied(write({ score: 0 }), 'DUPLICATE_OPERATION');
  assert.equal(store.receipts().length, 1);
  store.commitScore = commit;
  assert.deepEqual(write({ score: 0, expectedVersion: 1, operationId: 'operation-2' }).data,
    { score: 0, scoreVersion: 2, reconciled: false });
});
