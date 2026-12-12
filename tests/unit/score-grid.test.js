import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyScoreEdits,
  applyServerDraftsForStudents,
  buildDirtyRowsPayload,
  buildPastePreview,
  createScoreEditState,
  discardScoreEdits,
  getDirtySummary,
  getEffectiveCellEntry,
  getNextGridPosition,
  isMultiCellClipboardText,
  normalizeDraftEntry,
  parseScoreCellInput,
  planBulkEntry,
  reconcileSavedRows,
  serializeDraftEntry,
  undoScoreEdit,
  validateCellNote,
} from '../../src/utils/score-grid.js';

const QUIZ_20 = Object.freeze({
  id: 'ch01_quiz01',
  title: 'สอบย่อยบทที่ 1',
  category: 'quiz',
  rawMax: 20,
  weightedMax: 5,
});

const WORK_10 = Object.freeze({
  id: 'ch01_work01',
  title: 'งานเก็บ 1',
  category: 'work',
  rawMax: 10,
  weightedMax: 10,
});

const STUDENTS = Object.freeze([
  { studentId: '00101', fullName: 'นักเรียนสมมติ 01', number: 1, classroomId: 'm6_1', active: true },
  { studentId: '00102', fullName: 'นักเรียนสมมติ 02', number: 2, classroomId: 'm6_1', active: true },
  { studentId: '00103', fullName: 'นักเรียนสมมติ 03', number: 3, classroomId: 'm6_1', active: true },
]);

describe('Seam 7A: parseScoreCellInput & note normalization (T07)', () => {
  test('distinguishes graded 0 from blank pending and non-graded statuses, and rejects invalid/overflow inputs', () => {
    const zero = parseScoreCellInput('0', QUIZ_20);
    assert.equal(zero.valid, true);
    assert.deepEqual(zero.value, { rawScore: 0, status: 'graded' });

    const zeroDecimal = parseScoreCellInput('0.0', QUIZ_20);
    assert.equal(zeroDecimal.valid, true);
    assert.deepEqual(zeroDecimal.value, { rawScore: 0, status: 'graded' });

    const decimal = parseScoreCellInput(' 18.5 ', QUIZ_20);
    assert.equal(decimal.valid, true);
    assert.deepEqual(decimal.value, { rawScore: 18.5, status: 'graded' });

    const blank = parseScoreCellInput('   ', QUIZ_20);
    assert.equal(blank.valid, true);
    assert.deepEqual(blank.value, { rawScore: null, status: 'pending' });

    assert.deepEqual(parseScoreCellInput('ขาดสอบ', QUIZ_20).value, { rawScore: null, status: 'absent' });
    assert.deepEqual(parseScoreCellInput('missing', QUIZ_20).value, { rawScore: null, status: 'missing' });
    assert.deepEqual(parseScoreCellInput('ยกเว้น', QUIZ_20).value, { rawScore: null, status: 'exempt' });
    assert.deepEqual(parseScoreCellInput('ส่งแก้', QUIZ_20).value, { rawScore: null, status: 'resubmitted' });

    for (const bad of ['-1', '-0.5', '20.1', '21', 'NaN', 'Infinity', 'abc', '1e2', '=1+1', '12,5', '12.3.4']) {
      const res = parseScoreCellInput(bad, QUIZ_20);
      assert.equal(res.valid, false, `Expected invalid input: ${JSON.stringify(bad)}`);
      assert.ok(res.error);
    }
  });

  test('separates publicNote vs privateNote and maps legacy note strictly to privateNote', () => {
    const legacy = normalizeDraftEntry({ rawScore: 15, status: 'graded', note: 'หมายเหตุเดิม' });
    assert.equal(legacy.publicNote, '');
    assert.equal(legacy.privateNote, 'หมายเหตุเดิม');

    const explicit = normalizeDraftEntry({
      rawScore: 0,
      status: 'graded',
      publicNote: ' ส่งงานช้า ',
      privateNote: ' ตรวจซ้ำแล้ว ',
    });
    assert.deepEqual(serializeDraftEntry(explicit), {
      rawScore: 0,
      status: 'graded',
      publicNote: 'ส่งงานช้า',
      privateNote: 'ตรวจซ้ำแล้ว',
    });

    const cleanPending = serializeDraftEntry({
      rawScore: null,
      status: 'missing',
      publicNote: '   ',
      privateNote: '',
    });
    assert.deepEqual(cleanPending, { rawScore: null, status: 'missing' });

    assert.equal(validateCellNote('ข้อความปกติ').valid, true);
    assert.equal(validateCellNote('a'.repeat(201)).valid, false);
    assert.equal(validateCellNote('bad\u0007ctrl').valid, false);
  });
});

