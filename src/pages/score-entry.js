import {
  COURSE_EXAM_CHAPTER_KEY,
  SCORE_STATUS,
  calculateStudentScores,
  formatScoreDisplay,
} from '../utils/score-calculator.js';
import {
  SCORE_STATUS_META,
  applyScoreEdits,
  applyServerDraftsForStudents,
  buildDirtyRowsPayload,
  buildPastePreview,
  createScoreEditState,
  discardScoreEdits,
  formatScoreCellInputValue,
  formatScoreEntryDisplay,
  getDirtySummary,
  getEffectiveCellEntry,
  getEffectiveScoresMap,
  isCellDirty,
  normalizeDraftEntry,
  planBulkEntry,
  reconcileSavedRows,
  undoScoreEdit,
} from '../utils/score-grid.js';
import {
  createDefaultScoreService,
  mapScoreServiceError,
} from '../services/score-service.js';
import {
  applyScoreTableHeight,
  buildCellKey,
  buildCellDetailEditorPanel,
  buildConflictComparisonPanel,
  buildEditableScoreTable,
  buildPastePreviewDialog,
  buildScoreTableExpandControl,
  getStoredScoreTableRows,
  saveScoreTableRows,
  syncScoreTableExpandControl,
  updateRowSummaryCells,
  updateScoreCellMetaElement,
} from '../components/score-table.js';
import { createIcon } from '../components/icons.js';
import { createPageProgress } from '../components/teacher-progress.js';
import { evaluateFinalGrade } from '../utils/grade-calculator.js';

const LOAD_SCOPE = 'scores:load';
const LOAD_LABEL = 'กำลังโหลดรายชื่อนักเรียน โครงสร้างรายการประเมิน และคะแนน...';
const SAVE_SCOPE = 'scores:save';
const SAVE_LABEL = 'กำลังบันทึกคะแนน...';
const GRADE_SCOPE = 'scores:grades';
const GRADE_LABEL = 'กำลังยืนยันเกรด...';

const GRADE_STATUS_TEXT = Object.freeze({
  computed: 'พร้อมยืนยัน',
  unconfirmed_policy: 'ยังไม่ยืนยันเกณฑ์ตัดเกรด',
  invalid_policy: 'เกณฑ์ตัดเกรดไม่สมบูรณ์',
  incomplete: 'คะแนนยังไม่ครบ',
  pending_review: 'มีค้างส่ง/ขาดสอบรอตรวจ',
  blocked_missing: 'มีค้างส่ง/ขาดสอบ',
  no_gradable_items: 'ไม่มีรายการให้คำนวณ',
  out_of_bands: 'คะแนนไม่อยู่ในช่วงเกณฑ์',
  plan_mismatch: 'คะแนนเต็มรวมไม่เท่าคะแนนเต็มภาคเรียน',
});

/** Proposed grade per student from the saved scores; the server recomputes before it confirms. */
export function buildGradeRows({ students = [], editState, assessments = [], chapters = [], course, policy }) {
  const semesterMax = course?.semesterMax ?? null;
  return students.map((student) => {
    const baseline = editState?.baselines?.[student.studentId];
    const summary = calculateStudentScores({
      assessments,
      chapters,
      scoresMap: baseline?.scores || {},
      semesterMax,
    });
    const evaluation = evaluateFinalGrade({ scoreSummary: summary, policy, semesterMax });
    const confirmation = baseline?.gradeConfirmation ?? null;
    return {
      studentId: student.studentId,
      number: student.number,
      fullName: student.fullName,
      proposedGrade: evaluation.status === 'computed' ? evaluation.grade : null,
      effectiveScore: evaluation.status === 'computed' ? evaluation.effectiveScore : null,
      statusText: GRADE_STATUS_TEXT[evaluation.status] || evaluation.reason || '—',
      ready: evaluation.status === 'computed',
      confirmedGrade: confirmation?.finalGrade ?? null,
    };
  });
}

function createEl(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.className) {
    el.className = options.className;
  }
  if (options.text !== undefined) {
    el.textContent = options.text;
  }
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value !== null && value !== undefined) {
        el.setAttribute(key, String(value));
      }
    }
  }
  return el;
}

export function filterVisibleAssessments(
  assessments = [],
  { chapterId = 'all', category = 'all', includeArchived = false } = {}
) {
  return (assessments || []).filter((item) => {
    if (!item) {
      return false;
    }
    if (!includeArchived && item.active === false) {
      return false;
    }
    if (chapterId && chapterId !== 'all') {
      const itemChapterKey =
        typeof item.chapterId === 'string' && item.chapterId.trim() !== ''
          ? item.chapterId.trim()
          : COURSE_EXAM_CHAPTER_KEY;
      if (itemChapterKey !== chapterId) {
        return false;
      }
    }
    if (category && category !== 'all' && item.category !== category) {
      return false;
    }
    return true;
  });
}

export function filterScoreSheetStudents(students = [], { search = '' } = {}) {
  const query = typeof search === 'string' ? search.trim().toLowerCase() : '';
  if (!query) {
    return [...(students || [])];
  }
  return (students || []).filter((student) => {
    const idMatch = String(student.studentId || '').toLowerCase().includes(query);
    const nameMatch = String(student.fullName || '').toLowerCase().includes(query);
    const numMatch = String(student.number ?? '').includes(query);
    return idMatch || nameMatch || numMatch;
  });
}

export function buildScoreRowSummary({
  student,
  allActiveAssessments = [],
  chapters = [],
  editState,
  semesterMax = null,
} = {}) {
  const studentId = student?.studentId || '';
  const effectiveScoresMap = getEffectiveScoresMap(editState, studentId);
  const computed = calculateStudentScores({
    assessments: allActiveAssessments,
    chapters,
    scoresMap: effectiveScoresMap,
    semesterMax,
    includeArchived: false,
  });

  const counts = computed.totals.statusCounts || {};
  const followUpCount = (counts.missing || 0) + (counts.absent || 0) + (counts.resubmitted || 0);
  const dirtyCellsForRow = Object.keys(editState?.edits?.[studentId] || {});
  const baseline = editState?.baselines?.[studentId];

  return {
    studentId,
    earned: computed.totals.earned,
    assessedMax: computed.totals.assessedMax,
    ratioDisplay: computed.totals.ratioDisplay,
    percentDisplay: computed.totals.percentDisplay,
    statusCounts: counts,
    followUpCount,
    isRowDirty: dirtyCellsForRow.length > 0,
    dirtyCount: dirtyCellsForRow.length,
    version: baseline?.version ?? 0,
  };
}

function summarizeEntryNotes(entry) {
  const normalized = normalizeDraftEntry(entry);
  const parts = [];
  if (normalized.publicNote) {
    parts.push(`สาธารณะ: ${normalized.publicNote}`);
  }
  if (normalized.privateNote) {
    parts.push(`ส่วนตัว: ${normalized.privateNote}`);
  }
  return parts.join(' · ');
}

export function buildConflictComparisonViewModel({
  conflicts = [],
  studentsById = {},
  assessmentsById = {},
} = {}) {
  return (conflicts || []).map((conflict) => {
    const student = studentsById[conflict.studentId] || null;
    const serverScores = conflict.serverDraft?.scores || {};
    const localPatches = conflict.localPatches || {};
    const cells = Object.entries(localPatches).map(([assessmentId, localEntry]) => {
      const assessment = assessmentsById[assessmentId] || null;
      const serverEntry = serverScores[assessmentId] || null;
      return {
        assessmentId,
        assessmentTitle: assessment?.title || assessmentId,
        localDisplay: formatScoreEntryDisplay(localEntry),
        serverDisplay: formatScoreEntryDisplay(serverEntry),
        localNotesSummary: summarizeEntryNotes(localEntry),
        serverNotesSummary: summarizeEntryNotes(serverEntry),
      };
    });

    return {
      studentId: conflict.studentId,
      studentNumber: student?.number ?? '—',
      studentName: student?.fullName || conflict.studentId,
      expectedVersion: conflict.expectedVersion ?? 0,
      serverVersion: conflict.serverVersion ?? 0,
      serverDraft: conflict.serverDraft || null,
      cells,
    };
  });
}

export function getScoreEntryActionState({
  dirtySummary = {},
  invalidCellCount = 0,
  saving = false,
  loading = false,
  hasConflicts = false,
  hasPendingRetry = false,
} = {}) {
  const isDirty = Boolean(dirtySummary.isDirty);
  const dirtyCellCount = dirtySummary.dirtyCellCount || 0;
  const dirtyRowCount = dirtySummary.dirtyRowCount || 0;
  const hasInvalid = invalidCellCount > 0;
  const busy = Boolean(saving || loading);

  let statusVariant = 'info';
  let statusText = 'ไม่มีรายการแก้ไขค้าง';
  if (saving) {
    statusVariant = 'info';
    statusText = 'กำลังบันทึกคะแนนลงระบบ...';
  } else if (hasConflicts) {
    statusVariant = 'error';
    statusText = 'พบเวอร์ชันชนจากหน้าต่างอื่น กรุณาตรวจสอบก่อนบันทึก';
  } else if (hasInvalid) {
    statusVariant = 'error';
    statusText = `พบช่องคะแนนไม่ถูกต้อง ${invalidCellCount} ช่อง`;
  } else if (isDirty) {
    statusVariant = 'warning';
    statusText = `รายการเปลี่ยน ${dirtyCellCount} ช่อง (${dirtyRowCount} คน)`;
  }

  let saveButtonLabel = 'บันทึกคะแนน';
  if (saving) {
    saveButtonLabel = 'กำลังบันทึก...';
  } else if (hasPendingRetry && isDirty) {
    saveButtonLabel = `ลองบันทึกแถวที่ค้างใหม่ (${dirtyRowCount} คน)`;
  } else if (isDirty) {
    saveButtonLabel = `บันทึกคะแนน (${dirtyRowCount} คน)`;
  }

  return {
    canSave: !busy && isDirty && !hasInvalid,
    canUndo: !busy && Boolean(dirtySummary.canUndo),
    canDiscard: !busy && (isDirty || hasInvalid),
    saveButtonLabel,
    statusVariant,
    statusText,
  };
}

