import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { COURSE_EXAM_CHAPTER_KEY } from '../../src/utils/score-calculator.js';
import {
  applyScoreEdits,
  createScoreEditState,
  normalizeDraftEntry,
} from '../../src/utils/score-grid.js';
import {
  buildConflictComparisonViewModel,
  buildScoreRowSummary,
  filterScoreSheetStudents,
  filterVisibleAssessments,
  getScoreEntryActionState,
} from '../../src/pages/score-entry.js';

const CHAPTERS = Object.freeze([
  { id: 'ch01', title: 'บทที่ 1', sortOrder: 1, active: true },
  { id: 'ch02', title: 'บทที่ 2', sortOrder: 2, active: true },
]);

const ASSESSMENTS = Object.freeze([
  { id: 'ch01_work01', chapterId: 'ch01', title: 'งาน 1', category: 'work', rawMax: 10, weightedMax: 10, sortOrder: 1, active: true },
  { id: 'ch01_quiz01', chapterId: 'ch01', title: 'สอบย่อย 1', category: 'quiz', rawMax: 20, weightedMax: 5, sortOrder: 2, active: true },
  { id: 'midterm', chapterId: null, title: 'สอบกลางภาค', category: 'midterm', rawMax: 40, weightedMax: 20, sortOrder: 1, active: true },
  { id: 'archived_item', chapterId: 'ch01', title: 'รายการเก่า', category: 'work', rawMax: 10, weightedMax: 5, sortOrder: 9, active: false },
]);

const STUDENTS = Object.freeze([
  { studentId: '00101', fullName: 'เด็กชายสมมติ หนึ่ง', classroomId: 'm6_1', number: 1, active: true },
  { studentId: '00102', fullName: 'เด็กหญิงสมมติ สอง', classroomId: 'm6_1', number: 2, active: true },
]);

