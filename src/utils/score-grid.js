import {
  NULL_SCORE_STATUSES,
  SCORE_STATUS,
  normalizeDecimalNoise,
  validateScoreEntry,
} from './score-calculator.js';

export const MAX_NOTE_LENGTH = 200;
export const MAX_UNDO_STEPS = 50;

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const NON_NEGATIVE_DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;
const NULL_STATUS_SET = new Set(NULL_SCORE_STATUSES);

export const SCORE_STATUS_META = Object.freeze({
  [SCORE_STATUS.GRADED]: Object.freeze({
    value: SCORE_STATUS.GRADED,
    label: 'ประเมินแล้ว',
    shortLabel: 'ให้คะแนน',
    badgeClass: 'status-badge--success',
  }),
  [SCORE_STATUS.PENDING]: Object.freeze({
    value: SCORE_STATUS.PENDING,
    label: 'รอประเมิน',
    shortLabel: 'รอตรวจ',
    badgeClass: 'status-badge--info',
  }),
  [SCORE_STATUS.MISSING]: Object.freeze({
    value: SCORE_STATUS.MISSING,
    label: 'ค้างส่ง',
    shortLabel: 'ค้างส่ง',
    badgeClass: 'status-badge--error',
  }),
  [SCORE_STATUS.ABSENT]: Object.freeze({
    value: SCORE_STATUS.ABSENT,
    label: 'ขาดสอบ',
    shortLabel: 'ขาดสอบ',
    badgeClass: 'status-badge--error',
  }),
  [SCORE_STATUS.EXEMPT]: Object.freeze({
    value: SCORE_STATUS.EXEMPT,
    label: 'ยกเว้น',
    shortLabel: 'ยกเว้น',
    badgeClass: 'status-badge--info',
  }),
  [SCORE_STATUS.RESUBMITTED]: Object.freeze({
    value: SCORE_STATUS.RESUBMITTED,
    label: 'ส่งแก้ / รอตรวจใหม่',
    shortLabel: 'ส่งแก้',
    badgeClass: 'status-badge--warning',
  }),
});

const STATUS_TOKEN_MAP = Object.freeze({
  pending: SCORE_STATUS.PENDING,
  'รอประเมิน': SCORE_STATUS.PENDING,
  '—': SCORE_STATUS.PENDING,
  missing: SCORE_STATUS.MISSING,
  'ค้างส่ง': SCORE_STATUS.MISSING,
  absent: SCORE_STATUS.ABSENT,
  'ขาดสอบ': SCORE_STATUS.ABSENT,
  exempt: SCORE_STATUS.EXEMPT,
  'ยกเว้น': SCORE_STATUS.EXEMPT,
  resubmitted: SCORE_STATUS.RESUBMITTED,
  'ส่งแก้': SCORE_STATUS.RESUBMITTED,
  'ส่งแก้ / รอตรวจใหม่': SCORE_STATUS.RESUBMITTED,
});

function cleanOptionalNote(raw) {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.trim();
}

export function validateCellNote(rawText, label = 'หมายเหตุ') {
  if (rawText === null || rawText === undefined || rawText === '') {
    return { valid: true, value: '', error: null };
  }
  if (typeof rawText !== 'string') {
    return { valid: false, value: null, error: `${label}ต้องเป็นข้อความ` };
  }
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return { valid: true, value: '', error: null };
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    return { valid: false, value: null, error: `${label}มีอักขระควบคุมที่ไม่อนุญาต` };
  }
  if (trimmed.length > MAX_NOTE_LENGTH) {
    return {
      valid: false,
      value: null,
      error: `${label}ต้องไม่เกิน ${MAX_NOTE_LENGTH} ตัวอักษร`,
    };
  }
  return { valid: true, value: trimmed, error: null };
}