describe('Seam 7A: multi-cell rectangular TSV paste preview (T07 & no silent truncation)', () => {
  test('detects single-cell Excel copy vs multi-cell paste and validates valid rectangular paste', () => {
    assert.equal(isMultiCellClipboardText('18\r\n'), false);
    assert.equal(isMultiCellClipboardText('18'), false);
    assert.equal(isMultiCellClipboardText('8\t18\r\n'), true);
    assert.equal(isMultiCellClipboardText('8\r\n9\r\n'), true);

    const baseline = {
      '00101': {
        ch01_work01: normalizeDraftEntry({
          rawScore: 5,
          status: 'graded',
          publicNote: 'คงหมายเหตุเดิม',
          privateNote: 'โน้ตครูเดิม',
        }),
      },
    };
    const getCurrent = (studentId, assessmentId) =>
      baseline[studentId]?.[assessmentId] || normalizeDraftEntry(null);

    const preview = buildPastePreview({
      text: '0\t18.5\r\n\tขาดสอบ\r\n',
      startRowIndex: 0,
      startColIndex: 0,
      visibleStudents: STUDENTS,
      visibleAssessments: [WORK_10, QUIZ_20],
      getCurrentEntry: getCurrent,
    });

    assert.equal(preview.rowCount, 2);
    assert.equal(preview.colCount, 2);
    assert.equal(preview.outOfBoundsCount, 0);
    assert.equal(preview.invalidCount, 0);
    assert.equal(preview.canApply, true);
    assert.equal(preview.edits.length, 3); // row 2 col 1 is blank -> already pending (unchanged)

    const firstEdit = preview.edits.find((e) => e.studentId === '00101' && e.assessmentId === 'ch01_work01');
    assert.equal(firstEdit.nextEntry.rawScore, 0);
    assert.equal(firstEdit.nextEntry.status, 'graded');
    assert.equal(firstEdit.nextEntry.publicNote, 'คงหมายเหตุเดิม');
    assert.equal(firstEdit.nextEntry.privateNote, 'โน้ตครูเดิม');

    const absentEdit = preview.edits.find((e) => e.studentId === '00102' && e.assessmentId === 'ch01_quiz01');
    assert.equal(absentEdit.nextEntry.rawScore, null);
    assert.equal(absentEdit.nextEntry.status, 'absent');
  });

  test('blocks out-of-bounds and invalid cells without silent truncation', () => {
    const getCurrent = () => normalizeDraftEntry(null);

    const overflowRows = buildPastePreview({
      text: '8\r\n9\r\n10\r\n7',
      startRowIndex: 1,
      startColIndex: 0,
      visibleStudents: STUDENTS,
      visibleAssessments: [WORK_10, QUIZ_20],
      getCurrentEntry: getCurrent,
    });
    assert.equal(overflowRows.canApply, false);
    assert.equal(overflowRows.overflowRows, 2);
    assert.equal(overflowRows.outOfBoundsCount, 2);
    assert.ok(overflowRows.errors.length >= 2);

    const overflowCols = buildPastePreview({
      text: '8\t18\t5',
      startRowIndex: 0,
      startColIndex: 0,
      visibleStudents: STUDENTS,
      visibleAssessments: [WORK_10, QUIZ_20],
      getCurrentEntry: getCurrent,
    });
    assert.equal(overflowCols.canApply, false);
    assert.equal(overflowCols.overflowCols, 1);
    assert.equal(overflowCols.outOfBoundsCount, 1);

    const badValues = buildPastePreview({
      text: '12\t-3\r\n8\tNaN',
      startRowIndex: 0,
      startColIndex: 0,
      visibleStudents: STUDENTS,
      visibleAssessments: [WORK_10, QUIZ_20],
      getCurrentEntry: getCurrent,
    });
    assert.equal(badValues.canApply, false);
    assert.equal(badValues.invalidCount, 3); // 12 > 10, -3 < 0, NaN
    assert.equal(badValues.errors.length, 3);
  });
});

