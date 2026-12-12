import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplication, maxScoreEntries } from '../gas/application.js';
import { decodeRows, initialDatabase, recentReceipts, sheetUpdates, tabs } from '../gas/database.js';

const course = (title, subjectCode = 'ว33201') =>
  ({ subjectCode, title, term: '1', academicYear: '2569', semesterMax: 10, active: true });

function harness() {
  let state = initialDatabase();
  let requests = 0;
  let loseResponse = false;
  let duringRead;
  const reads = [];
  const store = {
    read(names) {
      reads.push(names);
      const data = structuredClone(Object.fromEntries(names.map(tab => [tab, state[tab]])));
      duringRead?.(names);
      return data;
    },
    recent(tab, count) {
      reads.push(['recent:' + tab + ':' + count]);
      return structuredClone(state[tab].slice(-count));
    },
    commit(before, after, appended = {}) {
      requests++;
      const next = { ...state, ...structuredClone(after) };
      for (const [tab, rows] of Object.entries(appended)) next[tab] = [...state[tab], ...structuredClone(rows)];
      state = next;
      if (loseResponse) throw Error('response lost');
    },
  };
  let clock = 1000;
  const run = createApplication({ store, auth: { valid: token => token === 'stub' }, now: () => clock++ });
  const call = (action, payload = {}, token = 'stub') => run({ version: 1, action, payload, token });
  const change = (action, payload, id = 'operation-' + requests, revision = state.Settings[0].version) =>
    call(action, { ...payload, operationId: id, revision });
  const record = (tab, id, fields, expectedVersion = 0) =>
    change('records.save', { tab, id, fields, expectedVersion });
  const use = result => {
    assert.equal(result.ok, true, JSON.stringify(result));
    return result.data;
  };
  const student = (id, number, courseId = 'course', classroomId = 'room', fullName = 'Synthetic ' + id) =>
    use(change('roster.import', { courseId, rows: [{ id, classroomId, number, fullName }] }));
  use(record('Courses', 'course', course('Physics')));
  use(record('Classrooms', 'room', { name: 'Synthetic room', active: true }));
  student('0007', 1, 'course', 'room', 'Synthetic Person');
  use(record('Chapters', 'one', { courseId: 'course', title: 'Chapter', sortOrder: 1, active: true }));
  use(record('Assessments', 'a', { courseId: 'course', chapterId: 'one', title: 'Assessment', category: 'work',
    rawMax: 5, weightedMax: 10, sortOrder: 1, active: true }));
  return { call, change, record, use, student, state: () => state, count: () => requests,
    reads: () => reads.splice(0),
    loseResponse: value => { loseResponse = value; },
    duringRead: value => { duringRead = value; },
  };
}

const entry = { studentId: '0007', assessmentId: 'a', status: 'graded', rawScore: 0, privateNote: 'private', expectedVersion: 0 };
const preset = { courseId: 'course', name: 'Grades', format: 'xlsx', splitRooms: true,
  columns: [{ fieldId: 'studentId', variant: 'value', label: '' }, { fieldId: 'summary:grade', variant: 'value', label: 'เกรด' }] };
const policy = { rounding: 'none', missingPolicy: 'block_final_grade', exemptPolicy: 'exclude_max',
  bands: [{ grade: '4', minScore: 9 }, { grade: '1', minScore: 5 }, { grade: '0', minScore: 0 }], confirmed: true };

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
  assert.equal(result.courses[0].result.items[0].rawScore, 0);
  assert.equal(result.courses[0].result.earned, 0);
  assert.doesNotMatch(JSON.stringify(result), /privateNote|fullName|"grade"|Synthetic Person|confirmation|enrollments/i);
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
  h.use(h.record('GradingPolicy', 'course', policy));
  h.use(h.change('grades.confirm', { courseId: 'course', studentIds: ['0007'], confirmed: true }));
  assert.deepEqual(h.use(h.call('exports.data', { courseId: 'course', classroomId: '', fields: ['id', 'grade'] })).rows,
    [['0007', '4']]);
  h.use(h.change('portal.set', { enabled: true }));
  const file = h.use(h.call('backup.download'));
  assert.equal(file.schemaVersion, 2);
  const damaged = structuredClone(file);
  damaged.data.Scores[0].rawScore = null;
  assert.equal(h.call('backup.preview', { file: damaged }).error.code, 'INVALID_BACKUP');
  assert.equal(h.call('backup.preview', { file: { ...file, schemaVersion: 1 } }).error.code, 'INVALID_BACKUP');
  h.use(h.call('backup.preview', { file }));
  h.use(h.change('backup.restore', { file, confirmed: true }));
  assert.equal(h.state().Settings[0].portalEnabled, false);
  assert.equal(h.state().Students[0].enrollments[0].confirmation, null);
});

