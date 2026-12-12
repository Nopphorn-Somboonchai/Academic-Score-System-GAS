// Unit tests for the pieces the GAS port added around the ported pages: the store adapter's row
// mapping, multi-course student status, the grade-confirmation rows, course metadata and hash routes.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { TEACHER_UID, enrollmentOf, mapCourse, mapStudent } from '../../src/api/gas-store.js';
import { describeStudentStatus } from '../../src/pages/students.js';
import { buildGradeRows } from '../../src/pages/score-entry.js';
import { isValidCourseId, suggestCourseId, validateCourseMetadataInput } from '../../src/utils/course-metadata.js';
import { readHashPath, resolveRoute, toHref } from '../../src/router.js';
import { validateStudentInput } from '../../src/utils/validation.js';

const student = {
  id: '10001',
  classroomId: 'room1',
  number: 3,
  fullName: 'นักเรียน สมมติ',
  active: true,
  version: 4,
  enrollments: [
    { courseId: 'phys', active: true, confirmation: null },
    { courseId: 'astro', active: false, confirmation: null },
  ],
};

describe('store adapter row mapping', () => {
  test('a course row maps to the shape the ported pages expect (numeric term/year, status)', () => {
    const course = mapCourse({
      id: 'phys', subjectCode: 'ว33202', title: 'ฟิสิกส์ 6', term: '2', academicYear: '2569',
      semesterMax: 100, active: true, version: 7,
    });
    assert.deepEqual(course, {
      id: 'phys', title: 'ฟิสิกส์ 6', subjectCode: 'ว33202', academicYear: 2569, term: 2,
      teacherUid: TEACHER_UID, semesterMax: 100, status: 'active', structureVersion: 7, version: 7,
    });
    assert.equal(mapCourse({ ...course, active: false }).status, 'archived');
    assert.equal(mapCourse(null), null);
  });

  test('a student is active in a course only while both the school record and that enrollment are active', () => {
    const phys = mapStudent(student, enrollmentOf(student, 'phys'));
    assert.equal(phys.active, true);
    assert.equal(phys.enrollmentCount, 2);
    const astro = mapStudent(student, enrollmentOf(student, 'astro'));
    assert.equal(astro.active, false);
    assert.equal(astro.schoolActive, true);
    const left = mapStudent({ ...student, active: false }, enrollmentOf(student, 'phys'));
    assert.equal(left.active, false);
    assert.equal(left.schoolActive, false);
    assert.equal(enrollmentOf(student, 'chem'), null);
  });
});

describe('students page status labels', () => {
  test('left school wins over course status; course-closed and active are distinct', () => {
    assert.equal(describeStudentStatus({ schoolActive: false, active: false }).text, 'ออกจากโรงเรียน');
    assert.equal(describeStudentStatus({ schoolActive: true, active: false }).text, 'ปิดในรายวิชานี้');
    assert.equal(describeStudentStatus({ schoolActive: true, active: true }).text, 'ใช้งาน');
  });
});

