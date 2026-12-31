// GAS-05.04 Student Portal & Security: the Portal lookup, privacy filtering, server-side authorization,
// sessions, login protection, fail-closed states, restore and reactivation, run against the production
// modules (gas/application.js, gas/auth.js, gas/server.js) and the production Sheets adapter on the
// Sheets fake. Synthetic data only; the password and keys are random per run.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { call as clientCall } from '../src/api/client.js';
import { buildStudentDashboardViewModel } from '../src/pages/student-dashboard.js';
import { createApplication } from '../gas/application.js';
import { createAuth, initialAuth, passwordVerifier } from '../gas/auth.js';
import { initialDatabase, tabs } from '../gas/database.js';
import { handle } from '../gas/server.js';
import { createFakeSheetsService, createSyntheticSheetStore } from './fake-sheets-service.js';

const PRIVATE_NOTE = 'บันทึกส่วนตัวของครู-สมมติ';
const course = (id, subjectCode, title, active = true) =>
  ({ id, subjectCode, title, term: '1', academicYear: '2569', semesterMax: 40, active, version: 1 });
const assessment = (id, courseId, chapterId, category, rawMax, weightedMax, sortOrder, active = true) =>
  ({ id, courseId, chapterId, title: 'รายการ ' + id, category, rawMax, weightedMax, sortOrder, active, version: 1 });
const enrolled = (courseId, active = true) => ({ courseId, active, confirmation: null });
const student = (id, classroomId, number, enrollments, active = true) =>
  ({ id, classroomId, number, fullName: 'นักเรียนสมมติ ' + id, active, version: 1, enrollments });
const score = (studentId, assessmentId, status, rawScore, privateNote = '') =>
  ({ id: studentId + ':' + assessmentId, studentId, assessmentId, status, rawScore, privateNote, version: 1 });

// Students: 00123 studies phy and chem, has an enrollment in a closed course (bio) and an inactive
// enrollment (math); 123 differs from 00123 only by leading zeros; the rest cover each denial.
function portalDatabase() {
  const db = initialDatabase();
  db.Settings[0] = { ...db.Settings[0], schoolName: 'โรงเรียนสาธิตสมมติ' };
  db.Classrooms = [
    { id: 'room1', name: 'ม.4/1', active: true, version: 1 },
    { id: 'room2', name: 'ม.4/2', active: true, version: 1 },
    { id: 'room-closed', name: 'ม.4/9', active: false, version: 1 },
  ];
  db.Courses = [course('phy', 'ว30001', 'ฟิสิกส์สมมติ'), course('chem', 'ว30002', 'เคมีสมมติ'),
    course('bio', 'ว30003', 'ชีววิทยาสมมติ', false), course('math', 'ค30001', 'คณิตศาสตร์สมมติ')];
  db.Chapters = [
    { id: 'phy-ch1', courseId: 'phy', title: 'บทที่หนึ่ง', sortOrder: 1, active: true, version: 1 },
    { id: 'phy-ch2', courseId: 'phy', title: 'บทที่สอง', sortOrder: 2, active: true, version: 1 },
    { id: 'chem-ch1', courseId: 'chem', title: 'บทเคมี', sortOrder: 1, active: true, version: 1 },
  ];
  db.Assessments = [
    assessment('phy-a1', 'phy', 'phy-ch1', 'work', 10, 5, 1),
    assessment('phy-a2', 'phy', 'phy-ch1', 'quiz', 20, 10, 2),
    assessment('phy-a3', 'phy', 'phy-ch2', 'work', 10, 5, 3),
    assessment('phy-mid', 'phy', null, 'midterm', 40, 20, 4),
    assessment('phy-old', 'phy', 'phy-ch2', 'work', 10, 5, 5, false),
    assessment('chem-a1', 'chem', 'chem-ch1', 'work', 10, 10, 1),
    assessment('chem-a2', 'chem', 'chem-ch1', 'work', 10, 10, 2),
    assessment('bio-a1', 'bio', null, 'final', 10, 10, 1),
    assessment('math-a1', 'math', null, 'final', 10, 10, 1),
  ];
  db.Students = [
    student('00123', 'room1', 1, [enrolled('phy'), enrolled('chem'), enrolled('bio'), enrolled('math', false)]),
    student('123', 'room1', 2, [enrolled('phy')]),
    student('00456', 'room2', 1, [enrolled('phy')]),
    student('00789', 'room-closed', 1, [enrolled('phy')]),
    student('00999', 'room1', 3, [enrolled('phy')], false),
    student('00555', 'room1', 4, [enrolled('math', false)]),
  ];
  db.Scores = [
    score('00123', 'phy-a1', 'graded', 0, PRIVATE_NOTE),
    score('00123', 'phy-a2', 'graded', 15),
    score('00123', 'phy-a3', 'missing', null),
    score('00123', 'phy-mid', 'absent', null),
    score('00123', 'phy-old', 'graded', 5),
    score('00123', 'chem-a1', 'exempt', null),
    score('00123', 'bio-a1', 'graded', 9),
    score('00123', 'math-a1', 'graded', 8),
    score('123', 'phy-a1', 'graded', 10, 'note-of-123'),
    score('00456', 'phy-a1', 'graded', 7, 'note-of-00456'),
  ];
  return db;
}