export function normalizeDraftEntry(entry) {
  if (!entry || typeof entry !== 'object') {
    return {
      rawScore: null,
      status: SCORE_STATUS.PENDING,
      publicNote: '',
      privateNote: '',
    };
  }

  const publicNote = cleanOptionalNote(entry.publicNote);
  // Map any unclassified legacy `note` strictly to privateNote so it never leaks to students.
  const privateNote =
    cleanOptionalNote(entry.privateNote) ||
    (entry.privateNote === undefined ? cleanOptionalNote(entry.note) : '');

  const rawStatus = typeof entry.status === 'string' ? entry.status.trim() : SCORE_STATUS.PENDING;
  if (rawStatus === SCORE_STATUS.GRADED && typeof entry.rawScore === 'number' && Number.isFinite(entry.rawScore)) {
    const cleanRaw = Object.is(entry.rawScore, -0) ? 0 : normalizeDecimalNoise(entry.rawScore);
    return {
      rawScore: cleanRaw,
      status: SCORE_STATUS.GRADED,
      publicNote,
      privateNote,
    };
  }

  const safeStatus = NULL_STATUS_SET.has(rawStatus) ? rawStatus : SCORE_STATUS.PENDING;
  return {
    rawScore: null,
    status: safeStatus,
    publicNote,
    privateNote,
  };
}

export function serializeDraftEntry(entry) {
  const normalized = normalizeDraftEntry(entry);
  const serialized = {
    rawScore: normalized.rawScore,
    status: normalized.status,
  };
  if (normalized.publicNote) {
    serialized.publicNote = normalized.publicNote;
  }
  if (normalized.privateNote) {
    serialized.privateNote = normalized.privateNote;
  }
  return serialized;
}

export function areScoreEntriesEqual(a, b) {
  const na = normalizeDraftEntry(a);
  const nb = normalizeDraftEntry(b);
  return (
    na.status === nb.status &&
    na.rawScore === nb.rawScore &&
    na.publicNote === nb.publicNote &&
    na.privateNote === nb.privateNote
  );
}

export function formatScoreCellInputValue(entry) {
  const normalized = normalizeDraftEntry(entry);
  if (normalized.status === SCORE_STATUS.GRADED && normalized.rawScore !== null) {
    return String(normalized.rawScore);
  }
  return '';
}

export function formatScoreEntryDisplay(entry) {
  const normalized = normalizeDraftEntry(entry);
  if (normalized.status === SCORE_STATUS.GRADED && normalized.rawScore !== null) {
    return String(normalized.rawScore);
  }
  return SCORE_STATUS_META[normalized.status]?.label || 'รอประเมิน';
}

export function parseScoreCellInput(rawInput, assessment) {
  if (!assessment || typeof assessment.rawMax !== 'number' || !Number.isFinite(assessment.rawMax) || assessment.rawMax <= 0) {
    return {
      valid: false,
      value: null,
      error: 'คะแนนดิบเต็มของรายการประเมินไม่ถูกต้อง',
    };
  }

  if (rawInput === null || rawInput === undefined) {
    return {
      valid: true,
      value: { rawScore: null, status: SCORE_STATUS.PENDING },
      error: null,
    };
  }

  const text = typeof rawInput === 'number' ? String(rawInput) : String(rawInput);
  const trimmed = text.trim();

  if (trimmed === '') {
    return {
      valid: true,
      value: { rawScore: null, status: SCORE_STATUS.PENDING },
      error: null,
    };
  }

  const lower = trimmed.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(STATUS_TOKEN_MAP, lower)) {
    return {
      valid: true,
      value: { rawScore: null, status: STATUS_TOKEN_MAP[lower] },
      error: null,
    };
  }
  if (Object.prototype.hasOwnProperty.call(STATUS_TOKEN_MAP, trimmed)) {
    return {
      valid: true,
      value: { rawScore: null, status: STATUS_TOKEN_MAP[trimmed] },
      error: null,
    };
  }

  if (!NON_NEGATIVE_DECIMAL_PATTERN.test(trimmed)) {
    if (trimmed.startsWith('-')) {
      return {
        valid: false,
        value: null,
        error: 'คะแนนต้องไม่ติดลบ',
      };
    }
    return {
      valid: false,
      value: null,
      error: 'กรุณากรอกตัวเลขทศนิยมที่ถูกต้อง (0 ถึงคะแนนเต็ม) เว้นว่าง หรือเลือกสถานะ',
    };
  }

  const parsedNumber = Number(trimmed);
  const validated = validateScoreEntry(
    { rawScore: parsedNumber, status: SCORE_STATUS.GRADED },
    assessment
  );
  if (!validated.valid) {
    return {
      valid: false,
      value: null,
      error: validated.error,
    };
  }

  return {
    valid: true,
    value: {
      rawScore: normalizeDecimalNoise(validated.value.rawScore),
      status: SCORE_STATUS.GRADED,
    },
    error: null,
  };
}

