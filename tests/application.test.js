import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplication } from '../gas/application.js';
import { decodeRows, initialDatabase, sheetUpdates, tabs } from '../gas/database.js';

function harness() {
  let state = initialDatabase();
  let requests = 0;
  let loseResponse = false;
  let duringRead;
  const store = {
    read(names) {
      const data = structuredClone(Object.fromEntries(names.map(tab => [tab, state[tab]])));
      duringRead?.(names);
      return data;
    },
    commit(before, after) {
      requests++;
      state = structuredClone(after);
      if (loseResponse) throw Error('response lost');
    },
  };
  const run = createApplication({ store, auth: { valid: token => token === 'stub' } });
  const call = (action, payload = {}, token = 'stub') => run({ version: 1, action, payload, token });
  const change = (action, payload, id = 'operation-' + requests, revision = state.Settings[0].version) =>
    call(action, { ...payload, operationId: id, revision });
  const record = (tab, id, fields, expectedVersion = 0) =>
    change('records.save', { tab, id, fields, expectedVersion });
  const use = result => {
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.data;
  };
  use(record('Courses', 'course', { title: 'Physics', term: '1', academicYear: '2569', semesterMax: 10, active: true }));
  use(record('Classrooms', 'room', { courseId: 'course', name: 'Synthetic room', active: true }));
  use(record('Students', '0007', { classroomId: 'room', number: 1, fullName: 'Synthetic Person', active: true }));
  use(record('Chapters', 'one', { courseId: 'course', title: 'Chapter', sortOrder: 1, active: true }));
  use(record('Assessments', 'a', { courseId: 'course', chapterId: 'one', title: 'Assessment', category: 'work',
    rawMax: 5, weightedMax: 10, sortOrder: 1, active: true }));
  return { call, change, record, use, state: () => state, count: () => requests,
    loseResponse: value => { loseResponse = value; },
    duringRead: value => { duringRead = value; },
  };
}

const entry = { studentId: '0007', assessmentId: 'a', status: 'graded', rawScore: 0, privateNote: 'private', expectedVersion: 0 };

test('ten tab schema stores identifiers and score types without Sheets coercion', () => {
  assert.equal(tabs.length, 10);
  const row = { id: '0007', values: [0, null] };
  const writes = sheetUpdates(1, [], [row]);
  assert.deepEqual(writes[0].updateCells.rows[0].values[0].userEnteredValue, { stringValue: '0007' });
  assert.deepEqual(decodeRows([['id', 'record'], ['0007', JSON.stringify(row)]], 'Scores'), [row]);
  assert.throws(() => decodeRows([['id', 'wrong']], 'Scores'));
});

test('unauthorized requests fail and the transport-only deployment has no application access', () => {
  const h = harness();
  assert.equal(h.call('admin.data', {}, null).error.code, 'UNAUTHORIZED');
  assert.equal(h.call('portal.set', {}, null).error.code, 'UNAUTHORIZED');
  assert.equal(h.call('anything').error.code, 'UNKNOWN_ACTION');
  const transport = createApplication({ transportOnly: true });
  assert.equal(transport({ version: 1, action: 'app.info', payload: {} }).data.transportOnly, true);
  assert.equal(transport({ version: 1, action: 'admin.login', payload: {} }).error.code, 'TRANSPORT_ONLY');
});

test('versioned atomic score and audit write reconciles a lost acknowledgement', () => {
  const h = harness();
  const revision = h.state().Settings[0].version;
  const payload = { entries: [entry], pendingOnly: false, confirmed: true };
  assert.equal(h.change('scores.save', { ...payload, entries: [entry, { ...entry, studentId: '1234' }] }).error.code,
    'INVALID_PAYLOAD');
  assert.equal(h.state().Scores.length, 0);
  h.loseResponse(true);
  assert.equal(h.change('scores.save', payload, 'score-operation', revision).error.code, 'UNAVAILABLE');
  h.loseResponse(false);
  const count = h.count();
  assert.equal(h.use(h.change('scores.save', payload, 'score-operation', revision)).reconciled, true);
  assert.equal(h.count(), count);
  assert.equal(h.state().Scores[0].rawScore, 0);
  assert.equal(h.state().AuditLogs.at(-1).id, 'score-operation');
  assert.equal(h.change('scores.save', { ...payload, confirmed: false }, 'score-operation', revision).error.code,
    'DUPLICATE_OPERATION');
  assert.equal(h.change('scores.save', payload).error.code, 'VERSION_CONFLICT');
  assert.equal(h.use(h.change('scores.save', { ...payload, pendingOnly: true })).skipped, 1);
});