// A spy around the production Sheets adapter: counts what each request reads and writes.
function portalHarness(database = portalDatabase(), auth = { valid: token => token === 'teacher-stub' }) {
  const store = createSyntheticSheetStore(database);
  const traffic = { reads: 0, recent: 0, commits: 0 };
  const spy = {
    read: names => { traffic.reads++; return store.read(names); },
    recent: (tab, count) => { traffic.recent++; return store.recent(tab, count); },
    commit: (...args) => { traffic.commits++; return store.commit(...args); },
  };
  let clock = 1_000;
  const dispatch = createApplication({ store: spy, auth, now: () => clock++ });
  const lookup = (studentId, extra = {}) => dispatch({ version: 1, action: 'student.lookup', payload: { studentId, ...extra } });
  let operation = 0;
  const change = (action, payload, token = 'teacher-stub') => dispatch({ version: 1, action, token, payload: {
    ...payload, operationId: 'synthetic-op-' + String(++operation).padStart(4, '0'),
    revision: store.read(['Settings']).Settings[0].version } });
  const ok = result => {
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.data;
  };
  const setPortal = enabled => ok(change('portal.set', { enabled }));
  const reset = () => Object.assign(traffic, { reads: 0, recent: 0, commits: 0 });
  return { store, dispatch, lookup, change, ok, setPortal, traffic, reset, sheets: store.service };
}

const denial = code => ({ version: 1, ok: false, error: { code } });

test('Portal is OFF by default and every lookup is refused alike, so a closed Portal reveals no IDs', () => {
  const h = portalHarness();
  assert.equal(h.store.read(['Settings']).Settings[0].portalEnabled, false);
  for (const id of ['00123', '123', '00999', '99999', '00789']) assert.deepEqual(h.lookup(id), denial('PORTAL_CLOSED'));
});