export function parseTsvMatrix(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return [];
  }

  // Strip a single trailing newline added by Excel/Sheets copy while preserving inner blank rows.
  let text = rawText;
  if (text.endsWith('\r\n')) {
    text = text.slice(0, -2);
  } else if (text.endsWith('\n') || text.endsWith('\r')) {
    text = text.slice(0, -1);
  }

  if (text.length === 0) {
    return [['']];
  }

  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === '\t') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      if (text[i + 1] === '\n') {
        i += 1;
      }
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  rows.push(row);
  return rows;
}

export function isMultiCellClipboardText(rawText) {
  if (typeof rawText !== 'string') {
    return false;
  }
  const matrix = parseTsvMatrix(rawText);
  if (matrix.length === 0) {
    return false;
  }
  if (matrix.length > 1) {
    return true;
  }
  return matrix[0].length > 1;
}

export function buildPastePreview({
  text,
  startRowIndex = 0,
  startColIndex = 0,
  visibleStudents = [],
  visibleAssessments = [],
  getCurrentEntry,
} = {}) {
  const matrix = parseTsvMatrix(text);
  const rowCount = matrix.length;
  const colCount = matrix.reduce((max, row) => Math.max(max, row.length), 0);

  const safeStartRow = Number.isInteger(startRowIndex) && startRowIndex >= 0 ? startRowIndex : 0;
  const safeStartCol = Number.isInteger(startColIndex) && startColIndex >= 0 ? startColIndex : 0;

  const availableRows = Math.max(0, visibleStudents.length - safeStartRow);
  const availableCols = Math.max(0, visibleAssessments.length - safeStartCol);
  const overflowRows = Math.max(0, rowCount - availableRows);
  const overflowCols = Math.max(0, colCount - availableCols);

  const edits = [];
  const previewRows = [];
  const errors = [];
  let totalCells = 0;
  let outOfBoundsCount = 0;
  let invalidCount = 0;
  let unchangedCount = 0;

  const readCurrent =
    typeof getCurrentEntry === 'function'
      ? getCurrentEntry
      : () => normalizeDraftEntry(null);

  for (let r = 0; r < rowCount; r += 1) {
    const pastedRow = matrix[r];
    const targetRowIndex = safeStartRow + r;
    const student = targetRowIndex < visibleStudents.length ? visibleStudents[targetRowIndex] : null;
    const rowCells = [];

    for (let c = 0; c < pastedRow.length; c += 1) {
      totalCells += 1;
      const rawCellText = pastedRow[c];
      const targetColIndex = safeStartCol + c;
      const assessment =
        targetColIndex < visibleAssessments.length ? visibleAssessments[targetColIndex] : null;

      if (!student || !assessment) {
        outOfBoundsCount += 1;
        const reason = !student && !assessment
          ? 'เกินขอบเขตทั้งจำนวนนักเรียนและจำนวนรายการประเมินที่แสดงอยู่'
          : !student
            ? 'เกินจำนวนแถวนักเรียนที่แสดงอยู่ (ไม่ตัดข้อมูลทิ้งอัตโนมัติ)'
            : 'เกินจำนวนคอลัมน์รายการประเมินที่แสดงอยู่ (ไม่ตัดข้อมูลทิ้งอัตโนมัติ)';
        errors.push({
          type: 'out_of_bounds',
          pasteRow: r + 1,
          pasteCol: c + 1,
          studentId: student?.studentId || null,
          studentName: student?.fullName || null,
          assessmentTitle: assessment?.title || null,
          rawText: rawCellText,
          reason,
        });
        rowCells.push({
          status: 'out_of_bounds',
          rawText: rawCellText,
          reason,
        });
        continue;
      }

      const parsed = parseScoreCellInput(rawCellText, assessment);
      if (!parsed.valid) {
        invalidCount += 1;
        errors.push({
          type: 'invalid_value',
          pasteRow: r + 1,
          pasteCol: c + 1,
          studentId: student.studentId,
          studentName: student.fullName,
          assessmentTitle: assessment.title,
          rawText: rawCellText,
          reason: parsed.error,
        });
        rowCells.push({
          status: 'invalid',
          rawText: rawCellText,
          reason: parsed.error,
        });
        continue;
      }

      const previousEntry = normalizeDraftEntry(readCurrent(student.studentId, assessment.id));
      const nextEntry = normalizeDraftEntry({
        rawScore: parsed.value.rawScore,
        status: parsed.value.status,
        publicNote: previousEntry.publicNote,
        privateNote: previousEntry.privateNote,
      });

      const changed = !areScoreEntriesEqual(previousEntry, nextEntry);
      if (changed) {
        edits.push({
          studentId: student.studentId,
          studentName: student.fullName,
          studentNumber: student.number,
          assessmentId: assessment.id,
          assessmentTitle: assessment.title,
          previousEntry,
          nextEntry,
        });
      } else {
        unchangedCount += 1;
      }

      rowCells.push({
        status: changed ? 'changed' : 'unchanged',
        rawText: rawCellText,
        previousDisplay: formatScoreEntryDisplay(previousEntry),
        nextDisplay: formatScoreEntryDisplay(nextEntry),
      });
    }

    previewRows.push({
      pasteRow: r + 1,
      studentId: student?.studentId || null,
      studentNumber: student?.number ?? null,
      studentName: student?.fullName || '(เกินจำนวนแถวที่แสดง)',
      cells: rowCells,
    });
  }

  const hasErrors = outOfBoundsCount > 0 || invalidCount > 0;
  return {
    rowCount,
    colCount,
    totalCells,
    startRowIndex: safeStartRow,
    startColIndex: safeStartCol,
    startStudent: visibleStudents[safeStartRow] || null,
    startAssessment: visibleAssessments[safeStartCol] || null,
    targetAssessments: visibleAssessments.slice(safeStartCol, safeStartCol + colCount),
    overflowRows,
    overflowCols,
    outOfBoundsCount,
    invalidCount,
    changedCount: edits.length,
    unchangedCount,
    hasErrors,
    canApply: !hasErrors && totalCells > 0 && edits.length > 0,
    edits,
    previewRows,
    errors,
  };
}

