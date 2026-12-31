import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_ENROLLMENT_BATCH,
  createStudentService,
} from '../../src/services/student-service.js';
import { summarizeRosterSelection } from '../../src/pages/students.js';

const STUDENTS = [
  { studentId: '10001', fullName: 'นักเรียนสมมติ 001', classroomId: 'm6-1', number: 1, active: true, schoolActive: true },
  { studentId: '10002', fullName: 'นักเรียนสมมติ 002', classroomId: 'm6-1', number: 2, active: true, schoolActive: true },
  { studentId: '10003', fullName: 'นักเรียนสมมติ 003', classroomId: 'm6-2', number: 1, active: false, schoolActive: true },
  { studentId: '10004', fullName: 'นักเรียนสมมติ 004', classroomId: 'm6-2', number: 2, active: false, schoolActive: false },
];

describe('summarizeRosterSelection', () => {
  test('reports empty selection cleanly', () => {
    const summary = summarizeRosterSelection({
      students: STUDENTS,
      visibleStudents: STUDENTS.slice(0, 2),
      selectedIds: new Set(),
      studentIdsWithScores: new Set(['10001']),
    });
    assert.equal(summary.selectedTotal, 0);
    assert.equal(summary.selectedVisibleCount, 0);
    assert.equal(summary.selectedHiddenCount, 0);
    assert.equal(summary.allVisibleSelected, false);
    assert.equal(summary.someVisibleSelected, false);
    assert.equal(summary.exceedsBatchLimit, false);
  });

  test('tracks partial and full visible selection plus hidden selections across filters', () => {
    const visibleRoom1 = STUDENTS.slice(0, 2);

    const partial = summarizeRosterSelection({
      students: STUDENTS,
      visibleStudents: visibleRoom1,
      selectedIds: new Set(['10001', '10003', '99999']),
      studentIdsWithScores: new Set(['10001']),
    });
    assert.equal(partial.selectedTotal, 2);
    assert.equal(partial.selectedVisibleCount, 1);
    assert.equal(partial.selectedHiddenCount, 1);
    assert.equal(partial.allVisibleSelected, false);
    assert.equal(partial.someVisibleSelected, true);

    const full = summarizeRosterSelection({
      students: STUDENTS,
      visibleStudents: visibleRoom1,
      selectedIds: new Set(['10001', '10002', '10003']),
      studentIdsWithScores: new Set(),
    });
    assert.equal(full.selectedTotal, 3);
    assert.equal(full.selectedVisibleCount, 2);
    assert.equal(full.selectedHiddenCount, 1);
    assert.equal(full.allVisibleSelected, true);
    assert.equal(full.someVisibleSelected, false);
  });

  test('splits eligible, skipped, and score-blocked students per bulk action', () => {
    const summary = summarizeRosterSelection({
      students: STUDENTS,
      visibleStudents: STUDENTS,
      selectedIds: new Set(['10001', '10002', '10003', '10004']),
      studentIdsWithScores: new Set(['10001', '10003']),
    });

    assert.deepEqual(
      summary.deactivateEligible.map((s) => s.studentId),
      ['10001', '10002']
    );
    assert.deepEqual(
      summary.deactivateSkipped.map((s) => s.studentId),
      ['10003', '10004']
    );
    assert.deepEqual(
      summary.withdrawEligible.map((s) => s.studentId),
      ['10002', '10004']
    );
    assert.deepEqual(
      summary.withdrawBlocked.map((s) => s.studentId),
      ['10001', '10003']
    );
    // Left-school student (10004) must NOT be reactivated via course-level enroll.
    assert.deepEqual(
      summary.reactivateEligible.map((s) => s.studentId),
      ['10003']
    );
    assert.deepEqual(
      summary.reactivateSkipped.map((s) => s.studentId),
      ['10001', '10002', '10004']
    );
  });

  test('flags selections exceeding the server batch limit', () => {
    const summary = summarizeRosterSelection({
      students: STUDENTS,
      visibleStudents: STUDENTS,
      selectedIds: new Set(['10001', '10002', '10003']),
      maxBatchSize: 2,
    });
    assert.equal(summary.exceedsBatchLimit, true);
    assert.equal(summary.maxBatchSize, 2);
  });
});

describe('student service batch enrollment operations', () => {
  function createHarness({ assessments = [], scores = [] } = {}) {
    const calls = [];
    const gasApi = {
      async setEnrollments(courseId, studentIds, mode) {
        calls.push({ courseId, studentIds, mode });
        return { affected: studentIds.length };
      },
    };
    const cacheStore = {
      async ensureLoaded() {},
      rows(tab) {
        if (tab === 'Assessments') return assessments;
        if (tab === 'Scores') return scores;
        return [];
      },
    };
    const service = createStudentService({
      storeClient: {},
      courseId: 'phy5',
      teacherUid: 'gas-teacher',
      gasApi,
      cacheStore,
    });
    return { service, calls };
  }

  test('deduplicates and trims student IDs for deactivate, withdraw, and reactivate', async () => {
    const { service, calls } = createHarness();
    await service.deactivateStudents(['10001', '10002', '10001']);
    await service.withdrawStudents(['10003', ' 10004 ']);
    await service.reactivateStudents(['10005']);

    assert.deepEqual(calls, [
      { courseId: 'phy5', studentIds: ['10001', '10002'], mode: 'deactivate' },
      { courseId: 'phy5', studentIds: ['10003', '10004'], mode: 'withdraw' },
      { courseId: 'phy5', studentIds: ['10005'], mode: 'enroll' },
    ]);
  });

  test('rejects empty, invalid, or oversized batches before calling GAS', async () => {
    const { service, calls } = createHarness();
    await assert.rejects(() => service.deactivateStudents([]), { code: 'validation/invalid-input' });
    await assert.rejects(() => service.withdrawStudents(['bad/id']), { code: 'validation/invalid-input' });
    const tooMany = Array.from({ length: MAX_ENROLLMENT_BATCH + 1 }, (_, i) => String(10001 + i));
    await assert.rejects(() => service.reactivateStudents(tooMany), { code: 'validation/invalid-input' });
    assert.equal(calls.length, 0);
  });

  test('listStudentIdsWithScores matches server HAS_SCORES scope and predicate', async () => {
    const { service } = createHarness({
      assessments: [
        { id: 'phy5-w11', courseId: 'phy5' },
        { id: 'phy5-w12', courseId: 'phy5' },
        { id: 'sci-w11', courseId: 'sci' },
      ],
      scores: [
        { studentId: '10001', assessmentId: 'phy5-w11', status: 'graded', rawScore: 8, privateNote: '' },
        { studentId: '10002', assessmentId: 'phy5-w12', status: 'pending', rawScore: null, privateNote: 'หมายเหตุทดสอบ' },
        { studentId: '10003', assessmentId: 'phy5-w11', status: 'pending', rawScore: null, privateNote: '' },
        { studentId: '10004', assessmentId: 'sci-w11', status: 'graded', rawScore: 9, privateNote: '' },
        { studentId: '10005', assessmentId: 'phy5-w11', status: 'missing', rawScore: null, privateNote: '' },
      ],
    });

    const withScores = await service.listStudentIdsWithScores();
    assert.deepEqual([...withScores].sort(), ['10001', '10002', '10005']);
  });
});