test('an open Portal returns the searched student, only active enrolled courses, and values matching Sheets', () => {
  const h = portalHarness();
  h.setPortal(true);
  const data = h.ok(h.lookup('00123'));
  assert.deepEqual(Object.keys(data), ['schoolName', 'student', 'courses']);
  assert.equal(data.schoolName, 'โรงเรียนสาธิตสมมติ');
  assert.deepEqual(data.student, { id: '00123', number: 1, classroom: 'ม.4/1' });
  // bio is a closed course and math an inactive enrollment: neither is returned.
  assert.deepEqual(data.courses.map(item => item.subjectCode), ['ว30001', 'ว30002']);
  for (const item of data.courses) {
    assert.deepEqual(Object.keys(item), ['subjectCode', 'title', 'term', 'academicYear', 'semesterMax', 'chapters', 'result']);
    assert.deepEqual(Object.keys(item.result), ['earned', 'assessedMax', 'items']);
    for (const row of item.result.items) {
      assert.deepEqual(Object.keys(row).sort(),
        ['category', 'chapterId', 'rawMax', 'rawScore', 'status', 'title', 'weightedMax', 'weightedScore']);
    }
  }
  const [phy, chem] = data.courses;
  // A zero score stays a graded zero; missing and absent stay empty; the inactive assessment is left out.
  assert.deepEqual(phy.result.items.map(row => [row.title, row.status, row.rawScore, row.weightedScore]), [
    ['รายการ phy-a1', 'graded', 0, 0],
    ['รายการ phy-a2', 'graded', 15, 7.5],
    ['รายการ phy-a3', 'missing', null, null],
    ['รายการ phy-mid', 'absent', null, null],
  ]);
  assert.equal(phy.result.earned, 7.5);
  assert.equal(phy.result.assessedMax, 15);
  assert.deepEqual(phy.chapters, [{ id: 'phy-ch1', title: 'บทที่หนึ่ง' }, { id: 'phy-ch2', title: 'บทที่สอง' }]);
  // Exempt and never-recorded assessments: no earned score yet, nothing assessed.
  assert.deepEqual(chem.result.items.map(row => [row.status, row.rawScore]), [['exempt', null], ['pending', null]]);
  assert.equal(chem.result.earned, null);
  assert.equal(chem.result.assessedMax, 0);

  // Every returned score equals its row in Sheets, and the weighted score follows rawMax and weightedMax.
  const sheet = h.store.read(['Assessments', 'Scores']);
  for (const [index, item] of data.courses.entries()) {
    const courseId = ['phy', 'chem'][index];
    for (const row of item.result.items) {
      const source = sheet.Assessments.find(entry => entry.courseId === courseId && entry.title === row.title);
      const stored = sheet.Scores.find(entry => entry.id === '00123:' + source.id);
      assert.equal(row.status, stored?.status ?? 'pending');
      assert.equal(row.rawScore, stored?.rawScore ?? null);
      assert.equal(row.rawMax, source.rawMax);
      assert.equal(row.weightedMax, source.weightedMax);
      assert.equal(row.weightedScore, row.status === 'graded' ? row.rawScore / source.rawMax * source.weightedMax : null);
    }
  }
});

test('GAS-BUG-003: an archived chapter whose assessments stay active keeps its title in the Portal', () => {
  const database = portalDatabase();
  database.Settings[0].portalEnabled = true;
  database.Chapters.find(row => row.id === 'phy-ch2').active = false;
  database.Chapters.push({ id: 'phy-ch9', courseId: 'phy', title: 'บทที่เก็บไว้', sortOrder: 9, active: false, version: 1 });
  const h = portalHarness(database);
  const [phy] = h.ok(h.lookup('00123')).courses;
  // phy-ch2 still holds the active phy-a3; phy-ch9 holds nothing that is shown, so it stays private.
  assert.deepEqual(phy.chapters, [{ id: 'phy-ch1', title: 'บทที่หนึ่ง' }, { id: 'phy-ch2', title: 'บทที่สอง' }]);
  const view = buildStudentDashboardViewModel({ lookup: h.ok(h.lookup('00123')) });
  assert.deepEqual(view.chapters.map(chapter => chapter.title), ['บทที่หนึ่ง', 'บทที่สอง', 'สอบกลางภาค / ปลายภาค']);
});