test('150 synthetic scores and clashing local request bursts keep one revision winner', async () => {
  const h = harness();
  const rows = Array.from({ length: 149 }, (_, index) => ({ id: String(index + 8).padStart(4, '0'),
    classroomId: 'room', number: index + 2, fullName: 'Synthetic ' + index }));
  assert.deepEqual(h.use(h.change('roster.import', { courseId: 'course', rows })).created, 149);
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

test('B1: one request saves a full 150 x 25 matrix and larger batches are rejected', () => {
  const h = harness();
  h.use(h.change('roster.import', { courseId: 'course', rows: Array.from({ length: 149 }, (_, index) => ({
    id: String(index + 100), classroomId: 'room', number: index + 2, fullName: 'Matrix ' + index })) }));
  for (let index = 2; index <= 25; index++) {
    h.use(h.record('Assessments', 'a' + index, { courseId: 'course', chapterId: 'one', title: 'Work ' + index,
      category: 'work', rawMax: 5, weightedMax: 0, sortOrder: index, active: true }));
  }
  const entries = h.state().Students.flatMap(student => h.state().Assessments.map(assessment =>
    ({ ...entry, studentId: student.id, assessmentId: assessment.id, rawScore: 3, privateNote: '' })));
  assert.equal(entries.length, 3750);
  assert.equal(h.use(h.change('scores.save', { entries, pendingOnly: true, confirmed: false })).affected, 3750);
  assert.equal(h.state().Scores.length, 3750);
  const tooMany = Array.from({ length: maxScoreEntries + 1 }, () => entry);
  assert.equal(h.change('scores.save', { entries: tooMany, pendingOnly: true, confirmed: false }).error.code,
    'INVALID_PAYLOAD');
});

test('B2: grade confirmation is per course and accepts a class in one request', () => {
  const h = harness();
  h.student('0008', 2);
  h.use(h.record('Courses', 'chem', course('Chemistry', 'ว33221')));
  h.use(h.change('enrollments.set', { courseId: 'chem', studentIds: ['0007'], mode: 'enroll' }));
  h.use(h.record('Assessments', 'c', { courseId: 'chem', chapterId: null, title: 'Exam', category: 'final',
    rawMax: 10, weightedMax: 10, sortOrder: 1, active: true }));
  h.use(h.record('GradingPolicy', 'course', policy));
  h.use(h.change('scores.save', { entries: [{ ...entry, rawScore: 5 }, { ...entry, studentId: '0008', rawScore: 2 }],
    pendingOnly: true, confirmed: false }));
  const confirm = studentIds => h.change('grades.confirm', { courseId: 'course', studentIds, confirmed: true });
  assert.equal(h.use(confirm(['0007', '0008'])).affected, 2);
  const enrollment = id => h.state().Students.find(row => row.id === id).enrollments;
  assert.equal(enrollment('0007').find(row => row.courseId === 'course').confirmation.grade, '4');
  assert.equal(enrollment('0008').find(row => row.courseId === 'course').confirmation.grade, '0');
  assert.equal(enrollment('0007').find(row => row.courseId === 'chem').confirmation, null);
  assert.equal(h.change('grades.confirm', { courseId: 'chem', studentIds: ['0007'], confirmed: true }).error.code,
    'GRADE_NOT_READY');
  assert.equal(h.change('grades.confirm', { courseId: 'chem', studentIds: ['0008'], confirmed: true }).error.code,
    'INVALID_PAYLOAD');
  const data = h.use(h.call('admin.data'));
  assert.equal(data.Students.find(row => row.id === '0007').enrollments[0].confirmation.grade, '4');
  h.use(h.change('scores.save', { entries: [{ ...entry, rawScore: 1, expectedVersion: 1 }], pendingOnly: false, confirmed: true }));
  assert.equal(enrollment('0007').find(row => row.courseId === 'course').confirmation, null);
  assert.notEqual(enrollment('0008').find(row => row.courseId === 'course').confirmation, null);
});

test('B3: the Portal returns every active enrolled course with weighted scores and chapters only', () => {
  const h = harness();
  h.use(h.record('Courses', 'chem', course('Chemistry', 'ว33221')));
  h.use(h.change('enrollments.set', { courseId: 'chem', studentIds: ['0007'], mode: 'enroll' }));
  h.use(h.record('Courses', 'bio', course('Biology', 'ว33241')));
  h.use(h.change('enrollments.set', { courseId: 'bio', studentIds: ['0007'], mode: 'enroll' }));
  h.use(h.change('enrollments.set', { courseId: 'bio', studentIds: ['0007'], mode: 'deactivate' }));
  h.use(h.change('scores.save', { entries: [{ ...entry, rawScore: 4 }], pendingOnly: true, confirmed: false }));
  h.use(h.change('portal.set', { enabled: true }));
  const result = h.use(h.call('student.lookup', { studentId: '0007' }, null));
  assert.deepEqual(result.courses.map(item => item.subjectCode), ['ว33201', 'ว33221']);
  assert.deepEqual(result.courses[0].chapters, [{ id: 'one', title: 'Chapter' }]);
  assert.deepEqual(result.courses[0].result.items[0], { title: 'Assessment', category: 'work', chapterId: 'one',
    rawScore: 4, rawMax: 5, weightedScore: 8, weightedMax: 10, status: 'graded' });
  assert.doesNotMatch(JSON.stringify(result), /privateNote|fullName|Synthetic Person|Biology/);
});

test('B4: duplicate identifiers and roster conflicts are reported distinctly', () => {
  const h = harness();
  assert.equal(h.record('Courses', 'course', course('Again')).error.code, 'DUPLICATE_ID');
  assert.equal(h.record('Courses', 'course', course('Stale'), 5).error.code, 'VERSION_CONFLICT');
  h.use(h.record('Courses', 'chem', course('Chemistry', 'ว33221')));
  const row = { id: '0007', classroomId: 'room', number: 1, fullName: 'Synthetic Person' };
  assert.equal(h.change('roster.import', { courseId: 'chem', rows: [{ ...row, number: 2 }] }).error.code,
    'ROSTER_CONFLICT');
  const result = h.use(h.change('roster.import', { courseId: 'chem', rows: [row,
    { id: '0009', classroomId: 'room', number: 3, fullName: 'New' }] }));
  assert.deepEqual([result.created, result.enrolled, result.unchanged], [1, 1, 0]);
  assert.equal(h.use(h.change('roster.import', { courseId: 'chem', rows: [row] })).unchanged, 1);
  assert.equal(h.state().Students.length, 2);
});

test('B5: export presets can be deleted and no other tab can', () => {
  const h = harness();
  h.use(h.record('ExportPresets', 'preset', preset));
  assert.equal(h.record('ExportPresets', 'bad', { ...preset, format: 'csv', splitRooms: true }).error.code, 'INVALID_PAYLOAD');
  assert.equal(h.record('ExportPresets', 'bad', { ...preset, columns: [{ fieldId: 'id', variant: 'value' }] }).error.code,
    'INVALID_PAYLOAD');
  assert.equal(h.change('records.delete', { tab: 'Courses', id: 'course', expectedVersion: 1 }).error.code, 'INVALID_PAYLOAD');
  assert.equal(h.change('records.delete', { tab: 'ExportPresets', id: 'preset', expectedVersion: 2 }).error.code,
    'VERSION_CONFLICT');
  h.use(h.change('records.delete', { tab: 'ExportPresets', id: 'preset', expectedVersion: 1 }));
  assert.equal(h.state().ExportPresets.length, 0);
  assert.equal(h.change('records.delete', { tab: 'ExportPresets', id: 'preset', expectedVersion: 1 }).error.code, 'NOT_FOUND');
});

test('B6: courses need a subject code, which may repeat across terms', () => {
  const h = harness();
  const { subjectCode, ...missing } = course('No code');
  assert.equal(h.record('Courses', 'next', missing).error.code, 'INVALID_PAYLOAD');
  assert.equal(h.record('Courses', 'next', { ...course('Blank'), subjectCode: '' }).error.code, 'INVALID_PAYLOAD');
  assert.equal(h.record('Courses', 'next', { ...course('Long'), subjectCode: 'x'.repeat(21) }).error.code, 'INVALID_PAYLOAD');
  h.use(h.record('Courses', 'next', { ...course('Physics'), academicYear: '2570' }));
  assert.equal(h.state().Courses.filter(row => row.subjectCode === 'ว33201').length, 2);
});

test('B7: cloning copies chapters, active assessments and the grading policy without students', () => {
  const h = harness();
  h.use(h.record('GradingPolicy', 'course', policy));
  h.use(h.record('Assessments', 'old', { courseId: 'course', chapterId: 'one', title: 'Retired', category: 'quiz',
    rawMax: 5, weightedMax: 0, sortOrder: 2, active: false }));
  const result = h.use(h.change('course.clone', { sourceCourseId: 'course', courseId: 'next', fields:
    { ...course('Physics'), academicYear: '2570' } }));
  assert.deepEqual([result.chapters, result.assessments, result.policyCopied], [1, 1, true]);
  const copy = h.state().Assessments.find(row => row.courseId === 'next');
  assert.deepEqual([copy.id, copy.chapterId, copy.title], ['next-as1', 'next-ch1', 'Assessment']);
  assert.equal(h.state().GradingPolicy.find(row => row.id === 'next').confirmed, true);
  assert.equal(h.state().Students[0].enrollments.some(row => row.courseId === 'next'), false);
  assert.equal(h.change('course.clone', { sourceCourseId: 'course', courseId: 'next', fields: course('Again') }).error.code,
    'DUPLICATE_ID');
  assert.equal(h.change('course.clone', { sourceCourseId: 'missing', courseId: 'other', fields: course('X') }).error.code,
    'INVALID_PAYLOAD');
});

test('B8: one student can join several courses and each enrollment is managed separately', () => {
  const h = harness();
  h.use(h.record('Courses', 'chem', course('Chemistry', 'ว33221')));
  h.use(h.record('Assessments', 'c', { courseId: 'chem', chapterId: null, title: 'Exam', category: 'final',
    rawMax: 10, weightedMax: 10, sortOrder: 1, active: true }));
  const chemEntry = { ...entry, assessmentId: 'c', privateNote: '' };
  const enroll = (mode, studentIds = ['0007']) => h.change('enrollments.set', { courseId: 'chem', studentIds, mode });
  assert.equal(h.change('scores.save', { entries: [chemEntry], pendingOnly: true, confirmed: false }).error.code,
    'INVALID_PAYLOAD');
  assert.equal(h.use(enroll('enroll')).affected, 1);
  assert.equal(h.use(enroll('enroll')).affected, 0);
  h.use(h.change('scores.save', { entries: [chemEntry, entry], pendingOnly: true, confirmed: false }));
  assert.equal(h.use(h.call('reports.get', { courseId: 'chem', classroomId: '' })).rows.length, 1);
  assert.equal(enroll('withdraw').error.code, 'HAS_SCORES');
  h.use(enroll('deactivate'));
  assert.equal(h.use(h.call('reports.get', { courseId: 'chem', classroomId: '' })).rows.length, 0);
  assert.equal(h.use(h.call('reports.get', { courseId: 'course', classroomId: '' })).rows.length, 1);
  assert.equal(h.change('scores.save', { entries: [{ ...chemEntry, expectedVersion: 1 }], pendingOnly: false,
    confirmed: true }).error.code, 'INVALID_PAYLOAD');
  h.use(h.change('portal.set', { enabled: true }));
  assert.equal(enroll('enroll').error.code, 'PORTAL_MUST_BE_OFF');
  h.use(h.change('portal.set', { enabled: false }));
  h.use(enroll('enroll'));
  h.use(h.change('scores.save', { entries: [{ ...chemEntry, status: 'pending', rawScore: null, expectedVersion: 1 }],
    pendingOnly: false, confirmed: true }));
  h.use(enroll('withdraw'));
  assert.deepEqual(h.state().Students[0].enrollments.map(row => row.courseId), ['course']);
  assert.equal(h.state().Scores.some(row => row.assessmentId === 'c'), false);
  assert.equal(h.call('reports.get', { courseId: '', classroomId: '' }).error.code, 'INVALID_PAYLOAD');
  const file = h.use(h.call('backup.download'));
  h.use(h.call('backup.preview', { file }));
});

test('B9: each mutation reads only the tabs it needs and recent receipts only', () => {
  const h = harness();
  h.reads();
  h.use(h.change('portal.set', { enabled: false }));
  assert.deepEqual(h.reads(), [['Settings'], ['recent:AuditLogs:' + recentReceipts]]);
  h.use(h.change('scores.save', { entries: [entry], pendingOnly: true, confirmed: false }));
  const [scoreRead] = h.reads();
  assert.deepEqual(scoreRead, ['Settings', 'Courses', 'Students', 'Assessments', 'Scores', 'GradingPolicy']);
  h.use(h.call('audit.list'));
  assert.deepEqual(h.reads(), [['recent:AuditLogs:100']]);
  h.use(h.record('Classrooms', 'room', { name: 'Renamed room', active: true }, 1));
  assert.deepEqual(h.reads()[0], ['Settings', 'Classrooms']);
  h.use(h.record('ExportPresets', 'preset', preset));
  assert.deepEqual(h.reads()[0], ['Settings', 'Courses', 'ExportPresets']);
});

test('B9: a retry older than the receipt window is still rejected by the revision gate', () => {
  const h = harness();
  const revision = h.state().Settings[0].version;
  h.use(h.change('portal.set', { enabled: true }, 'old-operation', revision));
  for (let index = 0; index < recentReceipts; index++) h.use(h.change('portal.set', { enabled: index % 2 === 0 }));
  const retry = h.change('portal.set', { enabled: true }, 'old-operation', revision);
  assert.equal(retry.error.code, 'VERSION_CONFLICT');
});