export function planBulkEntry({
  visibleStudents = [],
  target = 'visible',
  selectedStudentIds = new Set(),
  assessment,
  mode = 'score',
  rawScoreInput = '',
  status = SCORE_STATUS.MISSING,
  scope = 'empty_only', // Compatibility with callers using the original policy field.
  writePolicy = scope === 'all_visible' ? 'overwrite' : 'empty_only',
  getCurrentEntry,
} = {}) {
  if (!assessment || typeof assessment.id !== 'string' || !assessment.id.trim()) {
    return {
      valid: false,
      error: 'กรุณาเลือกรายการประเมินสำหรับกรอกแบบกลุ่ม',
      edits: [],
      affectedCount: 0,
      skippedCount: 0,
    };
  }
  if (!Array.isArray(visibleStudents) || visibleStudents.length === 0) {
    return {
      valid: false,
      error: 'ไม่มีนักเรียนในมุมมองปัจจุบันสำหรับกรอกแบบกลุ่ม',
      edits: [],
      affectedCount: 0,
      skippedCount: 0,
    };
  }

  if (target !== 'selected' && target !== 'visible') {
    return {
      valid: false,
      error: 'ขอบเขตนักเรียนสำหรับกรอกแบบกลุ่มไม่ถูกต้อง',
      edits: [],
      affectedCount: 0,
      skippedCount: 0,
    };
  }

  const targetStudents = target === 'selected'
    ? visibleStudents.filter((student) => selectedStudentIds.has(student.studentId))
    : visibleStudents;
  if (target === 'selected' && targetStudents.length < 2) {
    return {
      valid: false,
      error: 'กรุณาเลือกนักเรียนที่แสดงอยู่อย่างน้อย 2 คน',
      edits: [],
      affectedCount: 0,
      skippedCount: 0,
    };
  }

  let targetValue = null;
  if (mode === 'score') {
    if (String(rawScoreInput ?? '').trim() === '') {
      return {
        valid: false,
        error: 'กรุณาระบุคะแนนที่ต้องการกรอกแบบกลุ่ม (รวมถึง 0)',
        edits: [],
        affectedCount: 0,
        skippedCount: 0,
      };
    }
    const parsed = parseScoreCellInput(rawScoreInput, assessment);
    if (!parsed.valid || parsed.value.status !== SCORE_STATUS.GRADED) {
      return {
        valid: false,
        error: parsed.error || 'กรุณาระบุคะแนนตัวเลขที่ถูกต้อง (0 ถึงคะแนนเต็ม)',
        edits: [],
        affectedCount: 0,
        skippedCount: 0,
      };
    }
    targetValue = parsed.value;
  } else if (mode === 'status') {
    if (!NULL_STATUS_SET.has(status)) {
      return {
        valid: false,
        error: 'สถานะที่เลือกไม่รองรับการกรอกแบบกลุ่ม',
        edits: [],
        affectedCount: 0,
        skippedCount: 0,
      };
    }
    targetValue = { rawScore: null, status };
  } else {
    return {
      valid: false,
      error: 'รูปแบบการกรอกแบบกลุ่มไม่ถูกต้อง',
      edits: [],
      affectedCount: 0,
      skippedCount: 0,
    };
  }

  const readCurrent =
    typeof getCurrentEntry === 'function'
      ? getCurrentEntry
      : () => normalizeDraftEntry(null);

  const edits = [];
  let skippedCount = 0;

  for (const student of targetStudents) {
    const current = normalizeDraftEntry(readCurrent(student.studentId, assessment.id));
    if (writePolicy !== 'overwrite' && current.status !== SCORE_STATUS.PENDING) {
      skippedCount += 1;
      continue;
    }

    const nextEntry = normalizeDraftEntry({
      rawScore: targetValue.rawScore,
      status: targetValue.status,
      publicNote: current.publicNote,
      privateNote: current.privateNote,
    });

    if (areScoreEntriesEqual(current, nextEntry)) {
      skippedCount += 1;
      continue;
    }

    edits.push({
      studentId: student.studentId,
      assessmentId: assessment.id,
      previousEntry: current,
      nextEntry,
    });
  }

  return {
    valid: true,
    error: null,
    edits,
    affectedCount: edits.length,
    skippedCount,
  };
}