test('the lookup response holds no names, notes, other students, private configuration or internal fields', () => {
  const h = portalHarness();
  h.setPortal(true);
  const text = JSON.stringify(h.ok(h.lookup('00123')));
  for (const secret of ['นักเรียนสมมติ', 'fullName', PRIVATE_NOTE, 'privateNote', 'note-of-', 'enrollments',
    'confirmation', '"version"', '"grade"', 'teacher-stub', 'synthetic-spreadsheet', 'operationId', 'token',
    '00456', '"123"', 'ชีววิทยาสมมติ', 'คณิตศาสตร์สมมติ', 'phy-old', 'room1', 'revision', 'portalEnabled']) {
    assert.ok(!text.includes(secret), 'lookup response exposes ' + secret);
  }
});

test('leading zeros are part of the ID: 00123, 123 and 0123 are different lookups', () => {
  const h = portalHarness();
  h.setPortal(true);
  const zeros = h.ok(h.lookup('00123'));
  const plain = h.ok(h.lookup('123'));
  assert.equal(zeros.student.id, '00123');
  assert.equal(plain.student.id, '123');
  assert.equal(plain.student.number, 2);
  assert.deepEqual(plain.courses.map(item => item.subjectCode), ['ว30001']);
  assert.equal(plain.courses[0].result.items[0].rawScore, 10);
  assert.equal(zeros.courses[0].result.items[0].rawScore, 0);
  assert.deepEqual(h.lookup('0123'), denial('NOT_FOUND'));
  assert.deepEqual(h.lookup('000123'), denial('NOT_FOUND'));
});

test('unknown, inactive, closed-classroom and unenrolled students get the same neutral NOT_FOUND', () => {
  const h = portalHarness();
  h.setPortal(true);
  for (const id of ['99999', '00999', '00789', '00555', '0']) assert.deepEqual(h.lookup(id), denial('NOT_FOUND'));
});

test('lookup input and envelope tampering are rejected before any Sheet is read', () => {
  const h = portalHarness();
  h.setPortal(true);
  h.reset();
  for (const value of [123, null, '', ' 00123', '00123 ', '00123\n', '0012a', '١٢٣', '1'.repeat(21), '../00123',
    '*', '00123,00456', ['00123'], { id: '00123' }]) {
    assert.deepEqual(h.lookup(value), denial('INVALID_PAYLOAD'), JSON.stringify(value));
  }
  assert.deepEqual(h.lookup('00123', { courseId: 'math' }), denial('INVALID_PAYLOAD'));
  assert.deepEqual(h.dispatch({ version: 1, action: 'student.lookup', payload: {} }), denial('INVALID_PAYLOAD'));
  assert.deepEqual(h.dispatch({ version: 1, action: 'student.lookup', payload: ['00123'] }), denial('INVALID_REQUEST'));
  assert.deepEqual(h.dispatch({ version: 1, action: 'student.lookup', payload: { studentId: '00123' }, studentId: '00456' }),
    denial('INVALID_REQUEST'));
  assert.deepEqual(h.dispatch({ version: 2, action: 'student.lookup', payload: { studentId: '00123' } }), denial('INVALID_REQUEST'));
  assert.deepEqual(h.dispatch(null), denial('INVALID_REQUEST'));
  assert.equal(h.traffic.reads + h.traffic.recent + h.traffic.commits, 0);
  // A teacher token on the public lookup changes nothing in the answer.
  assert.deepEqual(h.dispatch({ version: 1, action: 'student.lookup', payload: { studentId: '00123' }, token: 'teacher-stub' }),
    h.lookup('00123'));
});

