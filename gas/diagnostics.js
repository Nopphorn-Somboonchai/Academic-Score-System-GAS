import { createApplication } from './application.js';
import { createAuth, initialAuth, passwordVerifier } from './auth.js';
import { tabs } from './database.js';
import { hasOwn } from './domain.js';

function check(value, label) {
  if (!value) throw new Error('Synthetic check failed: ' + label);
}

export function diagnose(store, key, salt) {
  const original = store.read(tabs);
  check(tabs.filter(tab => tab !== 'Settings').every(tab => !original[tab].length) &&
    original.Settings.length === 1 && original.Settings[0].version === 0 &&
    !original.Settings[0].portalEnabled && !original.Settings[0].restoring, 'use a fresh synthetic database');
  check(/^[a-f0-9]{64}$/.test(key) && /^[a-f0-9]{32}$/.test(salt), 'private test key and salt are required');
  const benchmarkInput = 'GAS PBKDF2 benchmark input';
  let start = Date.now();
  const verifier = passwordVerifier(benchmarkInput, salt);
  const deriveMs = Date.now() - start;
  let clock = Date.now();
  let state = initialAuth();
  const diagnosticsKey = passwordVerifier('GAS diagnostic session namespace', key);
  const auth = createAuth({ verifier, key: diagnosticsKey, salt, now: () => clock, read: () => state, write: value => { state = value; } });
  let didCommit = false;
  let dropResponse = false;
  const app = createApplication({
    auth,
    store: {
      read: store.read,
      recent: store.recent,
      commit(before, after, appended) {
        didCommit = true;
        store.commit(before, after, appended);
        if (dropResponse) throw new Error('Synthetic lost response');
      },
    },
  });
  let token;
  let revision = 0;
  let operation = 0;
  const request = (action, payload = {}, authorization = token) =>
    app({ version: 1, action, payload, token: authorization });
  const success = (action, payload) => {
    const result = request(action, payload);
    check(result.ok, action + ' ' + result.error?.code);
    return result.data;
  };
  const change = (action, payload) => {
    const data = success(action, { ...payload, revision, operationId: 'gas-diagnostic-' + ++operation });
    revision = data.revision;
    return data;
  };
  const record = (tab, id, fields) => change('records.save', { tab, id, fields, expectedVersion: 0 });
  try {
    check(request('scores.save').error?.code === 'UNAUTHORIZED', 'authorization');
    check(request('student.lookup', { studentId: '0007' }).error?.code === 'PORTAL_CLOSED', 'Portal default');
    start = Date.now();
    const first = success('admin.login', { password: benchmarkInput });
    const verifyMs = Date.now() - start;
    check(/^[a-f0-9]{64}$/.test(first.token), 'token format');
    clock = first.expiresAt;
    check(request('admin.session', {}, first.token).error?.code === 'UNAUTHORIZED', 'expiration');
    token = success('admin.login', { password: benchmarkInput }).token;
    check(token !== first.token, 'unique session token');
    success('admin.logout', {});
    check(request('admin.session').error?.code === 'UNAUTHORIZED', 'logout');
    token = success('admin.login', { password: benchmarkInput }).token;
    record('Courses', 'course', { subjectCode: 'SYN101', title: 'Synthetic course', term: '1', academicYear: '2569',
      semesterMax: 10, active: true });
    record('Classrooms', 'room', { name: 'Synthetic room', active: true });
    change('roster.import', { courseId: 'course', rows: [{ id: '0007', classroomId: 'room', number: 1,
      fullName: 'Synthetic student' }] });
    record('Assessments', 'assessment', { courseId: 'course', chapterId: null, title: 'Synthetic assessment',
      category: 'midterm', rawMax: 10, weightedMax: 10, sortOrder: 1, active: true });
    const write = { revision, operationId: 'gas-diagnostic-score', pendingOnly: false, confirmed: true,
      entries: [{ studentId: '0007', assessmentId: 'assessment', status: 'graded', rawScore: 0,
        privateNote: 'Synthetic internal note', expectedVersion: 0 }] };
    dropResponse = true;
    check(request('scores.save', write).error?.code === 'UNAVAILABLE', 'simulated lost acknowledgement');
    dropResponse = false;
    const receipt = success('scores.save', write);
    check(receipt.reconciled, 'retry');
    revision = receipt.revision;
    const stored = store.read(['Settings', 'Scores', 'AuditLogs']);
    check(stored.Scores[0].rawScore === 0 && stored.Scores[0].version === 1 &&
      stored.Settings[0].version === revision &&
      stored.AuditLogs.filter(row => row.id === write.operationId).length === 1, 'score, revision and receipt');
    check(request('scores.save', { ...write, revision, operationId: 'gas-diagnostic-conflict' })
      .error?.code === 'VERSION_CONFLICT', 'conflicting score version');
    change('portal.set', { enabled: true });
    const lookup = success('student.lookup', { studentId: '0007' });
    check(lookup.student.id === '0007' && lookup.courses.length === 1 && lookup.courses[0].result.earned === 0 &&
      !JSON.stringify(lookup).includes('Synthetic internal note') && !hasOwn(lookup.student, 'fullName'), 'public allowlist');
    change('scores.save', { pendingOnly: false, confirmed: true,
      entries: [{ ...write.entries[0], rawScore: null, status: 'pending', expectedVersion: 1 }] });
    check(success('student.lookup', { studentId: '0007' }).courses[0].result.earned === null, 'blank versus zero');
    change('portal.set', { enabled: false });
    check(request('student.lookup', { studentId: '0007' }).error?.code === 'PORTAL_CLOSED', 'final Portal state');
    return { schemaTabs: tabs.length, verifyMs, deriveMs, syntheticChecksPassed: true };
  } finally {
    if (didCommit) store.commit(store.read(tabs), original);
  }
}
