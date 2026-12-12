import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { validateStudentLookupId } from '../../src/utils/validation.js';
import {
  PORTAL_CLOSED_MESSAGE,
  STUDENT_NOT_FOUND_MESSAGE,
  buildStudentDashboardViewModel,
  createStudentLookupRunner,
} from '../../src/pages/student-dashboard.js';

describe('D021: validateStudentLookupId', () => {
  test('accepts numeric student IDs as strings while preserving leading zeros', () => {
    const res = validateStudentLookupId('  00101  ');
    assert.equal(res.valid, true);
    assert.equal(res.value, '00101');
    assert.equal(res.error, null);

    const zeroOnly = validateStudentLookupId('00001');
    assert.equal(zeroOnly.valid, true);
    assert.equal(zeroOnly.value, '00001');
  });

  test('rejects empty, non-string, letters, spaces inside, symbols, path traversal, and overly long inputs', () => {
    assert.equal(validateStudentLookupId('').valid, false);
    assert.equal(validateStudentLookupId('   ').valid, false);
    assert.equal(validateStudentLookupId(null).valid, false);
    assert.equal(validateStudentLookupId(101).valid, false);
    assert.equal(validateStudentLookupId('00101a').valid, false);
    assert.equal(validateStudentLookupId('abc').valid, false);
    assert.equal(validateStudentLookupId('00 101').valid, false);
    assert.equal(validateStudentLookupId('../00101').valid, false);
    assert.equal(validateStudentLookupId('00101/extra').valid, false);
    assert.equal(validateStudentLookupId('๑๒๓๔๕').valid, false);
    assert.equal(validateStudentLookupId('123456789012345678901').valid, false);
  });
});

// GAS port: `student.lookup` returns every enrolled course at once (B3); the Portal switch can close
// lookups (PORTAL_CLOSED); there is no separate published structure to fetch.
function courseResult(subjectCode, title, rawScore) {
  return {
    subjectCode,
    title,
    term: '2',
    academicYear: '2569',
    semesterMax: 100,
    chapters: [{ id: 'ch1', title: 'บทที่ 1' }],
    result: {
      earned: rawScore,
      assessedMax: 10,
      items: [
        { title: 'งาน 1', category: 'work', chapterId: 'ch1', rawScore, rawMax: 10, weightedScore: rawScore,
          weightedMax: 10, status: 'graded' },
        { title: 'สอบกลางภาค', category: 'midterm', chapterId: null, rawScore: null, rawMax: 20, weightedScore: null,
          weightedMax: 20, status: 'pending' },
      ],
    },
  };
}

function found(studentId, courses) {
  return {
    found: true,
    portalClosed: false,
    loadedAt: '2026-12-11T00:00:00.000Z',
    result: { schoolName: '', student: { id: studentId, number: 1, classroom: 'ม.6/1' }, courses },
  };
}

const NOT_FOUND = Object.freeze({ found: false, portalClosed: false, result: null, loadedAt: null });