test('every protected action is refused without a valid session before it reads or writes a Sheet', () => {
  const h = portalHarness();
  const protectedRequests = {
    'admin.session': {}, 'admin.logout': {}, 'admin.data': {}, 'backup.download': {}, 'audit.list': {},
    'backup.preview': { file: {} },
    'reports.get': { courseId: 'phy', classroomId: '' },
    'exports.data': { courseId: 'phy', classroomId: '', fields: ['id', 'fullName'] },
    'settings.save': { schoolName: 'x' }, 'portal.set': { enabled: true },
    'records.save': { tab: 'Students', id: '00999', fields: {}, expectedVersion: 1 },
    'records.delete': { tab: 'ExportPresets', id: 'p', expectedVersion: 1 },
    'roster.import': { courseId: 'phy', rows: [] },
    'enrollments.set': { courseId: 'math', studentIds: ['00123'], mode: 'enroll' },
    'scores.save': { entries: [], pendingOnly: false, confirmed: true },
    'grades.confirm': { courseId: 'phy', studentIds: ['00123'], confirmed: true },
    'assessments.scale': { id: 'phy-a1', fields: {}, expectedVersion: 1, confirmed: true },
    'course.clone': { sourceCourseId: 'phy', courseId: 'copy', fields: {} },
    'backup.restore': { file: {}, confirmed: true },
    'no.such.action': {},
  };
  h.reset();
  for (const [action, payload] of Object.entries(protectedRequests)) {
    for (const token of [undefined, null, '', 'teacher-stub '.trim() + 'x', 'a'.repeat(64), ['teacher-stub'], { token: 'teacher-stub' }]) {
      const body = { version: 1, action, payload: { ...payload, operationId: 'synthetic-op-9999', revision: 0 } };
      if (token !== undefined) body.token = token;
      assert.deepEqual(h.dispatch(body), denial('UNAUTHORIZED'), action + ' ' + JSON.stringify(token));
    }
  }
  assert.deepEqual(h.traffic, { reads: 0, recent: 0, commits: 0 });
  assert.equal(h.store.read(['Settings']).Settings[0].portalEnabled, false);
});

test('sessions: 10-hour expiry, logout revocation, one session at a time and malformed tokens', () => {
  const password = randomBytes(12).toString('hex');
  const salt = randomBytes(16).toString('hex');
  let time = 5_000_000;
  let state = initialAuth();
  const auth = createAuth({ verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
    read: () => state, write: next => { state = next; }, now: () => time });
  const dispatch = createApplication({ store: createSyntheticSheetStore(portalDatabase()), auth, now: () => time });
  const run = (action, payload = {}, token) => dispatch({ version: 1, action, payload, token });
  const login = () => run('admin.login', { password }).data;

  const first = login();
  assert.equal(first.expiresAt, time + 10 * 60 * 60_000);
  assert.ok(!JSON.stringify(state).includes(first.token), 'the server stores only a digest of the token');
  time += 10 * 60 * 60_000 - 1;
  assert.equal(run('admin.session', {}, first.token).ok, true);
  time += 1;
  assert.deepEqual(run('admin.data', {}, first.token), denial('UNAUTHORIZED'));

  const second = login();
  const third = login();
  assert.deepEqual(run('admin.session', {}, second.token), denial('UNAUTHORIZED'), 'a new login revokes the previous token');
  assert.equal(run('admin.session', {}, third.token).ok, true);
  assert.deepEqual(run('admin.session', {}, third.token.toUpperCase()), denial('UNAUTHORIZED'));
  assert.deepEqual(run('admin.session', {}, third.token.slice(1) + '0'), denial('UNAUTHORIZED'));
  assert.equal(run('admin.logout', {}, third.token).ok, true);
  assert.equal(state.session, null);
  assert.deepEqual(run('admin.session', {}, third.token), denial('UNAUTHORIZED'));
  assert.deepEqual(run('admin.logout', {}, third.token), denial('UNAUTHORIZED'));

  for (const payload of [{}, { password: '' }, { password: 7 }, { password: 'x'.repeat(129) }, { password, extra: 1 }]) {
    assert.deepEqual(run('admin.login', payload), denial('INVALID_PAYLOAD'));
  }
});