test('Portal denies stale and archived lookups and filters private fields', () => {
  const h = harness();
  const lookup = () => h.call('student.lookup', { studentId: '0007' }, null);
  assert.equal(lookup().error.code, 'PORTAL_CLOSED');
  h.use(h.change('scores.save', { entries: [entry], pendingOnly: true, confirmed: false }));
  h.use(h.change('portal.set', { enabled: true }));
  const result = h.use(lookup());
  assert.equal(result.student.id, '0007');
  assert.equal(result.result.items[0].rawScore, 0);
  assert.equal(result.result.earned, 0);
  assert.doesNotMatch(JSON.stringify(result), /privateNote|fullName|"grade"|Synthetic Person/i);
  h.state().Scores[0].rawScore = { privateNote: 'poisoned storage' };
  assert.equal(lookup().error.code, 'UNAVAILABLE');
  h.state().Scores[0].rawScore = 0;
  h.duringRead(names => {
    if (names.includes('Students')) {
      h.duringRead(undefined);
      h.use(h.change('portal.set', { enabled: false }));
      h.use(h.change('portal.set', { enabled: true }));
    }
  });
  assert.equal(lookup().error.code, 'PORTAL_CLOSED');
  const student = { classroomId: 'room', number: 1, fullName: 'Synthetic Person' };
  h.use(h.record('Students', '0007', { ...student, active: false }, 1));
  assert.equal(lookup().error.code, 'NOT_FOUND');
  assert.equal(h.record('Students', '0007', { ...student, active: true }, 2).error.code, 'PORTAL_MUST_BE_OFF');
  h.state().Settings[0].restoring = true;
  assert.equal(lookup().error.code, 'PORTAL_CLOSED');
});

test('grade confirmation, export, backup validation and restore keep the Portal closed', () => {
  const h = harness();
  h.use(h.change('scores.save', { entries: [{ ...entry, rawScore: 5 }], pendingOnly: true, confirmed: false }));
  h.use(h.record('GradingPolicy', 'course', { rounding: 'none', missingPolicy: 'block_final_grade',
    exemptPolicy: 'exclude_max', bands: [{ grade: '4', minScore: 9 }, { grade: '0', minScore: 0 }],
    confirmed: true }));
  h.use(h.change('grades.confirm', { studentId: '0007', confirmed: true }));
  assert.deepEqual(h.use(h.call('exports.data', { courseId: 'course', classroomId: '', fields: ['id', 'grade'] })).rows,
    [['0007', '4']]);
  h.use(h.change('portal.set', { enabled: true }));
  const file = h.use(h.call('backup.download'));
  const damaged = structuredClone(file);
  damaged.data.Scores[0].rawScore = null;
  assert.equal(h.call('backup.preview', { file: damaged }).error.code, 'INVALID_BACKUP');
  h.use(h.call('backup.preview', { file }));
  h.use(h.change('backup.restore', { file, confirmed: true }));
  assert.equal(h.state().Settings[0].portalEnabled, false);
  assert.equal(h.state().Students[0].confirmation, null);
});

test('150 synthetic scores and clashing local request bursts keep one revision winner', async () => {
  const h = harness();
  const rows = Array.from({ length: 149 }, (_, index) => ({ id: String(index + 8).padStart(4, '0'),
    fields: { classroomId: 'room', number: index + 2, fullName: 'Synthetic ' + index, active: true } }));
  assert.equal(h.use(h.change('roster.import', { rows })).affected, 149);
  const entries = h.state().Students.map(student => ({ ...entry, studentId: student.id }));
  assert.equal(h.use(h.change('scores.save', { entries, pendingOnly: true, confirmed: false })).affected, 150);
  assert.equal(h.state().Scores.length, 150);
  for (const count of [10, 20, 30]) {
    const revision = h.state().Settings[0].version;
    const results = await Promise.all(Array.from({ length: count }, (_, index) => Promise.resolve().then(() =>
      h.change('portal.set', { enabled: index % 2 === 0 }, 'local-burst-' + count + '-' + index, revision))));
    assert.equal(results.filter(result => result.ok).length, 1);
    assert.equal(results.filter(result => result.error?.code === 'VERSION_CONFLICT').length, count - 1);
    assert.equal(h.state().Settings[0].version, revision + 1);
  }
});

test('assessment scale changes require review and cannot invalidate recorded raw scores', () => {
  const h = harness();
  h.use(h.change('scores.save', { entries: [{ ...entry, rawScore: 5 }], pendingOnly: true, confirmed: false }));
  const { id, version, ...fields } = h.state().Assessments[0];
  const attempt = { id, fields: { ...fields, rawMax: 4 }, expectedVersion: version, confirmed: true };
  assert.equal(h.change('assessments.scale', attempt).error.code, 'INCOMPATIBLE_SCALE');
  assert.equal(h.change('assessments.scale', { ...attempt, confirmed: false }).error.code, 'CONFIRMATION_REQUIRED');
  assert.equal(h.use(h.change('assessments.scale', { ...attempt, fields: { ...fields, rawMax: 10 } })).affected, 1);
  assert.equal(h.state().Scores[0].rawScore, 5);
  assert.deepEqual(h.use(h.call('exports.data', { courseId: 'course', classroomId: '', fields: ['id', 'raw:a', 'weighted:a', 'chapter:one'] })).rows,
    [['0007', 5, 5, 5]]);
});