describe('Student Lookup Runner (state, race protection, double submit, clear-on-new-search)', () => {
  test('exports neutral Thai not-found and Portal-closed messages without revealing whether the ID exists', () => {
    assert.equal(
      STUDENT_NOT_FOUND_MESSAGE,
      'ไม่พบข้อมูลคะแนนสำหรับเลขประจำตัวนักเรียนนี้ กรุณาตรวจสอบข้อมูลหรือติดต่อครูผู้สอน'
    );
    assert.match(PORTAL_CLOSED_MESSAGE, /ปิดระบบตรวจคะแนน/);
  });

  test('immediately clears previous student results on new search and ignores stale async responses', async () => {
    const resolvers = new Map();
    const calls = [];
    const service = {
      async lookupPublicScore(studentId) {
        calls.push(studentId);
        return new Promise((resolve, reject) => {
          resolvers.set(`${studentId}#${calls.length}`, { resolve, reject });
        });
      },
    };
    const runner = createStudentLookupRunner({ serviceFactory: () => service });

    const p1 = runner.submitLookup('00101');
    resolvers.get('00101#1').resolve(found('00101', [courseResult('ว33202', 'ฟิสิกส์ 6', 9)]));
    await p1;
    assert.equal(runner.getState().lookup.student.id, '00101');

    const p2 = runner.submitLookup('00102');
    assert.equal(runner.getState().loading, true);
    assert.equal(runner.getState().lookup, null);
    assert.equal(runner.getState().activeStudentId, '00102');

    await runner.submitLookup('00102');
    assert.deepEqual(calls, ['00101', '00102']);

    const p3 = runner.submitLookup('00103');
    resolvers.get('00103#3').resolve(NOT_FOUND);
    await p3;
    assert.equal(runner.getState().notFound, true);

    resolvers.get('00102#2').resolve(found('00102', [courseResult('ว33202', 'ฟิสิกส์ 6', 10)]));
    await p2;
    assert.equal(runner.getState().notFound, true);
    assert.equal(runner.getState().lookup, null);
    assert.equal(runner.getState().activeStudentId, '00103');

    await runner.submitLookup('abc');
    assert.deepEqual(calls, ['00101', '00102', '00103']);
    assert.equal(runner.getState().lookup, null);
    assert.equal(runner.getState().notFound, false);
    assert.ok(runner.getState().validationError);

    runner.resetSearch();
    assert.equal(runner.getState().inputValue, '');
    assert.equal(runner.getState().activeStudentId, null);
    assert.equal(runner.getState().lookup, null);
    assert.equal(runner.getState().validationError, null);
    assert.equal(runner.getState().notFound, false);
    assert.equal(runner.getState().error, null);
  });

  test('propagates network error to retryable error state without showing not-found', async () => {
    let attempts = 0;
    const service = {
      async lookupPublicScore() {
        attempts += 1;
        if (attempts === 1) {
          throw Object.assign(new Error('network down'), { code: 'NETWORK' });
        }
        return found('00101', [courseResult('ว33202', 'ฟิสิกส์ 6', 8)]);
      },
    };
    const runner = createStudentLookupRunner({ serviceFactory: () => service });

    await runner.submitLookup('00101');
    assert.ok(runner.getState().error);
    assert.equal(runner.getState().notFound, false);
    assert.equal(runner.getState().lookup, null);

    await runner.retryLookup();
    assert.equal(runner.getState().error, null);
    assert.equal(runner.getState().lookup.student.id, '00101');
  });

  test('a closed Portal shows the closed state, not not-found', async () => {
    const runner = createStudentLookupRunner({
      serviceFactory: () => ({
        async lookupPublicScore() {
          return { found: false, portalClosed: true, result: null, loadedAt: null };
        },
      }),
    });
    await runner.submitLookup('00101');
    assert.equal(runner.getState().portalClosed, true);
    assert.equal(runner.getState().notFound, false);
  });

  test('a student in several courses can switch between them; each view shows only that course', async () => {
    const runner = createStudentLookupRunner({
      serviceFactory: () => ({
        async lookupPublicScore() {
          return found('00101', [courseResult('ว33202', 'ฟิสิกส์ 6', 9), courseResult('ว30201', 'ดาราศาสตร์', 4)]);
        },
      }),
    });
    await runner.submitLookup('00101');
    assert.equal(runner.getState().activeCourseIndex, 0);
    runner.selectCourse(1);
    assert.equal(runner.getState().activeCourseIndex, 1);

    const vm = buildStudentDashboardViewModel({
      lookup: runner.getState().lookup,
      courseIndex: 1,
      requestedStudentId: '00101',
    });
    assert.equal(vm.courseMeta.subjectCode, 'ว30201');
    assert.equal(vm.courseMeta.title, 'ดาราศาสตร์');
    assert.equal(vm.studentProfile.classroomDisplay, 'ม.6/1');
    assert.doesNotMatch(JSON.stringify(vm), /fullName|privateNote|grade"/);
  });
});