test('login protection: three wrong passwords block even the right one for 30 seconds, then unlock', () => {
  const password = randomBytes(12).toString('hex');
  const salt = randomBytes(16).toString('hex');
  let time = 9_000_000;
  let state = initialAuth();
  const auth = createAuth({ verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
    read: () => state, write: next => { state = next; }, now: () => time });
  const dispatch = createApplication({ store: createSyntheticSheetStore(initialDatabase()), auth, now: () => time });
  const attempt = value => dispatch({ version: 1, action: 'admin.login', payload: { password: value } });
  const wrong = () => attempt('wrong-' + randomBytes(6).toString('hex'));

  assert.deepEqual(wrong(), denial('INVALID_CREDENTIALS'));
  assert.deepEqual(wrong(), denial('INVALID_CREDENTIALS'));
  assert.equal(attempt(password).ok, true, 'a success before the third failure resets the count');
  assert.equal(state.failures, 0);
  for (let index = 0; index < 3; index++) assert.deepEqual(wrong(), denial('INVALID_CREDENTIALS'));
  assert.deepEqual(attempt(password), denial('COOLDOWN'));
  time += 29_999;
  assert.deepEqual(attempt(password), denial('COOLDOWN'));
  time += 1;
  assert.equal(attempt(password).ok, true);
});

test('restore keeps the Portal OFF even from a backup taken while it was ON, and a restore in progress blocks all', () => {
  const h = portalHarness();
  h.setPortal(true);
  const file = h.ok(h.dispatch({ version: 1, action: 'backup.download', payload: {}, token: 'teacher-stub' }));
  assert.equal(file.data.Settings[0].portalEnabled, true);
  h.ok(h.change('backup.restore', { file, confirmed: true }));
  assert.equal(h.store.read(['Settings']).Settings[0].portalEnabled, false);
  assert.deepEqual(h.lookup('00123'), denial('PORTAL_CLOSED'));

  // A restore that is marked in progress (restoring) closes the Portal and blocks every change, Portal included.
  const sheet = h.store.read(tabs);
  h.store.commit(sheet, { ...sheet, Settings: [{ ...sheet.Settings[0], portalEnabled: true, restoring: true }] });
  assert.deepEqual(h.lookup('00123'), denial('PORTAL_CLOSED'));
  assert.deepEqual(h.change('portal.set', { enabled: true }), denial('INVALID_STATE'));
  assert.deepEqual(h.change('settings.save', { schoolName: 'x' }), denial('INVALID_STATE'));
  assert.deepEqual(h.change('backup.restore', { file, confirmed: true }), denial('INVALID_STATE'));
});

test('OD03: reactivating a student or an enrollment needs the Portal OFF, then shows after review', () => {
  const h = portalHarness();
  h.setPortal(true);
  const inactive = h.store.read(['Students']).Students.find(row => row.id === '00999');
  const fields = { classroomId: 'room1', number: 3, fullName: inactive.fullName, active: true };
  assert.deepEqual(h.change('records.save', { tab: 'Students', id: '00999', fields, expectedVersion: 1 }),
    denial('PORTAL_MUST_BE_OFF'));
  assert.deepEqual(h.change('enrollments.set', { courseId: 'math', studentIds: ['00123'], mode: 'enroll' }),
    denial('PORTAL_MUST_BE_OFF'));
  assert.deepEqual(h.change('roster.import', { courseId: 'math', rows: [{ id: '00123', classroomId: 'room1', number: 1,
    fullName: 'นักเรียนสมมติ 00123' }] }), denial('PORTAL_MUST_BE_OFF'));
  assert.deepEqual(h.lookup('00999'), denial('NOT_FOUND'));
  assert.deepEqual(h.ok(h.lookup('00123')).courses.map(item => item.subjectCode), ['ว30001', 'ว30002']);

  h.setPortal(false);
  h.ok(h.change('records.save', { tab: 'Students', id: '00999', fields, expectedVersion: 1 }));
  h.ok(h.change('enrollments.set', { courseId: 'math', studentIds: ['00123'], mode: 'enroll' }));
  h.setPortal(true);
  assert.equal(h.ok(h.lookup('00999')).student.id, '00999');
  assert.deepEqual(h.ok(h.lookup('00123')).courses.map(item => item.subjectCode), ['ค30001', 'ว30001', 'ว30002']);
});