describe('Seam 7A: bulk entry, dirty state, pre-save undo, reconciliation & keyboard navigation', () => {
  test('plans a graded zero only for selected students in the visible roster', () => {
    const plan = planBulkEntry({
      visibleStudents: STUDENTS,
      selectedStudentIds: new Set(['00101', '00103', '00201']),
      target: 'selected',
      assessment: WORK_10,
      rawScoreInput: '0',
    });

    assert.equal(plan.valid, true);
    assert.equal(plan.skippedCount, 0);
    assert.deepEqual(
      plan.edits.map(({ studentId, nextEntry }) => [studentId, nextEntry.status, nextEntry.rawScore]),
      [['00101', 'graded', 0], ['00103', 'graded', 0]],
    );
  });

  test('rejects empty, hidden, and single-student selections without falling back to visible rows', () => {
    for (const selectedStudentIds of [new Set(), new Set(['00201']), new Set(['00101', '00201'])]) {
      const plan = planBulkEntry({
        visibleStudents: STUDENTS,
        target: 'selected',
        selectedStudentIds,
        assessment: WORK_10,
        rawScoreInput: '7',
        writePolicy: 'overwrite',
      });
      assert.equal(plan.valid, false);
      assert.deepEqual(plan.edits, []);
    }
  });

  test('rejects a score over the assessment maximum for a valid selection', () => {
    const plan = planBulkEntry({
      visibleStudents: STUDENTS,
      target: 'selected',
      selectedStudentIds: new Set(['00101', '00103']),
      assessment: WORK_10,
      rawScoreInput: '10.01',
    });

    assert.equal(plan.valid, false);
    assert.deepEqual(plan.edits, []);
  });

  test('applies a status to selected pending cells by default and keeps both notes on overwrite, save payload, and undo', () => {
    const existingGrade = {
      rawScore: 0,
      status: 'graded',
      publicNote: 'หมายเหตุเผยแพร่ทดสอบ',
      privateNote: 'หมายเหตุส่วนตัวทดสอบ',
    };
    const baseline = createScoreEditState({
      students: STUDENTS,
      draftsByStudentId: {
        '00101': { version: 3, scores: { [WORK_10.id]: existingGrade } },
      },
    });
    const options = {
      visibleStudents: STUDENTS,
      target: 'selected',
      selectedStudentIds: new Set(['00101', '00103']),
      assessment: WORK_10,
      mode: 'status',
      status: 'missing',
      getCurrentEntry: (studentId, assessmentId) => getEffectiveCellEntry(baseline, studentId, assessmentId),
    };

    const pendingOnly = planBulkEntry(options);
    assert.equal(pendingOnly.skippedCount, 1);
    assert.deepEqual(pendingOnly.edits.map(({ studentId }) => studentId), ['00103']);

    const overwrite = planBulkEntry({ ...options, writePolicy: 'overwrite' });
    const edited = applyScoreEdits(baseline, overwrite.edits);
    const rows = buildDirtyRowsPayload(edited);
    assert.deepEqual(rows.map(({ studentId }) => studentId), ['00101', '00103']);
    assert.equal(rows[0].expectedVersion, 3);
    assert.deepEqual(rows[0].scorePatches[WORK_10.id], {
      ...existingGrade,
      rawScore: null,
      status: 'missing',
    });
    assert.deepEqual(rows[1].scorePatches[WORK_10.id], { rawScore: null, status: 'missing' });
    assert.equal(getDirtySummary(edited).undoDepth, 1);
    const undone = undoScoreEdit(edited);
    assert.deepEqual(buildDirtyRowsPayload(undone), []);
    assert.deepEqual(getEffectiveCellEntry(undone, '00101', WORK_10.id), existingGrade);
  });

  test('plans bulk entry respecting empty_only vs all_visible and rejects invalid bulk score', () => {
    const existing = {
      '00101': { ch01_work01: normalizeDraftEntry({ rawScore: 8, status: 'graded' }) },
      '00102': { ch01_work01: normalizeDraftEntry(null) },
      '00103': { ch01_work01: normalizeDraftEntry({ rawScore: null, status: 'missing' }) },
    };
    const getCurrent = (sid, aid) => existing[sid]?.[aid] || normalizeDraftEntry(null);

    const emptyOnly = planBulkEntry({
      visibleStudents: STUDENTS,
      assessment: WORK_10,
      mode: 'score',
      rawScoreInput: '0',
      scope: 'empty_only',
      getCurrentEntry: getCurrent,
    });
    assert.equal(emptyOnly.valid, true);
    assert.equal(emptyOnly.affectedCount, 1);
    assert.equal(emptyOnly.edits[0].studentId, '00102');
    assert.equal(emptyOnly.edits[0].nextEntry.rawScore, 0);
    assert.equal(emptyOnly.edits[0].nextEntry.status, 'graded');

    const allStatus = planBulkEntry({
      visibleStudents: STUDENTS,
      assessment: WORK_10,
      mode: 'status',
      status: 'exempt',
      scope: 'all_visible',
      getCurrentEntry: getCurrent,
    });
    assert.equal(allStatus.valid, true);
    assert.equal(allStatus.affectedCount, 3);
    assert.equal(allStatus.edits.every((e) => e.nextEntry.rawScore === null && e.nextEntry.status === 'exempt'), true);

    const badBulk = planBulkEntry({
      visibleStudents: STUDENTS,
      assessment: WORK_10,
      mode: 'score',
      rawScoreInput: '15',
      scope: 'all_visible',
      getCurrentEntry: getCurrent,
    });
    assert.equal(badBulk.valid, false);
    assert.ok(badBulk.error);
  });

  test('tracks dirty cells/rows, reverts dirty when returning to baseline, supports atomic batch undo, partial save reconciliation & Option (a) server apply', () => {
    let state = createScoreEditState({
      students: STUDENTS,
      draftsByStudentId: {
        '00101': {
          studentId: '00101',
          classroomId: 'm6_1',
          version: 2,
          scores: { ch01_work01: { rawScore: 7, status: 'graded' } },
          gradeConfirmation: { grade: '3.5' },
        },
      },
    });

    assert.equal(getDirtySummary(state).isDirty, false);

    // Single cell edit
    state = applyScoreEdits(
      state,
      [{ studentId: '00101', assessmentId: 'ch01_work01', nextEntry: normalizeDraftEntry({ rawScore: 9, status: 'graded' }) }],
      { label: 'แก้ไข 00101' }
    );
    assert.equal(getDirtySummary(state).dirtyCellCount, 1);
    assert.equal(getDirtySummary(state).dirtyRowCount, 1);
    assert.equal(getEffectiveCellEntry(state, '00101', 'ch01_work01').rawScore, 9);

    // Multi-cell batch edit counts as 1 undo step
    state = applyScoreEdits(
      state,
      [
        { studentId: '00102', assessmentId: 'ch01_work01', nextEntry: normalizeDraftEntry({ rawScore: 0, status: 'graded' }) },
        { studentId: '00103', assessmentId: 'ch01_quiz01', nextEntry: normalizeDraftEntry({ rawScore: null, status: 'absent' }) },
      ],
      { label: 'วางคะแนน 2 ช่อง' }
    );
    assert.equal(getDirtySummary(state).dirtyCellCount, 3);
    assert.equal(getDirtySummary(state).dirtyRowCount, 3);
    assert.equal(state.undoStack.length, 2);

    // Undo reverts entire 2-cell batch at once
    state = undoScoreEdit(state);
    assert.equal(getDirtySummary(state).dirtyCellCount, 1);
    assert.deepEqual(getDirtySummary(state).dirtyStudentIds, ['00101']);
    assert.equal(getEffectiveCellEntry(state, '00102', 'ch01_work01').status, 'pending');

    // Editing 00101 back to baseline value 7 clears dirty flag
    state = applyScoreEdits(
      state,
      [{ studentId: '00101', assessmentId: 'ch01_work01', nextEntry: normalizeDraftEntry({ rawScore: 7, status: 'graded' }) }],
      { label: 'คืนค่าเดิม' }
    );
    assert.equal(getDirtySummary(state).isDirty, false);

    // Re-apply 2 dirty rows, reconcile only 00101 saved while 00102 stays dirty (partial batch)
    state = applyScoreEdits(
      state,
      [
        { studentId: '00101', assessmentId: 'ch01_work01', nextEntry: normalizeDraftEntry({ rawScore: 10, status: 'graded' }) },
        { studentId: '00102', assessmentId: 'ch01_work01', nextEntry: normalizeDraftEntry({ rawScore: 6, status: 'graded' }) },
      ],
      { label: 'กรอก 2 คน' }
    );
    state = reconcileSavedRows(state, [
      {
        studentId: '00101',
        classroomId: 'm6_1',
        version: 3,
        scores: { ch01_work01: { rawScore: 10, status: 'graded' } },
        gradeConfirmation: null,
      },
    ]);
    assert.equal(state.baselines['00101'].version, 3);
    assert.equal(state.baselines['00101'].gradeConfirmation, null);
    assert.deepEqual(getDirtySummary(state).dirtyStudentIds, ['00102']);
    assert.equal(getEffectiveCellEntry(state, '00101', 'ch01_work01').rawScore, 10);
    assert.equal(getEffectiveCellEntry(state, '00102', 'ch01_work01').rawScore, 6);

    // Apply server draft ONLY for conflicted 00102 (Option a), preserving another dirty row 00103
    state = applyScoreEdits(
      state,
      [{ studentId: '00103', assessmentId: 'ch01_work01', nextEntry: normalizeDraftEntry({ rawScore: 8, status: 'graded' }) }],
      { label: 'แก้ 00103' }
    );
    state = applyServerDraftsForStudents(state, [
      {
        studentId: '00102',
        classroomId: 'm6_1',
        version: 4,
        scores: { ch01_work01: { rawScore: 9, status: 'graded' } },
        gradeConfirmation: null,
      },
    ]);
    assert.equal(state.baselines['00102'].version, 4);
    assert.equal(getEffectiveCellEntry(state, '00102', 'ch01_work01').rawScore, 9);
    assert.deepEqual(getDirtySummary(state).dirtyStudentIds, ['00103']);

    // Discard all remaining dirty edits
    state = discardScoreEdits(state);
    assert.equal(getDirtySummary(state).isDirty, false);
    assert.equal(state.undoStack.length, 0);
  });

  test('computes deterministic keyboard navigation coordinates for Enter, Shift+Enter, Tab, Shift+Tab, and Arrows', () => {
    assert.deepEqual(
      getNextGridPosition({ rowIndex: 0, colIndex: 0, rowCount: 3, colCount: 2, key: 'Enter' }),
      { rowIndex: 1, colIndex: 0 }
    );
    assert.deepEqual(
      getNextGridPosition({ rowIndex: 2, colIndex: 0, rowCount: 3, colCount: 2, key: 'Enter' }),
      { rowIndex: 2, colIndex: 0 }
    );
    assert.deepEqual(
      getNextGridPosition({ rowIndex: 1, colIndex: 1, rowCount: 3, colCount: 2, key: 'Enter', shiftKey: true }),
      { rowIndex: 0, colIndex: 1 }
    );
    assert.deepEqual(
      getNextGridPosition({ rowIndex: 0, colIndex: 1, rowCount: 3, colCount: 2, key: 'Tab' }),
      { rowIndex: 1, colIndex: 0 }
    );
    assert.deepEqual(
      getNextGridPosition({ rowIndex: 1, colIndex: 0, rowCount: 3, colCount: 2, key: 'Tab', shiftKey: true }),
      { rowIndex: 0, colIndex: 1 }
    );
    assert.equal(
      getNextGridPosition({ rowIndex: 2, colIndex: 1, rowCount: 3, colCount: 2, key: 'Tab' }),
      null
    );
    assert.deepEqual(
      getNextGridPosition({ rowIndex: 1, colIndex: 0, rowCount: 3, colCount: 2, key: 'ArrowRight' }),
      { rowIndex: 1, colIndex: 1 }
    );
    assert.deepEqual(
      getNextGridPosition({ rowIndex: 1, colIndex: 1, rowCount: 3, colCount: 2, key: 'ArrowUp' }),
      { rowIndex: 0, colIndex: 1 }
    );
  });
});