function normalizeBaselineDraft(student, draft) {
  const scores = {};
  if (draft?.scores && typeof draft.scores === 'object') {
    for (const [assessmentId, entry] of Object.entries(draft.scores)) {
      scores[assessmentId] = normalizeDraftEntry(entry);
    }
  }
  const version =
    Number.isInteger(draft?.version) && draft.version >= 1 ? draft.version : 0;

  return {
    studentId: student?.studentId || draft?.studentId || '',
    classroomId: student?.classroomId || draft?.classroomId || '',
    version,
    scores,
    gradeConfirmation: draft?.gradeConfirmation ?? null,
    updatedAt: draft?.updatedAt ?? null,
  };
}

export function createScoreEditState({ students = [], draftsByStudentId = {} } = {}) {
  const baselines = {};
  for (const student of students) {
    if (!student?.studentId) {
      continue;
    }
    baselines[student.studentId] = normalizeBaselineDraft(
      student,
      draftsByStudentId[student.studentId] || null
    );
  }
  return {
    baselines,
    edits: {},
    undoStack: [],
  };
}

export function getBaselineCellEntry(state, studentId, assessmentId) {
  const baseline = state?.baselines?.[studentId];
  return normalizeDraftEntry(baseline?.scores?.[assessmentId] || null);
}