describe('Seam 7C: score-entry pure view-models', () => {
  test('filters visible assessments by chapter, course exam, category, and excludes archived by default', () => {
    const activeAll = filterVisibleAssessments(ASSESSMENTS, { chapterId: 'all', category: 'all' });
    assert.deepEqual(
      activeAll.map((a) => a.id),
      ['ch01_work01', 'ch01_quiz01', 'midterm']
    );

    const ch01Only = filterVisibleAssessments(ASSESSMENTS, { chapterId: 'ch01', category: 'all' });
    assert.deepEqual(
      ch01Only.map((a) => a.id),
      ['ch01_work01', 'ch01_quiz01']
    );

    const examsOnly = filterVisibleAssessments(ASSESSMENTS, {
      chapterId: COURSE_EXAM_CHAPTER_KEY,
      category: 'all',
    });
    assert.deepEqual(
      examsOnly.map((a) => a.id),
      ['midterm']
    );

    const quizzesOnly = filterVisibleAssessments(ASSESSMENTS, { chapterId: 'all', category: 'quiz' });
    assert.deepEqual(
      quizzesOnly.map((a) => a.id),
      ['ch01_quiz01']
    );
  });

  test('filters students by ID (preserving leading zero), name, or student number', () => {
    assert.deepEqual(
      filterScoreSheetStudents(STUDENTS, { search: '00102' }).map((s) => s.studentId),
      ['00102']
    );
    assert.deepEqual(
      filterScoreSheetStudents(STUDENTS, { search: 'หนึ่ง' }).map((s) => s.studentId),
      ['00101']
    );
    assert.deepEqual(
      filterScoreSheetStudents(STUDENTS, { search: '2' }).map((s) => s.studentId),
      ['00102']
    );
  });

  test('computes full-course live row summary distinguishing graded 0 from pending (— when assessedMax is 0)', () => {
    let editState = createScoreEditState({
      students: STUDENTS,
      draftsByStudentId: {
        '00101': {
          studentId: '00101',
          classroomId: 'm6_1',
          version: 2,
          scores: {
            ch01_work01: { rawScore: 0, status: 'graded' },
            ch01_quiz01: { rawScore: 18, status: 'graded' },
            midterm: { rawScore: null, status: 'absent' },
          },
        },
      },
    });

    editState = applyScoreEdits(editState, [
      { studentId: '00101', assessmentId: 'ch01_work01', nextEntry: normalizeDraftEntry({ rawScore: 5, status: 'graded' }) },
    ]);

    const summary1 = buildScoreRowSummary({
      student: STUDENTS[0],
      allActiveAssessments: ASSESSMENTS.filter((a) => a.active),
      chapters: CHAPTERS,
      editState,
      semesterMax: 100,
    });
    // ch01_work01: 5/10 -> 5, ch01_quiz01: 18/20 -> 4.5, midterm absent -> excluded from assessedMax (10 + 5 = 15)
    assert.equal(summary1.earned, 9.5);
    assert.equal(summary1.assessedMax, 15);
    assert.equal(summary1.ratioDisplay, '9.5 / 15');
    assert.equal(summary1.followUpCount, 1);
    assert.equal(summary1.isRowDirty, true);
    assert.equal(summary1.dirtyCount, 1);
    assert.equal(summary1.version, 2);

    const summary2 = buildScoreRowSummary({
      student: STUDENTS[1],
      allActiveAssessments: ASSESSMENTS.filter((a) => a.active),
      chapters: CHAPTERS,
      editState,
      semesterMax: 100,
    });
    // Zero graded items -> assessedMax 0 -> '—' (never divide by zero or fake 0/0)
    assert.equal(summary2.assessedMax, 0);
    assert.equal(summary2.ratioDisplay, '—');
    assert.equal(summary2.isRowDirty, false);
  });

  test('builds T09 side-by-side conflict comparison model and double-click-safe action state', () => {
    const comparison = buildConflictComparisonViewModel({
      conflicts: [
        {
          studentId: '00101',
          expectedVersion: 1,
          serverVersion: 2,
          serverDraft: {
            studentId: '00101',
            classroomId: 'm6_1',
            version: 2,
            scores: {
              ch01_work01: { rawScore: 9, status: 'graded', publicNote: 'ครูอีกแท็บตรวจแล้ว' },
            },
          },
          localPatches: {
            ch01_work01: { rawScore: 6, status: 'graded' },
          },
        },
      ],
      studentsById: { '00101': STUDENTS[0] },
      assessmentsById: { ch01_work01: ASSESSMENTS[0] },
    });

    assert.equal(comparison.length, 1);
    assert.equal(comparison[0].studentId, '00101');
    assert.equal(comparison[0].studentName, 'เด็กชายสมมติ หนึ่ง');
    assert.equal(comparison[0].expectedVersion, 1);
    assert.equal(comparison[0].serverVersion, 2);
    assert.equal(comparison[0].cells.length, 1);
    assert.equal(comparison[0].cells[0].localDisplay, '6');
    assert.equal(comparison[0].cells[0].serverDisplay, '9');
    assert.match(comparison[0].cells[0].serverNotesSummary, /ครูอีกแท็บตรวจแล้ว/);

    // Saving disables Save/Undo/Discard to prevent double-click writes
    const whileSaving = getScoreEntryActionState({
      dirtySummary: { isDirty: true, dirtyCellCount: 2, dirtyRowCount: 1, canUndo: true },
      saving: true,
      loading: false,
      hasConflicts: false,
      hasPendingRetry: false,
    });
    assert.equal(whileSaving.canSave, false);
    assert.equal(whileSaving.canUndo, false);
    assert.equal(whileSaving.canDiscard, false);
    assert.match(whileSaving.saveButtonLabel, /กำลังบันทึก/);

    // Failed partial save enables targeted Retry label
    const retryState = getScoreEntryActionState({
      dirtySummary: { isDirty: true, dirtyCellCount: 5, dirtyRowCount: 5, canUndo: true },
      saving: false,
      loading: false,
      hasConflicts: false,
      hasPendingRetry: true,
    });
    assert.equal(retryState.canSave, true);
    assert.match(retryState.saveButtonLabel, /ลองบันทึกแถวที่ค้างใหม่/);
  });
});