test('damaged settings, damaged student data and an unavailable Sheet fail closed without details', () => {
  const settingsCases = [
    gate => [{ ...gate, portalEnabled: 'true' }],
    gate => [{ ...gate, restoring: 'no' }],
    gate => [{ ...gate, version: -1 }],
    gate => [gate, { ...gate, id: 'system-copy' }],
    () => [],
  ];
  for (const damage of settingsCases) {
    const h = portalHarness();
    h.setPortal(true);
    const sheet = h.store.read(tabs);
    h.store.commit(sheet, { ...sheet, Settings: damage(sheet.Settings[0]) });
    assert.deepEqual(h.lookup('00123'), denial('PORTAL_CLOSED'));
  }

  const poisoned = portalDatabase();
  poisoned.Settings[0].portalEnabled = true;
  poisoned.Scores.find(row => row.id === '00123:phy-a2').rawScore = 999;
  const h = portalHarness(poisoned);
  assert.deepEqual(h.lookup('00123'), denial('UNAVAILABLE'));
  assert.equal(h.ok(h.lookup('00456')).student.id, '00456', 'one damaged record does not close the Portal for others');

  const broken = createApplication({ store: { read() { throw new Error('Sheets quota at synthetic-spreadsheet'); } },
    auth: { valid: () => false } });
  const response = broken({ version: 1, action: 'student.lookup', payload: { studentId: '00123' } });
  assert.deepEqual(response, denial('UNAVAILABLE'));
  assert.ok(!JSON.stringify(response).includes('synthetic-spreadsheet'));
});

// The deployed entry point: Script Properties, the script lock, TEST_MODE and the Sheets service as GAS
// provides them, faked in memory.
function gasEnvironment({ database = portalDatabase(), initialized = true, properties = {} } = {}) {
  const password = randomBytes(12).toString('hex');
  const sheets = initialized ? createSyntheticSheetStore(database).service : createFakeSheetsService();
  const salt = randomBytes(16).toString('hex');
  const props = new Map(Object.entries({
    TEST_MODE: 'isolated', SHEET_ID: 'synthetic-isolated-sheet-0001', PASSWORD_SALT: salt,
    PASSWORD_VERIFIER: passwordVerifier(password, salt), SESSION_KEY: randomBytes(32).toString('hex'),
    ...properties,
  }));
  let locked = false;
  let lockAvailable = true;
  globalThis.PropertiesService = { getScriptProperties: () => ({
    getProperty: name => props.get(name) ?? null,
    setProperty: (name, value) => props.set(name, value),
  }) };
  globalThis.LockService = { getScriptLock: () => ({
    tryLock: () => { if (!lockAvailable) return false; locked = true; return true; },
    waitLock: () => { locked = true; },
    releaseLock: () => { locked = false; },
  }) };
  globalThis.Sheets = sheets;
  props.set('AUTH_STATE', JSON.stringify(initialAuth()));
  const run = (action, payload = {}, token) => handle({ postData: { contents: JSON.stringify({ version: 1, action, payload,
    ...(token === undefined ? {} : { token }) }) } }, { isolatedOnly: true });
  return { props, password, run, isLocked: () => locked, setLock: value => { lockAvailable = value; } };
}
const clearGasEnvironment = () => {
  for (const name of ['PropertiesService', 'LockService', 'Sheets']) delete globalThis[name];
};