export function getEffectiveCellEntry(state, studentId, assessmentId) {
  const edited = state?.edits?.[studentId]?.[assessmentId];
  if (edited) {
    return normalizeDraftEntry(edited);
  }
  return getBaselineCellEntry(state, studentId, assessmentId);
}

export function isCellDirty(state, studentId, assessmentId) {
  return Boolean(state?.edits?.[studentId]?.[assessmentId]);
}

export function getEffectiveScoresMap(state, studentId) {
  const baselineScores = state?.baselines?.[studentId]?.scores || {};
  const studentEdits = state?.edits?.[studentId] || {};
  const merged = {};
  for (const [assessmentId, entry] of Object.entries(baselineScores)) {
    merged[assessmentId] = normalizeDraftEntry(entry);
  }
  for (const [assessmentId, entry] of Object.entries(studentEdits)) {
    merged[assessmentId] = normalizeDraftEntry(entry);
  }
  return merged;
}

export function getDirtySummary(state) {
  const dirtyStudentIds = [];
  let dirtyCellCount = 0;

  for (const [studentId, cellMap] of Object.entries(state?.edits || {})) {
    const keys = Object.keys(cellMap || {});
    if (keys.length > 0) {
      dirtyStudentIds.push(studentId);
      dirtyCellCount += keys.length;
    }
  }

  return {
    isDirty: dirtyCellCount > 0,
    dirtyCellCount,
    dirtyRowCount: dirtyStudentIds.length,
    dirtyStudentIds,
    canUndo: Array.isArray(state?.undoStack) && state.undoStack.length > 0,
    undoDepth: Array.isArray(state?.undoStack) ? state.undoStack.length : 0,
  };
}

export function applyScoreEdits(state, changes = [], { label = 'แก้ไขคะแนน', recordUndo = true } = {}) {
  if (!Array.isArray(changes) || changes.length === 0) {
    return state;
  }

  const nextEdits = { ...state.edits };
  const appliedChanges = [];

  for (const change of changes) {
    if (!change?.studentId || !change?.assessmentId) {
      continue;
    }
    const { studentId, assessmentId } = change;
    const before = getEffectiveCellEntry(state, studentId, assessmentId);
    const after = normalizeDraftEntry(change.nextEntry);
    if (areScoreEntriesEqual(before, after)) {
      continue;
    }

    const baselineEntry = getBaselineCellEntry(state, studentId, assessmentId);
    const studentMap = { ...(nextEdits[studentId] || {}) };

    if (areScoreEntriesEqual(baselineEntry, after)) {
      delete studentMap[assessmentId];
    } else {
      studentMap[assessmentId] = after;
    }

    if (Object.keys(studentMap).length > 0) {
      nextEdits[studentId] = studentMap;
    } else {
      delete nextEdits[studentId];
    }

    appliedChanges.push({
      studentId,
      assessmentId,
      before,
      after,
    });
  }

  if (appliedChanges.length === 0) {
    return state;
  }

  const nextUndoStack = recordUndo
    ? [...(state.undoStack || []), { label, changes: appliedChanges }].slice(-MAX_UNDO_STEPS)
    : state.undoStack || [];

  return {
    ...state,
    edits: nextEdits,
    undoStack: nextUndoStack,
  };
}

export function undoScoreEdit(state) {
  if (!Array.isArray(state?.undoStack) || state.undoStack.length === 0) {
    return state;
  }

  const lastEntry = state.undoStack[state.undoStack.length - 1];
  const remainingStack = state.undoStack.slice(0, -1);

  const reverseChanges = [...lastEntry.changes].reverse().map((item) => ({
    studentId: item.studentId,
    assessmentId: item.assessmentId,
    nextEntry: item.before,
  }));

  const reverted = applyScoreEdits(
    { ...state, undoStack: remainingStack },
    reverseChanges,
    { recordUndo: false }
  );

  return {
    ...reverted,
    undoStack: remainingStack,
  };
}