describe('grade confirmation rows', () => {
  const assessments = [
    { id: 'a1', chapterId: 'ch1', title: 'งาน', category: 'work', rawMax: 10, weightedMax: 40, sortOrder: 1, active: true },
    { id: 'a2', chapterId: null, title: 'ปลายภาค', category: 'final', rawMax: 20, weightedMax: 60, sortOrder: 2, active: true },
  ];
  const chapters = [{ id: 'ch1', title: 'บท 1', sortOrder: 1, active: true }];
  const policy = {
    rounding: 'round_half_up_int', missingPolicy: 'block_final_grade', exemptPolicy: 'exclude_max', confirmed: true,
    policyVersion: 1, bands: [{ grade: '4', minScore: 80 }, { grade: '1', minScore: 50 }, { grade: '0', minScore: 0 }],
  };
  const students = [
    { studentId: '10001', number: 1, fullName: 'ก' },
    { studentId: '10002', number: 2, fullName: 'ข' },
  ];
  const editState = {
    baselines: {
      10001: {
        scores: { a1: { status: 'graded', rawScore: 9 }, a2: { status: 'graded', rawScore: 18 } },
        gradeConfirmation: { finalGrade: '4', effectiveScore: 90, confirmedAt: '2026-12-11T00:00:00.000Z' },
      },
      10002: { scores: { a1: { status: 'graded', rawScore: 5 } }, gradeConfirmation: null },
    },
  };

  test('a complete student is ready with the proposed grade; an incomplete one is not', () => {
    const rows = buildGradeRows({ students, editState, assessments, chapters, course: { semesterMax: 100 }, policy });
    assert.equal(rows[0].ready, true);
    assert.equal(rows[0].proposedGrade, '4');
    assert.equal(rows[0].effectiveScore, 90);
    assert.equal(rows[0].confirmedGrade, '4');
    assert.equal(rows[1].ready, false);
    assert.equal(rows[1].proposedGrade, null);
    assert.equal(rows[1].statusText, 'คะแนนยังไม่ครบ');
    assert.equal(rows[1].confirmedGrade, null);
  });

  test('when the planned total differs from the semester maximum nobody is ready (server would refuse)', () => {
    const rows = buildGradeRows({ students, editState, assessments, chapters, course: { semesterMax: 120 }, policy });
    assert.equal(rows[0].ready, false);
    assert.equal(rows[0].statusText, 'คะแนนเต็มรวมไม่เท่าคะแนนเต็มภาคเรียน');
  });
});

describe('course metadata', () => {
  test('subject code and title are required; subject codes may repeat across terms', () => {
    const ok = validateCourseMetadataInput({
      title: 'ฟิสิกส์ 6', subjectCode: 'ว33202', academicYear: 2569, term: 2, semesterMax: 100,
    });
    assert.equal(ok.valid, true);
    const missing = validateCourseMetadataInput({ title: '', subjectCode: '', academicYear: 2569, term: 2, semesterMax: 100 });
    assert.equal(missing.valid, false);
    assert.ok(missing.errors.title);
    assert.ok(missing.errors.subjectCode);
    assert.equal(validateCourseMetadataInput({ ...ok.value, subjectCode: 'x'.repeat(21) }).valid, false);
  });

  test('suggested course ids are unique, short and valid identifiers', () => {
    const first = suggestCourseId({ subjectCode: 'ว33202', term: 2, academicYear: 2569 }, []);
    assert.equal(isValidCourseId(first), true);
    const second = suggestCourseId({ subjectCode: 'ว33202', term: 2, academicYear: 2569 }, [first]);
    assert.notEqual(second, first);
    assert.equal(isValidCourseId(second), true);
    assert.equal(isValidCourseId('x'.repeat(25)), false);
    assert.equal(isValidCourseId('bad id'), false);
  });
});

describe('student ids', () => {
  test('student ids are 1–20 digits (leading zeros kept) to match the server', () => {
    const base = { fullName: 'นักเรียน สมมติ', classroomId: 'room1', number: 1 };
    assert.equal(validateStudentInput({ ...base, studentId: '00123' }).valid, true);
    assert.equal(validateStudentInput({ ...base, studentId: 'S0123' }).valid, false);
    assert.equal(validateStudentInput({ ...base, studentId: '1'.repeat(21) }).valid, false);
  });
});

describe('hash routes for GitHub Pages', () => {
  test('paths round-trip through the hash and non-route anchors are ignored', () => {
    assert.equal(toHref('/teacher/scores'), '#/teacher/scores');
    assert.equal(readHashPath({ hash: '#/teacher/scores' }), '/teacher/scores');
    assert.equal(readHashPath({ hash: '' }), '/');
    assert.equal(readHashPath({ hash: '#app-main' }), null);
  });

  test('the removed publish page redirects to score entry', () => {
    const route = resolveRoute('/teacher/publish');
    assert.equal(route.path, '/teacher/scores');
    assert.equal(route.redirectedFrom, '/teacher/publish');
  });
});