test('the deployed entry point enforces TEST_MODE, the lock and a valid AUTH_STATE, and fails closed', () => {
  const env = gasEnvironment();
  const login = env.run('admin.login', { password: env.password });
  assert.equal(login.ok, true, JSON.stringify(login));
  assert.equal(env.isLocked(), false, 'the lock is released after each request');

  env.props.set('TEST_MODE', 'production');
  assert.deepEqual(env.run('student.lookup', { studentId: '00123' }), denial('TRANSPORT_ONLY'));
  assert.deepEqual(env.run('admin.session', {}, login.data.token), denial('TRANSPORT_ONLY'));
  env.props.delete('TEST_MODE');
  assert.deepEqual(env.run('admin.login', { password: env.password }), denial('TRANSPORT_ONLY'));
  // The Pages project (no TEST_MODE, doPost) answers only the connectivity probe.
  const pages = action => handle({ postData: { contents: JSON.stringify({ version: 1, action, payload: {} }) } });
  assert.equal(pages('app.info').data.transportOnly, true);
  assert.deepEqual(pages('student.lookup'), denial('TRANSPORT_ONLY'));
  env.props.set('TEST_MODE', 'isolated');

  env.setLock(false);
  assert.deepEqual(env.run('admin.session', {}, login.data.token), denial('UNAVAILABLE'));
  env.setLock(true);

  const saved = env.props.get('AUTH_STATE');
  for (const damaged of ['not json', 'null', JSON.stringify({ ...initialAuth(), failures: 3 }),
    JSON.stringify({ ...initialAuth(), session: { digest: 'x', expiresAt: Number.MAX_SAFE_INTEGER } })]) {
    env.props.set('AUTH_STATE', damaged);
    assert.deepEqual(env.run('admin.session', {}, login.data.token), denial('UNAVAILABLE'));
    assert.deepEqual(env.run('admin.login', { password: env.password }), denial('UNAVAILABLE'));
  }
  env.props.set('AUTH_STATE', saved);
  env.props.set('PASSWORD_VERIFIER', '');
  assert.deepEqual(env.run('admin.login', { password: env.password }), denial('UNAVAILABLE'));

  assert.deepEqual(handle({ postData: { contents: '{' } }, { isolatedOnly: true }), denial('INVALID_REQUEST'));
  assert.deepEqual(handle({ postData: { contents: 'x'.repeat(2_000_001) } }, { isolatedOnly: true }), denial('INVALID_REQUEST'));
  assert.deepEqual(handle({}, { isolatedOnly: true }), denial('INVALID_REQUEST'));
  clearGasEnvironment();
});

test('the deployed entry point serves the Portal only while it is ON and fails closed without its Sheet', () => {
  const env = gasEnvironment();
  assert.deepEqual(env.run('student.lookup', { studentId: '00123' }), denial('PORTAL_CLOSED'));
  const token = env.run('admin.login', { password: env.password }).data.token;
  assert.equal(env.run('portal.set', { enabled: true, operationId: 'synthetic-op-0001', revision: 0 }, token).ok, true);
  const open = env.run('student.lookup', { studentId: '00123' });
  assert.deepEqual(open.data.courses.map(item => item.subjectCode), ['ว30001', 'ว30002']);
  assert.equal(env.run('portal.set', { enabled: false, operationId: 'synthetic-op-0002', revision: 1 }, token).ok, true);
  assert.deepEqual(env.run('student.lookup', { studentId: '00123' }), denial('PORTAL_CLOSED'));
  assert.equal(env.isLocked(), false);
  clearGasEnvironment();

  for (const env of [gasEnvironment({ properties: { SHEET_ID: '' } }), gasEnvironment({ initialized: false })]) {
    assert.deepEqual(env.run('student.lookup', { studentId: '00123' }), denial('UNAVAILABLE'));
    clearGasEnvironment();
  }
});

test('GitHub Pages builds are transport-only in the client: no lookup leaves the browser', async () => {
  await assert.rejects(clientCall('student.lookup', { studentId: '00123' }), { code: 'TRANSPORT_ONLY' });
  await assert.rejects(clientCall('admin.data'), { code: 'TRANSPORT_ONLY' });
});