export function discardScoreEdits(state) {
  return {
    ...state,
    edits: {},
    undoStack: [],
  };
}

export function reconcileSavedRows(state, savedRows = []) {
  if (!Array.isArray(savedRows) || savedRows.length === 0) {
    return state;
  }

  const nextBaselines = { ...state.baselines };
  const nextEdits = { ...state.edits };
  const savedStudentSet = new Set();

  for (const row of savedRows) {
    if (!row?.studentId) {
      continue;
    }
    const sid = row.studentId;
    savedStudentSet.add(sid);
    const prevBaseline = nextBaselines[sid] || { studentId: sid, classroomId: row.classroomId || '' };
    nextBaselines[sid] = normalizeBaselineDraft(
      { studentId: sid, classroomId: row.classroomId || prevBaseline.classroomId },
      row
    );
    delete nextEdits[sid];
  }

  // Remove undo entries referencing committed students so undo cannot roll back persisted commits.
  const nextUndoStack = (state.undoStack || [])
    .map((entry) => ({
      ...entry,
      changes: entry.changes.filter((change) => !savedStudentSet.has(change.studentId)),
    }))
    .filter((entry) => entry.changes.length > 0);

  return {
    ...state,
    baselines: nextBaselines,
    edits: nextEdits,
    undoStack: nextUndoStack,
  };
}

export function applyServerDraftsForStudents(state, serverDrafts = []) {
  if (!Array.isArray(serverDrafts) || serverDrafts.length === 0) {
    return state;
  }
  return reconcileSavedRows(state, serverDrafts);
}

export function buildDirtyRowsPayload(state, studentsById = {}) {
  const rows = [];
  for (const [studentId, cellMap] of Object.entries(state?.edits || {})) {
    const entries = Object.entries(cellMap || {});
    if (entries.length === 0) {
      continue;
    }
    const baseline = state.baselines?.[studentId];
    const student = studentsById[studentId] || null;
    const patch = {};
    for (const [assessmentId, entry] of entries) {
      patch[assessmentId] = serializeDraftEntry(entry);
    }
    rows.push({
      studentId,
      classroomId: student?.classroomId || baseline?.classroomId || '',
      expectedVersion: baseline?.version ?? 0,
      scorePatches: patch,
    });
  }
  return rows;
}

export function getNextGridPosition({
  rowIndex,
  colIndex,
  rowCount,
  colCount,
  key,
  shiftKey = false,
} = {}) {
  if (!Number.isInteger(rowCount) || rowCount <= 0 || !Number.isInteger(colCount) || colCount <= 0) {
    return null;
  }

  if (key === 'Enter') {
    const nextRow = shiftKey ? Math.max(0, rowIndex - 1) : Math.min(rowCount - 1, rowIndex + 1);
    return { rowIndex: nextRow, colIndex };
  }

  if (key === 'ArrowDown') {
    return { rowIndex: Math.min(rowCount - 1, rowIndex + 1), colIndex };
  }

  if (key === 'ArrowUp') {
    return { rowIndex: Math.max(0, rowIndex - 1), colIndex };
  }

  if (key === 'ArrowRight') {
    return { rowIndex, colIndex: Math.min(colCount - 1, colIndex + 1) };
  }

  if (key === 'ArrowLeft') {
    return { rowIndex, colIndex: Math.max(0, colIndex - 1) };
  }

  if (key === 'Tab') {
    if (!shiftKey) {
      if (colIndex + 1 < colCount) {
        return { rowIndex, colIndex: colIndex + 1 };
      }
      if (rowIndex + 1 < rowCount) {
        return { rowIndex: rowIndex + 1, colIndex: 0 };
      }
      return null;
    }

    if (colIndex - 1 >= 0) {
      return { rowIndex, colIndex: colIndex - 1 };
    }
    if (rowIndex - 1 >= 0) {
      return { rowIndex: rowIndex - 1, colIndex: colCount - 1 };
    }
    return null;
  }

  return null;
}