export function createScoreEntryPageController({
  authService,
  serviceFactory = createDefaultScoreService,
  progressController = null,
}) {
  const progress = createPageProgress({ controller: progressController, zone: 'W' });
  let rootContainer = null;
  let mounted = false;
  let activeCourseId = null;
  let activeTeacherUid = null;
  let loadToken = 0;
  let heightSyncFrameId = null;

  let state = createInitialState();

  function createInitialState() {
    return {
      loading: false,
      saving: false,
      loadError: null,
      banner: null,
      course: null,
      classrooms: [],
      selectedClassroomId: null,
      chapters: [],
      assessments: [],
      gradingPolicy: null,
      students: [],
      editState: createScoreEditState(),
      invalidCells: new Map(),
      pendingTypedKeys: new Set(),
      filters: {
        chapterId: 'all',
        category: 'all',
        search: '',
      },
      tableRowLimit: getStoredScoreTableRows(),
      bulkPanelOpen: false,
      bulkSelectedStudentIds: new Set(),
      bulkForm: {
        assessmentId: '',
        mode: 'score',
        rawScoreInput: '',
        status: SCORE_STATUS.MISSING,
        target: 'selected',
        writePolicy: 'empty_only',
        error: null,
      },
      activeCellEditor: null,
      pastePreview: null,
      conflicts: [],
      hasPendingRetry: false,
      lastBatchSummary: null,
      confirmDialog: null,
      gradeSelected: new Set(),
      confirmingGrades: false,
      gradeBanner: null,
    };
  }

  function syncScoreTableHeight() {
    if (!rootContainer || !mounted) {
      return;
    }
    const wrapEl = rootContainer.querySelector('[data-role="score-table-wrap"]');
    if (wrapEl) {
      applyScoreTableHeight(wrapEl, state.tableRowLimit);
    }
  }

  function cancelScheduledHeightSync() {
    if (heightSyncFrameId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(heightSyncFrameId);
    }
    heightSyncFrameId = null;
  }

  function scheduleScoreTableHeightSync() {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      return;
    }
    cancelScheduledHeightSync();
    heightSyncFrameId = window.requestAnimationFrame(() => {
      heightSyncFrameId = null;
      syncScoreTableHeight();
    });
  }

  function handleWindowResize() {
    scheduleScoreTableHeightSync();
  }

  function syncResizeListener(enabled) {
    if (typeof window === 'undefined') {
      return;
    }
    if (enabled) {
      window.addEventListener('resize', handleWindowResize);
    } else {
      window.removeEventListener('resize', handleWindowResize);
      cancelScheduledHeightSync();
    }
  }

  function handleSelectTableRows(nextRows) {
    const normalized = saveScoreTableRows(nextRows);
    state.tableRowLimit = normalized;
    if (!rootContainer || !mounted) {
      return;
    }
    const controlEl = rootContainer.querySelector('[data-role="score-table-expand-control"]');
    syncScoreTableExpandControl(controlEl, normalized);
    syncScoreTableHeight();
  }

  function hasUnsavedChanges() {
    if (!mounted) {
      return false;
    }
    const dirty = getDirtySummary(state.editState);
    return dirty.isDirty || state.invalidCells.size > 0;
  }

  function handleBeforeUnload(event) {
    if (!hasUnsavedChanges()) {
      return;
    }
    event.preventDefault();
    event.returnValue = '';
  }

  function syncBeforeUnloadListener() {
    if (typeof window === 'undefined') {
      return;
    }
    if (hasUnsavedChanges()) {
      window.addEventListener('beforeunload', handleBeforeUnload);
    } else {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    }
  }

  function resetAllState() {
    loadToken += 1;
    activeCourseId = null;
    activeTeacherUid = null;
    state = createInitialState();
    syncResizeListener(false);
    syncBeforeUnloadListener();
    if (rootContainer) {
      rootContainer.replaceChildren();
    }
  }

  authService.registerCleanup(() => {
    mounted = false;
    progress.detach();
    resetAllState();
  });

  function getService() {
    return serviceFactory({
      courseId: activeCourseId,
      teacherUid: activeTeacherUid,
    });
  }

  function getActiveAssessments() {
    return state.assessments.filter((item) => item.active !== false);
  }

  function getStudentsById() {
    const map = {};
    for (const student of state.students) {
      map[student.studentId] = student;
    }
    return map;
  }

  function getAssessmentsById() {
    const map = {};
    for (const assessment of state.assessments) {
      map[assessment.id] = assessment;
    }
    return map;
  }

  function getVisibleAssessments() {
    return filterVisibleAssessments(state.assessments, {
      chapterId: state.filters.chapterId,
      category: state.filters.category,
      includeArchived: false,
    });
  }

  function getVisibleStudents() {
    return filterScoreSheetStudents(state.students, {
      search: state.filters.search,
    });
  }

  async function loadRoomData(classroomId = state.selectedClassroomId, { preserveBanner = false } = {}) {
    if (!activeCourseId || !activeTeacherUid) {
      return;
    }
    const token = ++loadToken;
    state.bulkSelectedStudentIds.clear();
    state.bulkForm.error = null;
    state.loading = true;
    state.loadError = null;
    if (!preserveBanner) {
      state.banner = null;
    }
    const op = progress.begin(LOAD_SCOPE, { label: LOAD_LABEL });
    render();

    try {
      const service = getService();
      const sheet = await service.loadRoomScoreSheet({ classroomId, onProgress: op.onProgress });
      op.succeed();
      if (token !== loadToken || !mounted) {
        return;
      }

      state.course = sheet.course;
      state.classrooms = sheet.classrooms;
      state.selectedClassroomId = sheet.selectedClassroomId;
      state.chapters = sheet.chapters;
      state.assessments = sheet.assessments;
      state.gradingPolicy = sheet.gradingPolicy;
      state.students = sheet.students;
      state.editState = createScoreEditState({
        students: sheet.students,
        draftsByStudentId: sheet.draftsByStudentId,
      });
      state.invalidCells = new Map();
      state.pendingTypedKeys = new Set();
      state.activeCellEditor = null;
      state.pastePreview = null;
      state.conflicts = [];
      state.hasPendingRetry = false;
      state.confirmDialog = null;

      const visibleAsmts = getVisibleAssessments();
      if (
        !state.bulkForm.assessmentId ||
        !visibleAsmts.some((a) => a.id === state.bulkForm.assessmentId)
      ) {
        state.bulkForm.assessmentId = visibleAsmts[0]?.id || getActiveAssessments()[0]?.id || '';
      }
    } catch (error) {
      op.fail(error);
      if (token !== loadToken || !mounted) {
        return;
      }
      state.loadError = mapScoreServiceError(error).message;
    } finally {
      // PRG-04: clear the busy flag even if unmounted meanwhile, so a remount never shows a stuck skeleton.
      if (token === loadToken) {
        state.loading = false;
        if (mounted) {
          syncBeforeUnloadListener();
          render();
        }
      }
    }
  }

  function requestLeaveConfirmation(onConfirmLeave) {
    const dirty = getDirtySummary(state.editState);
    state.confirmDialog = {
      title: 'มีการแก้ไขคะแนนที่ยังไม่บันทึก',
      message: `คุณมีข้อมูลที่ยังไม่บันทึก (${dirty.dirtyCellCount} ช่อง ใน ${dirty.dirtyRowCount} คน${state.invalidCells.size > 0 ? ` และช่องไม่ถูกต้อง ${state.invalidCells.size} ช่อง` : ''}) หากดำเนินการต่อการแก้ไขเหล่านี้จะถูกยกเลิก`,
      confirmLabel: 'ละทิ้งการแก้ไขและดำเนินการต่อ',
      cancelLabel: 'อยู่หน้านี้ต่อ',
      onConfirm() {
        state.editState = discardScoreEdits(state.editState);
        state.invalidCells = new Map();
        state.confirmDialog = null;
        syncBeforeUnloadListener();
        onConfirmLeave();
      },
    };
    render({ focusSelector: '[data-role="inline-confirm-dialog"] h3' });
  }

  function requestRoomChange(nextClassroomId) {
    if (!nextClassroomId || nextClassroomId === state.selectedClassroomId) {
      return;
    }
    if (hasUnsavedChanges()) {
      requestLeaveConfirmation(() => {
        loadRoomData(nextClassroomId);
      });
      return;
    }
    loadRoomData(nextClassroomId);
  }

  function requestDiscardAll() {
    const dirty = getDirtySummary(state.editState);
    if (!dirty.isDirty && state.invalidCells.size === 0) {
      return;
    }
    state.confirmDialog = {
      title: 'ยืนยันยกเลิกการแก้ไขทั้งหมด',
      message: `ต้องการคืนค่าทุกช่องที่แก้ค้างไว้ (${dirty.dirtyCellCount} ช่อง) กลับเป็นค่าล่าสุดที่บันทึกไว้ในฐานข้อมูลหรือไม่?`,
      confirmLabel: 'ยืนยันยกเลิกการแก้ไข',
      cancelLabel: 'กลับไปแก้ไขต่อ',
      onConfirm() {
        state.editState = discardScoreEdits(state.editState);
        state.invalidCells = new Map();
        state.conflicts = [];
        state.hasPendingRetry = false;
        state.confirmDialog = null;
        state.banner = {
          variant: 'info',
          message: 'ยกเลิกการแก้ไขที่ยังไม่บันทึกทั้งหมดแล้ว',
        };
        syncBeforeUnloadListener();
        render();
      },
    };
    render({ focusSelector: '[data-role="inline-confirm-dialog"] h3' });
  }

  function updateToolbarLiveStatus() {
    if (!rootContainer) {
      return;
    }
    const dirtySummary = getDirtySummary(state.editState);
    const hasPendingTyped = state.pendingTypedKeys.size > 0;
    const actionState = getScoreEntryActionState({
      dirtySummary: hasPendingTyped && !dirtySummary.isDirty
        ? { ...dirtySummary, isDirty: true, dirtyCellCount: state.pendingTypedKeys.size, dirtyRowCount: Math.max(1, dirtySummary.dirtyRowCount) }
        : dirtySummary,
      invalidCellCount: state.invalidCells.size,
      saving: state.saving,
      loading: state.loading,
      hasConflicts: state.conflicts.length > 0,
      hasPendingRetry: state.hasPendingRetry,
    });

    const badgeEl = rootContainer.querySelector('[data-role="dirty-status-badge"]');
    if (badgeEl) {
      badgeEl.className = `status-badge status-badge--${actionState.statusVariant}`;
      badgeEl.textContent = actionState.statusText;
    }

    for (const saveBtn of rootContainer.querySelectorAll('[data-action="save-drafts"]')) {
      const labelEl = saveBtn.querySelector('[data-role="save-drafts-label"]');
      if (labelEl) {
        labelEl.textContent = actionState.saveButtonLabel;
      } else {
        saveBtn.textContent = actionState.saveButtonLabel;
      }
      saveBtn.disabled = !actionState.canSave;
      if (actionState.canSave) {
        saveBtn.removeAttribute('aria-disabled');
      } else {
        saveBtn.setAttribute('aria-disabled', 'true');
      }
    }

    for (const undoBtn of rootContainer.querySelectorAll('[data-action="undo-edit"]')) {
      undoBtn.disabled = !actionState.canUndo;
      undoBtn.textContent =
        dirtySummary.undoDepth > 0 ? `ย้อนกลับ (${dirtySummary.undoDepth})` : 'ย้อนกลับ';
    }

    for (const discardBtn of rootContainer.querySelectorAll('[data-action="discard-edits"]')) {
      discardBtn.disabled = !actionState.canDiscard;
    }

    const invalidBanner = rootContainer.querySelector('[data-role="invalid-cells-alert"]');
    if (invalidBanner) {
      if (state.invalidCells.size > 0) {
        const firstInvalid = [...state.invalidCells.values()][0];
        invalidBanner.classList.remove('d-none');
        invalidBanner.textContent = `พบช่องคะแนนไม่ถูกต้อง ${state.invalidCells.size} ช่อง — เช่น ${firstInvalid.studentName} (${firstInvalid.assessmentTitle}): ${firstInvalid.error}`;
      } else {
        invalidBanner.classList.add('d-none');
        invalidBanner.textContent = '';
      }
    }
  }

  function handleCommitCellText({ cellKey, student, assessment, parsedValue, td, input, metaEl, tr }) {
    state.invalidCells.delete(cellKey);
    state.pendingTypedKeys.delete(cellKey);
    const current = getEffectiveCellEntry(state.editState, student.studentId, assessment.id);
    const nextEntry = normalizeDraftEntry({
      rawScore: parsedValue.rawScore,
      status: parsedValue.status,
      publicNote: current.publicNote,
      privateNote: current.privateNote,
    });

    state.editState = applyScoreEdits(
      state.editState,
      [{ studentId: student.studentId, assessmentId: assessment.id, nextEntry }],
      { label: `แก้ไข ${student.studentId}` }
    );

    const effective = getEffectiveCellEntry(state.editState, student.studentId, assessment.id);
    const dirty = isCellDirty(state.editState, student.studentId, assessment.id);

    input.value = formatScoreCellInputValue(effective);
    input.placeholder =
      effective.status === SCORE_STATUS.PENDING
        ? '—'
        : SCORE_STATUS_META[effective.status]?.shortLabel || '—';

    td.classList.toggle('score-cell--dirty', dirty);
    td.classList.toggle(
      'score-cell--non-graded',
      effective.status !== SCORE_STATUS.GRADED && effective.status !== SCORE_STATUS.PENDING
    );
    updateScoreCellMetaElement(metaEl, {
      entry: effective,
      assessment,
      dirty,
      invalidError: null,
    });

    const summary = buildScoreRowSummary({
      student,
      allActiveAssessments: getActiveAssessments(),
      chapters: state.chapters,
      editState: state.editState,
      semesterMax: state.course?.semesterMax ?? null,
    });
    tr.classList.toggle('score-row-dirty', summary.isRowDirty);
    const summaryTd = tr.querySelector(`[data-summary-student="${student.studentId}"]`);
    if (summaryTd) {
      updateRowSummaryCells(summaryTd, summary);
    }

    syncBeforeUnloadListener();
    updateToolbarLiveStatus();
    return true;
  }

  function handleInvalidCellText({ cellKey, student, assessment, rawText, error, metaEl }) {
    state.pendingTypedKeys.delete(cellKey);
    state.invalidCells.set(cellKey, {
      studentId: student.studentId,
      studentName: student.fullName,
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      rawText,
      error,
    });
    const current = getEffectiveCellEntry(state.editState, student.studentId, assessment.id);
    updateScoreCellMetaElement(metaEl, {
      entry: current,
      assessment,
      dirty: isCellDirty(state.editState, student.studentId, assessment.id),
      invalidError: error,
    });
    syncBeforeUnloadListener();
    updateToolbarLiveStatus();
  }

  function handleCellInputTyping({ cellKey, rawText, isValid, student, assessment }) {
    const current = getEffectiveCellEntry(state.editState, student.studentId, assessment.id);
    const currentText = formatScoreCellInputValue(current);
    if (isValid && rawText.trim() !== currentText) {
      state.pendingTypedKeys.add(cellKey);
    } else {
      state.pendingTypedKeys.delete(cellKey);
    }
    updateToolbarLiveStatus();
  }

  function handleUndo() {
    if (state.saving || state.loading) {
      return;
    }
    const lastEdit = state.editState.undoStack.at(-1);
    state.editState = undoScoreEdit(state.editState);
    for (const { studentId, assessmentId } of lastEdit?.changes || []) {
      state.invalidCells.delete(buildCellKey(studentId, assessmentId));
    }
    state.banner = {
      variant: 'info',
      message: 'ย้อนกลับการแก้ไขล่าสุดแล้ว',
    };
    syncBeforeUnloadListener();
    render();
  }

  function syncBulkSelection(visibleStudents) {
    let selectedCount = 0;
    for (const checkbox of rootContainer.querySelectorAll('[data-bulk-student]')) {
      const selected = state.bulkSelectedStudentIds.has(checkbox.dataset.bulkStudent);
      checkbox.checked = selected;
      checkbox.closest('tr').classList.toggle('score-row-selected', selected);
      if (selected) {
        selectedCount += 1;
      }
    }

    const count = rootContainer.querySelector('#bulk-selection-count');
    const applyButton = rootContainer.querySelector('[data-action="apply-bulk"]');
    const needsMoreStudents = state.bulkForm.target === 'selected' && selectedCount < 2;
    count.textContent = `เลือก ${selectedCount}/${visibleStudents.length} คน${needsMoreStudents ? ' · เลือกอย่างน้อย 2 คน' : ''}`;
    applyButton.disabled = state.saving || visibleStudents.length === 0 || needsMoreStudents;
  }

  function handleApplyBulkEntry(event) {
    event.preventDefault();
    if (state.saving || state.loading || !state.bulkPanelOpen) {
      return;
    }
    const visibleStudents = getVisibleStudents();
    const assessment = state.assessments.find((a) => a.id === state.bulkForm.assessmentId) || null;
    const plan = planBulkEntry({
      visibleStudents,
      target: state.bulkForm.target,
      selectedStudentIds: state.bulkSelectedStudentIds,
      assessment,
      mode: state.bulkForm.mode,
      rawScoreInput: state.bulkForm.rawScoreInput,
      status: state.bulkForm.status,
      writePolicy: state.bulkForm.writePolicy,
      getCurrentEntry: (sid, aid) => getEffectiveCellEntry(state.editState, sid, aid),
    });

    if (!plan.valid) {
      state.bulkForm.error = plan.error;
      render();
      return;
    }

    state.bulkForm.error = null;
    if (plan.affectedCount === 0) {
      state.banner = {
        variant: 'info',
        message: 'ไม่มีช่องคะแนนที่เข้าเงื่อนไขเปลี่ยนแปลงในการกรอกแบบกลุ่ม',
      };
      render();
      return;
    }

    function applyPlan() {
      state.editState = applyScoreEdits(state.editState, plan.edits, {
        label: `กรอกแบบกลุ่ม ${assessment.title} (${plan.affectedCount} คน)`,
      });
      for (const { studentId, assessmentId } of plan.edits) {
        state.invalidCells.delete(buildCellKey(studentId, assessmentId));
      }
      state.banner = {
        variant: 'info',
        message: `กรอกแบบกลุ่มสำเร็จ ${plan.affectedCount} คน (ข้าม ${plan.skippedCount} คน) กรุณากด "บันทึกคะแนน" เพื่อบันทึกลงระบบ`,
      };
      syncBeforeUnloadListener();
      render({ focusSelector: '[data-action="apply-bulk"]' });
    }

    if (state.bulkForm.writePolicy === 'overwrite') {
      const targetLabel = state.bulkForm.target === 'selected' ? 'นักเรียนที่เลือก' : 'นักเรียนที่แสดงอยู่';
      const dialog = createEl('dialog', {
        className: 'app-card score-bulk-dialog',
        attrs: {
          'aria-labelledby': 'bulk-overwrite-title',
          'aria-describedby': 'bulk-overwrite-description',
        },
      });
      const actions = createEl('form', { className: 'app-actions', attrs: { method: 'dialog' } });
      actions.append(
        createEl('button', {
          className: 'app-btn app-btn--secondary',
          text: 'ยกเลิก',
          attrs: { type: 'submit', value: 'cancel', autofocus: 'autofocus' },
        }),
        createEl('button', {
          className: 'app-btn app-btn--danger',
          text: 'ยืนยันการเขียนทับ',
          attrs: { type: 'submit', value: 'overwrite' },
        })
      );
      dialog.append(
        createEl('h2', {
          className: 'app-subsection-title',
          text: 'ยืนยันการเขียนทับแบบกลุ่ม',
          attrs: { id: 'bulk-overwrite-title' },
        }),
        createEl('p', {
          text: `รายการ “${assessment.title}” จะเปลี่ยน ${plan.affectedCount} ช่องในกลุ่ม${targetLabel} คะแนนหรือสถานะเดิมในช่องเหล่านี้อาจถูกเขียนทับ`,
          attrs: { id: 'bulk-overwrite-description' },
        }),
        actions
      );
      actions.addEventListener('submit', (submitEvent) => {
        submitEvent.preventDefault();
        dialog.close();
        if (submitEvent.submitter?.value === 'overwrite') {
          applyPlan();
        }
      });
      dialog.addEventListener('close', () => dialog.remove());
      rootContainer.append(dialog);
      dialog.showModal();
    } else {
      applyPlan();
    }
  }

  async function handleSaveDrafts() {
    if (state.saving || state.loading) {
      return;
    }
    if (state.invalidCells.size > 0) {
      state.banner = {
        variant: 'error',
        message: 'ยังมีช่องคะแนนที่ไม่ถูกต้อง กรุณาแก้ไขก่อนบันทึก',
      };
      render();
      return;
    }

    const dirtyRows = buildDirtyRowsPayload(state.editState, getStudentsById());
    if (dirtyRows.length === 0 || !state.selectedClassroomId) {
      return;
    }

    state.saving = true;
    state.banner = null;
    state.conflicts = [];
    state.hasPendingRetry = false;
    state.activeCellEditor = null;
    state.pastePreview = null;
    const op = progress.begin(SAVE_SCOPE, { label: SAVE_LABEL, hold: true });
    render();

    try {
      const service = getService();
      const result = await service.saveScoreDrafts({
        classroomId: state.selectedClassroomId,
        rows: dirtyRows,
        assessmentsById: getAssessmentsById(),
        onProgress: op.onProgress,
      });
      // T09 conflict / partial conflict resolves normally but is never a success.
      if (result.ok) op.succeed();
      else op.fail({ code: 'score/version-conflict' });

      if (!mounted) {
        return;
      }

      if (result.savedRows.length > 0) {
        state.editState = reconcileSavedRows(state.editState, result.savedRows);
      }
      state.lastBatchSummary = result.batchResults;

      if (result.ok) {
        state.conflicts = [];
        state.hasPendingRetry = false;
        state.banner = {
          variant: 'success',
          message: `บันทึกคะแนนสำเร็จ ${result.savedCount} คน (บันทึกเฉพาะช่องที่เปลี่ยน) — นักเรียนเห็นคะแนนนี้ทันทีเมื่อเปิดระบบตรวจคะแนน`,
        };
      } else {
        state.conflicts = result.conflicts;
        state.hasPendingRetry = false;
        const partialNote =
          result.savedCount > 0 ? `บันทึกชุดที่ไม่ชนแล้ว ${result.savedCount} คน · ` : '';
        state.banner = {
          variant: 'error',
          message: `${partialNote}พบเวอร์ชันชนจากหน้าต่างอื่น ${result.conflicts.length} คน กรุณาเปรียบเทียบและใช้ค่าล่าสุดจากเซิร์ฟเวอร์`,
          outcome: progress.outcome(SAVE_SCOPE),
        };
      }
    } catch (error) {
      op.fail(error);
      if (!mounted) {
        return;
      }
      const mapped = mapScoreServiceError(error);
      if (mapped.partialResult?.savedRows?.length > 0) {
        state.editState = reconcileSavedRows(state.editState, mapped.partialResult.savedRows);
      }
      if (mapped.partialResult?.conflicts?.length > 0) {
        state.conflicts = mapped.partialResult.conflicts;
      }
      state.lastBatchSummary = mapped.partialResult?.batchResults || null;
      state.hasPendingRetry = mapped.recoverable && getDirtySummary(state.editState).isDirty;
      const partialPrefix =
        mapped.partialResult?.savedCount > 0
          ? `บันทึกสำเร็จบางส่วน ${mapped.partialResult.savedCount} คน แต่เกิดข้อผิดพลาดในชุดถัดไป: `
          : '';
      state.banner = {
        variant: 'error',
        message: `${partialPrefix}${mapped.message}`,
        outcome: progress.outcome(SAVE_SCOPE),
      };
    } finally {
      // PRG-04: always release the existing busy guard; render only while mounted.
      state.saving = false;
      if (mounted) {
        syncBeforeUnloadListener();
        render({
          focusSelector: state.conflicts.length > 0 ? '#conflict-panel-heading' : null,
        });
      }
    }
  }

  function handleResolveConflictWithServer(studentId) {
    const matched = state.conflicts.find((c) => c.studentId === studentId);
    if (!matched) {
      return;
    }
    const serverDraft = matched.serverDraft || {
      studentId,
      classroomId: state.selectedClassroomId,
      version: matched.serverVersion || 0,
      scores: {},
      gradeConfirmation: null,
    };
    state.editState = applyServerDraftsForStudents(state.editState, [serverDraft]);
    state.conflicts = state.conflicts.filter((c) => c.studentId !== studentId);
    state.banner = {
      variant: 'info',
      message: `อัปเดตแถว ${studentId} เป็นค่าล่าสุดจากเซิร์ฟเวอร์ (v${serverDraft.version}) แล้ว`,
    };
    syncBeforeUnloadListener();
    render();
  }

  function handleResolveAllConflictsWithServer() {
    if (state.conflicts.length === 0) {
      return;
    }
    const serverDrafts = state.conflicts.map(
      (c) =>
        c.serverDraft || {
          studentId: c.studentId,
          classroomId: state.selectedClassroomId,
          version: c.serverVersion || 0,
          scores: {},
          gradeConfirmation: null,
        }
    );
    const resolvedCount = serverDrafts.length;
    state.editState = applyServerDraftsForStudents(state.editState, serverDrafts);
    state.conflicts = [];
    state.banner = {
      variant: 'info',
      message: `อัปเดตแถวที่เวอร์ชันชนทั้ง ${resolvedCount} คนเป็นค่าล่าสุดจากเซิร์ฟเวอร์แล้ว (แถวอื่นที่ยังไม่บันทึกยังคงอยู่)`,
    };
    syncBeforeUnloadListener();
    render();
  }

  async function handleConfirmGrades(studentIds, confirmed) {
    if (state.confirmingGrades || state.saving || studentIds.length === 0) return;
    if (hasUnsavedChanges()) {
      state.gradeBanner = { variant: 'error', message: 'กรุณาบันทึกหรือยกเลิกคะแนนที่แก้ไขก่อนยืนยันเกรด' };
      render();
      return;
    }
    state.confirmingGrades = true;
    state.gradeBanner = null;
    const op = progress.begin(GRADE_SCOPE, { label: GRADE_LABEL });
    render();
    try {
      const result = await getService().confirmGrades({ studentIds, confirmed });
      op.succeed();
      state.gradeSelected = new Set();
      state.gradeBanner = {
        variant: 'success',
        message: confirmed
          ? `ยืนยันเกรดแล้ว ${result.affected} คน (เซิร์ฟเวอร์คำนวณเกรดจากคะแนนที่บันทึกไว้ หากแก้คะแนนภายหลัง การยืนยันจะถูกล้างอัตโนมัติ)`
          : `ยกเลิกการยืนยันเกรดแล้ว ${result.affected} คน`,
      };
      await loadRoomData(state.selectedClassroomId, { preserveBanner: true });
    } catch (error) {
      op.fail(error);
      state.gradeBanner = { variant: 'error', message: mapScoreServiceError(error).message };
    } finally {
      state.confirmingGrades = false;
      if (mounted) render();
    }
  }

  function buildGradePanel() {
    const card = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'grade-panel-heading', 'data-role': 'grade-confirm-panel' },
    });
    card.append(
      createEl('h2', {
        className: 'app-section-title mb-1',
        text: 'ยืนยันเกรดของห้องนี้',
        attrs: { id: 'grade-panel-heading' },
      }),
      createEl('p', {
        className: 'app-muted small mb-3',
        text: 'เกรดคำนวณจากคะแนนที่บันทึกแล้วตามเกณฑ์ที่ยืนยัน ระบบยืนยันได้เฉพาะคนที่คะแนนครบ เมื่อแก้คะแนนหรือโครงสร้างภายหลัง การยืนยันจะถูกล้างให้ยืนยันใหม่ นักเรียนไม่เห็นเกรดในหน้าตรวจคะแนน',
      })
    );
    if (state.gradeBanner) {
      card.append(
        createEl('div', {
          className: `app-alert app-alert--${state.gradeBanner.variant === 'error' ? 'error' : 'success'} mb-3`,
          text: state.gradeBanner.message,
          attrs: { role: state.gradeBanner.variant === 'error' ? 'alert' : 'status', 'data-role': 'grade-banner' },
        })
      );
    }
    if (state.gradingPolicy?.confirmed !== true) {
      card.append(
        createEl('div', {
          className: 'app-alert app-alert--warning mb-0',
          text: 'ยังยืนยันเกรดไม่ได้ เพราะยังไม่ได้ยืนยันเกณฑ์ตัดเกรดของรายวิชานี้ (หน้าโครงสร้างบทเรียนและเกณฑ์คะแนน)',
        })
      );
      return card;
    }

    const rows = buildGradeRows({
      students: state.students,
      editState: state.editState,
      assessments: state.assessments,
      chapters: state.chapters,
      course: state.course,
      policy: state.gradingPolicy,
    });
    const readyIds = rows.filter((row) => row.ready).map((row) => row.studentId);
    const confirmedIds = rows.filter((row) => row.confirmedGrade !== null).map((row) => row.studentId);
    const busy = state.confirmingGrades || state.saving || state.loading;
    const dirty = hasUnsavedChanges();

    const summary = createEl('p', { className: 'mb-2', attrs: { 'data-role': 'grade-summary' } });
    summary.textContent = `พร้อมยืนยัน ${readyIds.length} คน · ยืนยันแล้ว ${confirmedIds.length} คน · ทั้งหมด ${rows.length} คน`;
    card.append(summary);

    const actions = createEl('div', { className: 'app-actions mt-0 mb-3' });
    const selectedReady = [...state.gradeSelected].filter((id) => readyIds.includes(id));
    const selectedConfirmed = [...state.gradeSelected].filter((id) => confirmedIds.includes(id));
    const makeButton = (text, className, ids, confirmed, action) => {
      const button = createEl('button', {
        className,
        text,
        attrs: {
          type: 'button',
          'data-action': action,
          ...(busy || dirty || ids.length === 0 ? { disabled: 'disabled' } : {}),
        },
      });
      button.addEventListener('click', () => handleConfirmGrades(ids, confirmed));
      return button;
    };
    actions.append(
      makeButton(`ยืนยันเกรดทุกคนที่พร้อม (${readyIds.length})`, 'app-btn app-btn--primary', readyIds, true, 'confirm-room-grades'),
      makeButton(`ยืนยันเกรดที่เลือก (${selectedReady.length})`, 'app-btn app-btn--secondary', selectedReady, true, 'confirm-selected-grades'),
      makeButton(`ยกเลิกการยืนยันที่เลือก (${selectedConfirmed.length})`, 'app-btn app-btn--secondary', selectedConfirmed, false, 'revoke-selected-grades')
    );
    card.append(actions);
    if (dirty) {
      card.append(
        createEl('p', { className: 'app-field-help mb-3', text: 'มีคะแนนที่ยังไม่บันทึก กรุณาบันทึกก่อนยืนยันเกรด' })
      );
    }
    if (state.confirmingGrades) {
      const bar = progress.bar(GRADE_SCOPE, { label: GRADE_LABEL });
      bar.classList.add('mb-3');
      card.append(bar);
    }

    const wrap = createEl('div', { className: 'table-scroll-x' });
    const table = createEl('table', { className: 'app-table', attrs: { 'data-role': 'grade-table' } });
    const head = createEl('thead');
    const headRow = createEl('tr');
    for (const h of ['เลือก', 'เลขที่', 'รหัส', 'ชื่อ-นามสกุล', 'คะแนนรวม', 'เกรดที่คำนวณ', 'สถานะ', 'เกรดที่ยืนยัน']) {
      headRow.append(createEl('th', { text: h, attrs: { scope: 'col' } }));
    }
    head.append(headRow);
    table.append(head);
    const body = createEl('tbody');
    for (const row of rows) {
      const tr = createEl('tr', { attrs: { 'data-grade-row': row.studentId } });
      const pickCell = createEl('td');
      const pick = createEl('input', {
        attrs: {
          type: 'checkbox',
          'aria-label': `เลือก ${row.studentId}`,
          ...(state.gradeSelected.has(row.studentId) ? { checked: 'checked' } : {}),
          ...(busy ? { disabled: 'disabled' } : {}),
        },
      });
      pick.addEventListener('change', () => {
        if (pick.checked) state.gradeSelected.add(row.studentId);
        else state.gradeSelected.delete(row.studentId);
        render();
      });
      pickCell.append(pick);
      tr.append(
        pickCell,
        createEl('td', { className: 'app-num', text: String(row.number ?? '') }),
        createEl('td', { className: 'app-num', text: row.studentId }),
        createEl('td', { text: row.fullName || '' }),
        createEl('td', { className: 'text-end app-num', text: row.effectiveScore === null ? '—' : formatScoreDisplay(row.effectiveScore) }),
        createEl('td', { className: 'text-center fw-semibold', text: row.proposedGrade ?? '—' }),
        createEl('td', { text: row.statusText }),
        createEl('td', {
          className: 'text-center fw-semibold',
          text: row.confirmedGrade ?? 'ยังไม่ยืนยัน',
        })
      );
      body.append(tr);
    }
    table.append(body);
    wrap.append(table);
    card.append(wrap);
    return card;
  }

  function render({ focusSelector = null, selectionRange = null } = {}) {
    if (!rootContainer || !mounted) {
      return;
    }

    const fragment = document.createDocumentFragment();
    const dirtySummary = getDirtySummary(state.editState);
    const hasPendingTyped = state.pendingTypedKeys.size > 0;
    const actionState = getScoreEntryActionState({
      dirtySummary: hasPendingTyped && !dirtySummary.isDirty
        ? { ...dirtySummary, isDirty: true, dirtyCellCount: state.pendingTypedKeys.size, dirtyRowCount: Math.max(1, dirtySummary.dirtyRowCount) }
        : dirtySummary,
      invalidCellCount: state.invalidCells.size,
      saving: state.saving,
      loading: state.loading,
      hasConflicts: state.conflicts.length > 0,
      hasPendingRetry: state.hasPendingRetry,
    });

    // Header card & toolbar
    const headerCard = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'page-heading' },
    });

    const headerTop = createEl('div', { className: 'app-section-header' });
    const titleBox = createEl('div');
    const courseLabel = state.course
      ? `${state.course.title} (${state.course.subjectCode || '—'}) · ปีการศึกษา ${state.course.academicYear}/${state.course.term}`
      : 'บันทึกคะแนนรายวิชา';

    const eyebrow = createEl('span', { className: 'kt-eyebrow teacher-page-eyebrow' });
    eyebrow.append(createIcon('table-cells', { className: 'teacher-page-eyebrow-icon' }), document.createTextNode('SCORE WORKBENCH'));
    titleBox.append(
      eyebrow,
      createEl('h1', {
        className: 'app-page-title',
        text: 'บันทึกคะแนน',
        attrs: { id: 'page-heading' },
      }),
      createEl('p', { className: 'app-muted mb-0', text: courseLabel })
    );

    const statusBadge = createEl('span', {
      className: `status-badge status-badge--${actionState.statusVariant}`,
      text: actionState.statusText,
      attrs: { 'data-role': 'dirty-status-badge' },
    });
    headerTop.append(titleBox, statusBadge);
    headerCard.append(headerTop);

    // Filter controls
    if (!state.loading && !state.loadError && state.classrooms.length > 0) {
      const filterBar = createEl('div', { className: 'score-filter-bar' });

      // Room select
      const roomField = createEl('div', { className: 'app-field' });
      roomField.append(
        createEl('label', { className: 'app-label', text: 'ห้องเรียน', attrs: { for: 'score-room-select' } })
      );
      const roomSelect = createEl('select', {
        className: 'form-select app-input',
        attrs: {
          id: 'score-room-select',
          'data-filter': 'classroom',
          ...(state.saving ? { disabled: 'disabled' } : {}),
        },
      });
      for (const room of state.classrooms) {
        const opt = createEl('option', { text: room.name, attrs: { value: room.id } });
        if (room.id === state.selectedClassroomId) {
          opt.selected = true;
        }
        roomSelect.append(opt);
      }
      roomSelect.addEventListener('change', () => {
        const chosen = roomSelect.value;
        // Visually revert dropdown until confirmed if dirty
        if (hasUnsavedChanges()) {
          roomSelect.value = state.selectedClassroomId;
        }
        requestRoomChange(chosen);
      });
      roomField.append(roomSelect);

      // Chapter filter
      const chapterField = createEl('div', { className: 'app-field' });
      chapterField.append(
        createEl('label', { className: 'app-label', text: 'บทเรียน', attrs: { for: 'score-chapter-select' } })
      );
      const chapterSelect = createEl('select', {
        className: 'form-select app-input',
        attrs: { id: 'score-chapter-select', 'data-filter': 'chapter' },
      });
      chapterSelect.append(createEl('option', { text: 'ทุกบทเรียนและข้อสอบ', attrs: { value: 'all' } }));
      for (const ch of state.chapters.filter((c) => c.active !== false)) {
        const opt = createEl('option', { text: ch.title, attrs: { value: ch.id } });
        if (state.filters.chapterId === ch.id) {
          opt.selected = true;
        }
        chapterSelect.append(opt);
      }
      const examOpt = createEl('option', {
        text: 'สอบกลางภาค / ปลายภาค',
        attrs: { value: COURSE_EXAM_CHAPTER_KEY },
      });
      if (state.filters.chapterId === COURSE_EXAM_CHAPTER_KEY) {
        examOpt.selected = true;
      }
      chapterSelect.append(examOpt);
      chapterSelect.addEventListener('change', () => {
        state.filters.chapterId = chapterSelect.value;
        render();
      });
      chapterField.append(chapterSelect);

      // Category filter
      const catField = createEl('div', { className: 'app-field' });
      catField.append(
        createEl('label', { className: 'app-label', text: 'ประเภท', attrs: { for: 'score-category-select' } })
      );
      const catSelect = createEl('select', {
        className: 'form-select app-input',
        attrs: { id: 'score-category-select', 'data-filter': 'category' },
      });
      const catOptions = [
        ['all', 'ทุกประเภท'],
        ['work', 'งานเก็บ'],
        ['quiz', 'สอบย่อย'],
        ['midterm', 'สอบกลางภาค'],
        ['final', 'สอบปลายภาค'],
      ];
      for (const [val, label] of catOptions) {
        const opt = createEl('option', { text: label, attrs: { value: val } });
        if (state.filters.category === val) {
          opt.selected = true;
        }
        catSelect.append(opt);
      }
      catSelect.addEventListener('change', () => {
        state.filters.category = catSelect.value;
        render();
      });
      catField.append(catSelect);

      // Search box
      const searchField = createEl('div', { className: 'app-field' });
      searchField.append(
        createEl('label', { className: 'app-label', text: 'ค้นหานักเรียน', attrs: { for: 'score-student-search' } })
      );
      const searchInput = createEl('input', {
        className: 'form-control app-input',
        attrs: {
          id: 'score-student-search',
          type: 'search',
          placeholder: 'ชื่อ รหัส หรือเลขที่...',
          'data-filter': 'search',
        },
      });
      searchInput.value = state.filters.search;
      searchInput.addEventListener('input', () => {
        const selStart = searchInput.selectionStart;
        const selEnd = searchInput.selectionEnd;
        if (searchInput.value !== state.filters.search) {
          state.bulkSelectedStudentIds.clear();
          state.bulkForm.error = null;
        }
        state.filters.search = searchInput.value;
        render({ focusSelector: '#score-student-search', selectionRange: [selStart, selEnd] });
      });
      searchField.append(searchInput);

      filterBar.append(roomField, chapterField, catField, searchField);
      headerCard.append(filterBar);

      // Primary action toolbar
      const toolbar = createEl('div', { className: 'app-actions score-toolbar' });
      const bulkToggleBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: state.bulkPanelOpen ? 'ซ่อนแถบกรอกแบบกลุ่ม' : 'กรอกแบบกลุ่ม (Bulk)',
        attrs: {
          type: 'button',
          'data-action': 'toggle-bulk',
          'aria-expanded': String(state.bulkPanelOpen),
        },
      });
      bulkToggleBtn.addEventListener('click', () => {
        state.bulkPanelOpen = !state.bulkPanelOpen;
        if (!state.bulkPanelOpen) {
          state.bulkSelectedStudentIds.clear();
          state.bulkForm.error = null;
        }
        render({ focusSelector: '[data-action="toggle-bulk"]' });
      });

      const undoBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: dirtySummary.undoDepth > 0 ? `ย้อนกลับ (${dirtySummary.undoDepth})` : 'ย้อนกลับ',
        attrs: {
          type: 'button',
          'data-action': 'undo-edit',
          ...(actionState.canUndo ? {} : { disabled: 'disabled' }),
        },
      });
      undoBtn.addEventListener('click', handleUndo);

      const discardBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ยกเลิกการแก้ไข',
        attrs: {
          type: 'button',
          'data-action': 'discard-edits',
          ...(actionState.canDiscard ? {} : { disabled: 'disabled' }),
        },
      });
      discardBtn.addEventListener('click', requestDiscardAll);

      const saveBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        attrs: {
          type: 'button',
          'data-action': 'save-drafts',
          ...(actionState.canSave ? {} : { disabled: 'disabled', 'aria-disabled': 'true' }),
        },
      });
      saveBtn.append(
        createIcon('floppy-disk'),
        createEl('span', { text: actionState.saveButtonLabel, attrs: { 'data-role': 'save-drafts-label' } })
      );
      saveBtn.addEventListener('click', handleSaveDrafts);

      toolbar.append(saveBtn, undoBtn, discardBtn, bulkToggleBtn);
      headerCard.append(toolbar);
    }

    // Inline alerts
    if (state.banner) {
      const alertBox = createEl('div', {
        className: `app-alert app-alert--${state.banner.variant}`,
        attrs: { role: state.banner.variant === 'error' ? 'alert' : 'status', 'data-role': 'score-banner' },
      });
      alertBox.append(createEl('p', { className: 'mb-0', text: state.banner.message }));
      if (state.banner.outcome) {
        alertBox.append(
          createEl('p', { className: 'small mb-0 mt-1', text: state.banner.outcome, attrs: { 'data-role': 'progress-outcome' } })
        );
      }
      headerCard.append(alertBox);
    }

    const invalidAlert = createEl('div', {
      className: `app-alert app-alert--error${state.invalidCells.size > 0 ? '' : ' d-none'}`,
      attrs: { role: 'alert', 'data-role': 'invalid-cells-alert' },
    });
    if (state.invalidCells.size > 0) {
      const firstInvalid = [...state.invalidCells.values()][0];
      invalidAlert.textContent = `พบช่องคะแนนไม่ถูกต้อง ${state.invalidCells.size} ช่อง — เช่น ${firstInvalid.studentName} (${firstInvalid.assessmentTitle}): ${firstInvalid.error}`;
    }
    headerCard.append(invalidAlert);

    // Inline confirmation alertdialog (room switch / discard / navigate away)
    if (state.confirmDialog) {
      const dlg = createEl('div', {
        className: 'app-alert app-alert--warning',
        attrs: { role: 'alertdialog', 'aria-labelledby': 'confirm-dialog-title', 'data-role': 'inline-confirm-dialog' },
      });
      dlg.append(
        createEl('h3', {
          className: 'app-subsection-title mb-2',
          text: state.confirmDialog.title,
          attrs: { id: 'confirm-dialog-title', tabindex: '-1' },
        }),
        createEl('p', { className: 'mb-3', text: state.confirmDialog.message })
      );
      const dlgActions = createEl('div', { className: 'app-actions mt-0' });
      const confirmBtn = createEl('button', {
        className: 'app-btn app-btn--danger',
        text: state.confirmDialog.confirmLabel,
        attrs: { type: 'button', 'data-action': 'confirm-inline-dialog' },
      });
      confirmBtn.addEventListener('click', () => state.confirmDialog?.onConfirm());
      const cancelBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: state.confirmDialog.cancelLabel,
        attrs: { type: 'button', 'data-action': 'cancel-inline-dialog' },
      });
      cancelBtn.addEventListener('click', () => {
        state.confirmDialog = null;
        render();
      });
      dlgActions.append(confirmBtn, cancelBtn);
      dlg.append(dlgActions);
      headerCard.append(dlg);
    }

    // Conflict comparison panel (T09 — D015 Option a)
    if (state.conflicts.length > 0) {
      const conflictItems = buildConflictComparisonViewModel({
        conflicts: state.conflicts,
        studentsById: getStudentsById(),
        assessmentsById: getAssessmentsById(),
      });
      headerCard.append(
        buildConflictComparisonPanel({
          conflictItems,
          saving: state.saving,
          onUseServerRow: handleResolveConflictWithServer,
          onUseServerAll: handleResolveAllConflictsWithServer,
          onReloadRoom: () => loadRoomData(state.selectedClassroomId),
        })
      );
    }

    fragment.append(headerCard);

    // Loading / Error / Empty states
    if (state.loading) {
      const loadingCard = createEl('section', { className: 'app-card kt-content-loading-host' });
      loadingCard.append(
        createEl('p', { className: 'app-muted mb-2', text: LOAD_LABEL }),
        createEl('div', { className: 'app-skeleton-line app-skeleton-line--title mb-2' }),
        createEl('div', { className: 'app-skeleton-line mb-2' }),
        createEl('div', { className: 'app-skeleton-line app-skeleton-line--short' }),
        progress.overlay(LOAD_SCOPE, { label: LOAD_LABEL })
      );
      fragment.append(loadingCard);
      rootContainer.replaceChildren(fragment);
      return;
    }

    if (state.loadError) {
      const errorCard = createEl('section', { className: 'app-card' });
      errorCard.append(
        createEl('div', {
          className: 'app-alert app-alert--error mt-0',
          text: state.loadError,
          attrs: { role: 'alert' },
        })
      );
      const retryActions = createEl('div', { className: 'app-actions' });
      const retryBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        text: 'ลองโหลดใหม่อีกครั้ง',
        attrs: { type: 'button', 'data-action': 'retry-load' },
      });
      retryBtn.addEventListener('click', () => loadRoomData(state.selectedClassroomId));
      retryActions.append(retryBtn);
      errorCard.append(retryActions);
      fragment.append(errorCard);
      rootContainer.replaceChildren(fragment);
      return;
    }

    if (state.classrooms.length === 0) {
      const emptyRoom = createEl('section', { className: 'app-card' });
      const box = createEl('div', { className: 'app-empty-state mt-0' });
      box.append(
        createIcon('database', { className: 'teacher-empty-icon' }),
        createEl('h2', { className: 'app-section-title', text: 'ยังไม่มีห้องเรียนที่เปิดใช้งาน' }),
        createEl('p', {
          className: 'app-muted mb-3',
          text: 'กรุณาเพิ่มห้องเรียนและรายชื่อนักเรียนก่อนเริ่มบันทึกคะแนน',
        }),
        createEl('a', {
          className: 'app-btn app-btn--primary',
          text: 'ไปหน้าจัดการนักเรียน',
          attrs: { href: '#/teacher/students' },
        })
      );
      emptyRoom.append(box);
      fragment.append(emptyRoom);
      rootContainer.replaceChildren(fragment);
      return;
    }

    const activeAssessments = getActiveAssessments();
    if (activeAssessments.length === 0) {
      const emptyAsmt = createEl('section', { className: 'app-card' });
      const box = createEl('div', { className: 'app-empty-state mt-0' });
      box.append(
        createIcon('database', { className: 'teacher-empty-icon' }),
        createEl('h2', { className: 'app-section-title', text: 'ยังไม่มีรายการประเมินที่เปิดใช้งาน' }),
        createEl('p', {
          className: 'app-muted mb-3',
          text: 'กรุณาสร้างบทเรียนและรายการประเมินก่อนเริ่มกรอกคะแนน',
        }),
        createEl('a', {
          className: 'app-btn app-btn--primary',
          text: 'ไปหน้าโครงสร้างบทเรียนและเกณฑ์คะแนน',
          attrs: { href: '#/teacher/assessments' },
        })
      );
      emptyAsmt.append(box);
      fragment.append(emptyAsmt);
      rootContainer.replaceChildren(fragment);
      return;
    }

    const visibleAssessments = getVisibleAssessments();
    const visibleStudents = getVisibleStudents();
    const showBulkControls = state.bulkPanelOpen && visibleAssessments.length > 0;

    // Main workspace card
    const gridCard = createEl('section', { className: 'app-card' });

    // Bulk entry collapsible panel
    if (showBulkControls) {
      const bulkPanel = createEl('div', {
        className: 'app-form-panel mt-0 mb-4',
        attrs: { 'data-role': 'bulk-entry-panel' },
      });
      bulkPanel.append(
        createEl('h2', {
          className: 'app-subsection-title',
          text: 'กรอกคะแนนหรือสถานะแบบกลุ่ม',
        })
      );
      if (state.bulkForm.error) {
        bulkPanel.append(
          createEl('div', {
            className: 'app-alert app-alert--error mb-3',
            text: state.bulkForm.error,
            attrs: { role: 'alert' },
          })
        );
      }

      const bulkForm = createEl('form', {
        className: 'score-bulk-grid',
        attrs: { novalidate: 'novalidate' },
      });

      const selectionActions = createEl('div', { className: 'app-actions score-bulk-selection mt-0 mb-3' });
      const selectionDisabled = state.saving || visibleStudents.length === 0;
      const selectVisibleBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'เลือกทุกคนที่แสดง',
        attrs: { type: 'button', ...(selectionDisabled ? { disabled: 'disabled' } : {}) },
      });
      selectVisibleBtn.addEventListener('click', () => {
        state.bulkSelectedStudentIds = new Set(visibleStudents.map((student) => student.studentId));
        syncBulkSelection(visibleStudents);
      });
      const clearSelectionBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ล้างการเลือก',
        attrs: { type: 'button', ...(selectionDisabled ? { disabled: 'disabled' } : {}) },
      });
      clearSelectionBtn.addEventListener('click', () => {
        state.bulkSelectedStudentIds.clear();
        syncBulkSelection(visibleStudents);
      });
      selectionActions.append(
        selectVisibleBtn,
        clearSelectionBtn,
        createEl('span', {
          className: 'app-muted',
          attrs: { id: 'bulk-selection-count', role: 'status' },
        })
      );
      bulkPanel.append(selectionActions);

      // Assessment select
      const asmtField = createEl('div', { className: 'app-field' });
      asmtField.append(
        createEl('label', { className: 'app-label', text: 'รายการประเมิน', attrs: { for: 'bulk-assessment' } })
      );
      const asmtSelect = createEl('select', {
        className: 'form-select app-input',
        attrs: { id: 'bulk-assessment', name: 'assessmentId' },
      });
      for (const item of visibleAssessments) {
        const opt = createEl('option', {
          text: `${item.title} (เต็ม ${formatScoreDisplay(item.rawMax)})`,
          attrs: { value: item.id },
        });
        if (item.id === state.bulkForm.assessmentId) {
          opt.selected = true;
        }
        asmtSelect.append(opt);
      }
      if (!visibleAssessments.some((a) => a.id === state.bulkForm.assessmentId)) {
        state.bulkForm.assessmentId = visibleAssessments[0].id;
        asmtSelect.value = visibleAssessments[0].id;
      }
      asmtSelect.addEventListener('change', () => {
        state.bulkForm.assessmentId = asmtSelect.value;
      });
      asmtField.append(asmtSelect);

      // Mode select
      const modeField = createEl('div', { className: 'app-field' });
      modeField.append(
        createEl('label', { className: 'app-label', text: 'รูปแบบการกรอก', attrs: { for: 'bulk-mode' } })
      );
      const modeSelect = createEl('select', {
        className: 'form-select app-input',
        attrs: { id: 'bulk-mode', name: 'mode' },
      });
      modeSelect.append(
        createEl('option', { text: 'กำหนดคะแนนเท่ากัน', attrs: { value: 'score' } }),
        createEl('option', { text: 'กำหนดสถานะเท่ากัน', attrs: { value: 'status' } })
      );
      modeSelect.value = state.bulkForm.mode;
      modeSelect.addEventListener('change', () => {
        state.bulkForm.mode = modeSelect.value;
        state.bulkForm.error = null;
        render();
      });
      modeField.append(modeSelect);

      // Value input (score or status)
      const valField = createEl('div', { className: 'app-field' });
      if (state.bulkForm.mode === 'score') {
        valField.append(
          createEl('label', { className: 'app-label', text: 'คะแนนดิบที่จะกรอก', attrs: { for: 'bulk-score-val' } })
        );
        const scoreInput = createEl('input', {
          className: 'form-control app-input app-num',
          attrs: {
            id: 'bulk-score-val',
            type: 'text',
            inputmode: 'decimal',
            placeholder: 'เช่น 0 หรือ 10',
          },
        });
        scoreInput.value = state.bulkForm.rawScoreInput;
        scoreInput.addEventListener('input', () => {
          state.bulkForm.rawScoreInput = scoreInput.value;
        });
        valField.append(scoreInput);
      } else {
        valField.append(
          createEl('label', { className: 'app-label', text: 'สถานะที่จะกำหนด', attrs: { for: 'bulk-status-val' } })
        );
        const statusSel = createEl('select', {
          className: 'form-select app-input',
          attrs: { id: 'bulk-status-val' },
        });
        for (const key of [
          SCORE_STATUS.PENDING,
          SCORE_STATUS.MISSING,
          SCORE_STATUS.ABSENT,
          SCORE_STATUS.EXEMPT,
          SCORE_STATUS.RESUBMITTED,
        ]) {
          const opt = createEl('option', {
            text: SCORE_STATUS_META[key].label,
            attrs: { value: key },
          });
          if (state.bulkForm.status === key) {
            opt.selected = true;
          }
          statusSel.append(opt);
        }
        statusSel.addEventListener('change', () => {
          state.bulkForm.status = statusSel.value;
        });
        valField.append(statusSel);
      }

      const targetField = createEl('div', { className: 'app-field' });
      targetField.append(
        createEl('label', { className: 'app-label', text: 'กลุ่มนักเรียน', attrs: { for: 'bulk-target' } })
      );
      const targetSelect = createEl('select', {
        className: 'form-select app-input',
        attrs: { id: 'bulk-target', 'aria-describedby': 'bulk-selection-count' },
      });
      targetSelect.append(
        createEl('option', { text: 'เฉพาะนักเรียนที่เลือก', attrs: { value: 'selected' } }),
        createEl('option', { text: 'นักเรียนทุกคนที่แสดง', attrs: { value: 'visible' } })
      );
      targetSelect.value = state.bulkForm.target;
      targetSelect.addEventListener('change', () => {
        state.bulkForm.target = targetSelect.value;
        syncBulkSelection(visibleStudents);
      });
      targetField.append(targetSelect);

      const policyField = createEl('div', { className: 'app-field' });
      policyField.append(
        createEl('label', { className: 'app-label', text: 'นโยบายการกรอก', attrs: { for: 'bulk-write-policy' } })
      );
      const policySelect = createEl('select', {
        className: 'form-select app-input',
        attrs: { id: 'bulk-write-policy' },
      });
      policySelect.append(
        createEl('option', { text: 'เฉพาะช่องที่ยังว่าง (รอประเมิน)', attrs: { value: 'empty_only' } }),
        createEl('option', { text: 'อนุญาตให้เขียนทับ', attrs: { value: 'overwrite' } })
      );
      policySelect.value = state.bulkForm.writePolicy;
      policySelect.addEventListener('change', () => {
        state.bulkForm.writePolicy = policySelect.value;
      });
      policyField.append(policySelect);

      const applyBulkBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        text: 'นำค่าไปใส่ตาราง',
        attrs: { type: 'submit', 'data-action': 'apply-bulk' },
      });

      bulkForm.append(asmtField, modeField, valField, targetField, policyField, applyBulkBtn);
      bulkForm.addEventListener('submit', handleApplyBulkEntry);
      bulkPanel.append(bulkForm);
      gridCard.append(bulkPanel);
    }

    // Paste Preview Dialog (when multi-cell TSV pasted)
    if (state.pastePreview) {
      gridCard.append(
        buildPastePreviewDialog({
          preview: state.pastePreview,
          onConfirm() {
            const preview = state.pastePreview;
            state.pastePreview = null;
            if (!preview?.canApply) {
              render();
              return;
            }
            state.editState = applyScoreEdits(
              state.editState,
              preview.edits.map((e) => ({
                studentId: e.studentId,
                assessmentId: e.assessmentId,
                nextEntry: e.nextEntry,
              })),
              { label: `วางคะแนน ${preview.changedCount} ช่อง` }
            );
            state.banner = {
              variant: 'info',
              message: `วางข้อมูลลงตารางแล้ว ${preview.changedCount} ช่อง (ยังไม่ได้บันทึก — กด "บันทึกคะแนน" เพื่อบันทึกลงระบบ)`,
            };
            syncBeforeUnloadListener();
            render();
          },
          onCancel() {
            state.pastePreview = null;
            render();
          },
        })
      );
    }

    // Cell Status & Note Editor Dialog
    if (state.activeCellEditor) {
      const { student, assessment } = state.activeCellEditor;
      const currentEntry = getEffectiveCellEntry(state.editState, student.studentId, assessment.id);
      gridCard.append(
        buildCellDetailEditorPanel({
          student,
          assessment,
          currentEntry,
          onApply(nextValues) {
            state.editState = applyScoreEdits(
              state.editState,
              [
                {
                  studentId: student.studentId,
                  assessmentId: assessment.id,
                  nextEntry: normalizeDraftEntry(nextValues),
                },
              ],
              { label: `ตั้งค่าสถานะ/หมายเหตุ ${student.studentId}` }
            );
            state.invalidCells.delete(`${student.studentId}::${assessment.id}`);
            state.activeCellEditor = null;
            syncBeforeUnloadListener();
            render();
          },
          onClose() {
            state.activeCellEditor = null;
            render();
          },
        })
      );
    }

    // Grid hint, counts & table height expand controls
    const roomObj = state.classrooms.find((r) => r.id === state.selectedClassroomId);
    const tableMetaBar = createEl('div', { className: 'score-table-meta-bar' });
    tableMetaBar.append(
      createEl('p', {
        className: 'app-result-count app-muted mb-0',
        text: `ห้อง ${roomObj?.name || '—'} · แสดงนักเรียน ${visibleStudents.length}/${state.students.length} คน · แสดงรายการประเมิน ${visibleAssessments.length}/${activeAssessments.length} รายการ · ปุ่ม Enter/Tab/ลูกศร เลื่อนช่อง, F2 แก้สถานะ/หมายเหตุ, วางหลายเซลล์จาก Excel ได้โดยตรง (ช่องว่าง = รอประเมิน, 0 = ได้ศูนย์คะแนน)`,
      })
    );
    if (visibleStudents.length > 0 && visibleAssessments.length > 0) {
      tableMetaBar.append(
        buildScoreTableExpandControl({
          activeRows: state.tableRowLimit,
          onChange: handleSelectTableRows,
        })
      );
    }
    gridCard.append(tableMetaBar);

    if (visibleStudents.length === 0) {
      gridCard.append(
        createEl('div', {
          className: 'app-empty-state',
          text:
            state.students.length === 0
              ? 'ยังไม่มีนักเรียนที่เปิดใช้งานในห้องเรียนนี้'
              : 'ไม่พบนักเรียนที่ตรงกับคำค้นหา',
        })
      );
    } else if (visibleAssessments.length === 0) {
      gridCard.append(
        createEl('div', {
          className: 'app-empty-state',
          text: 'ไม่พบรายการประเมินที่ตรงกับตัวกรองบทเรียน/ประเภทที่เลือก',
        })
      );
    } else {
      const tableEl = buildEditableScoreTable({
        visibleStudents,
        visibleAssessments,
        getEditState: () => state.editState,
        invalidCells: state.invalidCells,
        saving: state.saving,
        onBulkStudentChange: showBulkControls
          ? (studentId, checked) => {
            if (checked) {
              state.bulkSelectedStudentIds.add(studentId);
            } else {
              state.bulkSelectedStudentIds.delete(studentId);
            }
            syncBulkSelection(visibleStudents);
          }
          : null,
        getRowSummary: (student) =>
          buildScoreRowSummary({
            student,
            allActiveAssessments: activeAssessments,
            chapters: state.chapters,
            editState: state.editState,
            semesterMax: state.course?.semesterMax ?? null,
          }),
        onCommitCellText: handleCommitCellText,
        onInvalidCellText: handleInvalidCellText,
        onCellInputTyping: handleCellInputTyping,
        onOpenCellEditor({ student, assessment }) {
          state.pastePreview = null;
          state.activeCellEditor = { student, assessment };
          render({ focusSelector: '#cell-detail-heading' });
        },
        onMultiCellPaste({ text, startRowIndex, startColIndex }) {
          state.activeCellEditor = null;
          state.pastePreview = buildPastePreview({
            text,
            startRowIndex,
            startColIndex,
            visibleStudents,
            visibleAssessments,
            getCurrentEntry: (sid, aid) => getEffectiveCellEntry(state.editState, sid, aid),
          });
          render({ focusSelector: '#paste-preview-heading' });
        },
      });
      gridCard.append(tableEl);
    }

    // Footer action bar (mirrors top actions per UI_UX_SPECIFICATION §7, opaque sticky in Zone W)
    if (visibleStudents.length > 0 && visibleAssessments.length > 0) {
      const footerActions = createEl('div', {
        className: 'app-actions score-sticky-actions',
        attrs: { 'data-role': 'score-sticky-actions' },
      });
      const footerSave = createEl('button', {
        className: 'app-btn app-btn--luxury',
        attrs: {
          type: 'button',
          'data-action': 'save-drafts',
          ...(actionState.canSave ? {} : { disabled: 'disabled', 'aria-disabled': 'true' }),
        },
      });
      footerSave.append(
        createIcon('floppy-disk'),
        createEl('span', { text: actionState.saveButtonLabel, attrs: { 'data-role': 'save-drafts-label' } })
      );
      footerSave.addEventListener('click', handleSaveDrafts);

      const footerDiscard = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ยกเลิกการแก้ไข',
        attrs: {
          type: 'button',
          'data-action': 'discard-edits',
          ...(actionState.canDiscard ? {} : { disabled: 'disabled' }),
        },
      });
      footerDiscard.addEventListener('click', requestDiscardAll);

      if (state.saving) {
        // Overlay C: solid Zone W bar inside the sticky save bar (visible wherever the grid is scrolled).
        footerActions.append(progress.bar(SAVE_SCOPE, { label: SAVE_LABEL }));
      }
      footerActions.append(footerDiscard, footerSave);
      gridCard.append(footerActions);
    } else if (state.saving) {
      headerCard.append(progress.bar(SAVE_SCOPE, { label: SAVE_LABEL }));
    }

    fragment.append(gridCard);
    if (state.course && state.students.length > 0) {
      fragment.append(buildGradePanel());
    }
    rootContainer.replaceChildren(fragment);
    syncScoreTableHeight();
    if (!rootContainer.isConnected) {
      scheduleScoreTableHeightSync();
    }

    if (showBulkControls) {
      syncBulkSelection(visibleStudents);
    }

    if (focusSelector) {
      const focusTarget = rootContainer.querySelector(focusSelector);
      if (focusTarget && typeof focusTarget.focus === 'function') {
        focusTarget.focus();
        if (
          selectionRange &&
          typeof focusTarget.setSelectionRange === 'function' &&
          selectionRange[0] !== null &&
          selectionRange[1] !== null
        ) {
          focusTarget.setSelectionRange(selectionRange[0], selectionRange[1]);
        }
      }
    }
  }

  function mount(authState) {
    mounted = true;
    progress.attach();
    rootContainer = createEl('div', { className: 'app-page-stack' });
    const nextCourseId = authState?.courseId || null;
    const nextTeacherUid = authState?.uid || null;
    const contextChanged =
      nextCourseId !== activeCourseId || nextTeacherUid !== activeTeacherUid;

    if (contextChanged) {
      state = createInitialState();
      activeCourseId = nextCourseId;
      activeTeacherUid = nextTeacherUid;
      loadRoomData(null);
    } else if (!state.course && !state.loading) {
      state.tableRowLimit = getStoredScoreTableRows();
      loadRoomData(state.selectedClassroomId);
    } else {
      state.tableRowLimit = getStoredScoreTableRows();
      render();
    }

    syncResizeListener(true);
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (mounted) {
          syncScoreTableHeight();
        }
      });
    }
    syncBeforeUnloadListener();
    return rootContainer;
  }

  function unmount() {
    mounted = false;
    progress.detach();
    syncResizeListener(false);
    syncBeforeUnloadListener();
  }

  return {
    mount,
    unmount,
    hasUnsavedChanges,
    requestLeaveConfirmation,
  };
}
