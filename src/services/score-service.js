import { getGasStoreClient, gas } from '../api/gas-store.js';
import { validateScoreEntry } from '../utils/score-calculator.js';
import {
  serializeDraftEntry,
  validateCellNote,
} from '../utils/score-grid.js';
import { isSafeDocId } from '../utils/validation.js';
import {
  PROGRESS_MODE,
  formatBatchProgress,
  runTrackedParallel,
  safeInvokeProgress,
} from '../utils/progress-tracker.js';

// One room (≤ 50 students × ≤ 80 cells) fits one `scores.save` call (B1: 4,000 entries).
export const DEFAULT_SAVE_CHUNK_SIZE = 200;

const SCORE_ERROR_TABLE = Object.freeze({
  'validation/invalid-input': Object.freeze({
    message: 'ข้อมูลคะแนนที่ต้องการบันทึกไม่ถูกต้อง กรุณาตรวจสอบช่องที่แจ้งเตือน',
    recoverable: true,
  }),
  'score/course-not-found': Object.freeze({
    message: 'ไม่พบข้อมูลรายวิชานี้ในระบบ',
    recoverable: false,
  }),
  'score/empty-save': Object.freeze({
    message: 'ไม่มีรายการคะแนนที่เปลี่ยนแปลงสำหรับบันทึก',
    recoverable: true,
  }),
  'score/unknown-assessment': Object.freeze({
    message: 'พบรายการประเมินที่ไม่มีอยู่ในโครงสร้างรายวิชา กรุณาโหลดหน้านี้ใหม่',
    recoverable: true,
  }),
  'score/version-conflict': Object.freeze({
    message: 'พบการแก้ไขคะแนนจากหน้าต่างอื่น (เวอร์ชันไม่ตรงกัน) กรุณาตรวจสอบและใช้ค่าล่าสุดจากเซิร์ฟเวอร์',
    recoverable: true,
  }),
  'permission-denied': Object.freeze({
    message: 'ไม่มีสิทธิ์เข้าถึงหรือบันทึกคะแนนของรายวิชานี้',
    recoverable: false,
  }),
  unavailable: Object.freeze({
    message: 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ในขณะนี้ การแก้ไขในหน้านี้ยังถูกเก็บไว้ กรุณากดลองใหม่',
    recoverable: true,
  }),
});

const FALLBACK_SCORE_ERROR = Object.freeze({
  code: 'score/unknown',
  message: 'ไม่สามารถบันทึกหรือโหลดข้อมูลคะแนนได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
  recoverable: true,
});

function createDomainError(code, customMessage = null, extra = {}) {
  const mapped = SCORE_ERROR_TABLE[code] || FALLBACK_SCORE_ERROR;
  const err = new Error(customMessage || mapped.message);
  err.name = 'ScoreServiceError';
  err.code = code;
  err.recoverable = mapped.recoverable;
  err.isScoreServiceError = true;
  if (extra.fieldErrors) {
    err.fieldErrors = extra.fieldErrors;
  }
  if (extra.partialResult) {
    err.partialResult = extra.partialResult;
  }
  return err;
}

export function mapScoreServiceError(error) {
  if (error?.isApiError) {
    return { code: error.code, message: error.message, recoverable: error.recoverable, fieldErrors: null };
  }
  if (error?.isScoreServiceError) {
    return {
      code: error.code,
      message: error.message,
      recoverable: Boolean(error.recoverable),
      fieldErrors: error.fieldErrors || null,
      partialResult: error.partialResult || null,
    };
  }
  const rawCode = typeof error?.code === 'string' ? error.code.trim() : '';
  const entry = SCORE_ERROR_TABLE[rawCode];
  if (entry) {
    return {
      code: rawCode,
      message: entry.message,
      recoverable: entry.recoverable,
      fieldErrors: null,
      partialResult: error?.partialResult || null,
    };
  }
  return {
    ...FALLBACK_SCORE_ERROR,
    fieldErrors: null,
    partialResult: error?.partialResult || null,
  };
}

function createShortRandomToken() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  }
  return Math.random().toString(36).slice(2, 12);
}

function createOperationId(action) {
  const safeAction = String(action || 'op').replace(/[^a-z0-9_]/gi, '_').slice(0, 32);
  return `op_${safeAction}_${Date.now().toString(36)}_${createShortRandomToken()}`;
}

function assertContext(courseId, teacherUid) {
  if (!isSafeDocId(courseId, 80)) {
    throw createDomainError('validation/invalid-input', 'ไม่พบรหัสรายวิชาที่ถูกต้อง');
  }
  if (typeof teacherUid !== 'string' || teacherUid.trim() === '') {
    throw createDomainError('permission-denied');
  }
}

function sortClassrooms(rows) {
  return [...(rows || [])].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) {
      return orderDiff;
    }
    return String(a.name || '').localeCompare(String(b.name || ''), 'th');
  });
}

function sortChapters(rows) {
  return [...(rows || [])].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) {
      return orderDiff;
    }
    return String(a.title || '').localeCompare(String(b.title || ''), 'th');
  });
}

function sortAssessments(rows, chapters = []) {
  const chapterOrder = new Map();
  sortChapters(chapters).forEach((ch, idx) => {
    chapterOrder.set(ch.id, idx);
  });

  return [...(rows || [])].sort((a, b) => {
    const chA = a.chapterId === null || a.chapterId === undefined ? null : a.chapterId;
    const chB = b.chapterId === null || b.chapterId === undefined ? null : b.chapterId;
    const idxA = chA === null ? Number.MAX_SAFE_INTEGER : (chapterOrder.get(chA) ?? Number.MAX_SAFE_INTEGER - 1);
    const idxB = chB === null ? Number.MAX_SAFE_INTEGER : (chapterOrder.get(chB) ?? Number.MAX_SAFE_INTEGER - 1);
    if (idxA !== idxB) {
      return idxA - idxB;
    }
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) {
      return orderDiff;
    }
    return String(a.id || '').localeCompare(String(b.id || ''), 'en');
  });
}

function sortStudents(rows) {
  return [...(rows || [])].sort((a, b) => {
    const numDiff = (a.number ?? 0) - (b.number ?? 0);
    if (numDiff !== 0) {
      return numDiff;
    }
    return String(a.studentId || '').localeCompare(String(b.studentId || ''), 'en');
  });
}

function buildAssessmentLookup(assessmentsOrMap) {
  const lookup = new Map();
  if (assessmentsOrMap instanceof Map) {
    for (const [id, item] of assessmentsOrMap.entries()) {
      if (item) {
        lookup.set(id, { id, ...item });
      }
    }
    return lookup;
  }
  if (Array.isArray(assessmentsOrMap)) {
    for (const item of assessmentsOrMap) {
      if (item?.id) {
        lookup.set(item.id, item);
      }
    }
    return lookup;
  }
  if (assessmentsOrMap && typeof assessmentsOrMap === 'object') {
    for (const [id, item] of Object.entries(assessmentsOrMap)) {
      if (item) {
        lookup.set(id, { id, ...item });
      }
    }
  }
  return lookup;
}

export function createScoreService({ storeClient, courseId, teacherUid }) {
  assertContext(courseId, teacherUid);
  const normalizedCourseId = courseId.trim();
  const normalizedTeacherUid = teacherUid.trim();

  function buildAuditPayload(action, targetId, changes) {
    const operationId = createOperationId(action);
    return {
      logId: operationId,
      data: {
        actorUid: normalizedTeacherUid,
        action,
        targetId: String(targetId),
        courseId: normalizedCourseId,
        operationId,
        changes,
        result: 'ok',
      },
    };
  }

  async function loadRoomScoreSheet({ classroomId = null, onProgress = null } = {}) {
    const plannedTotal = 7;
    const emitLoad = (completed, total, phase, label, finalized = false) => {
      if (typeof onProgress !== 'function') return;
      safeInvokeProgress(
        onProgress,
        Object.freeze({
          mode: PROGRESS_MODE.TASK_BASED,
          phase,
          label,
          detail: formatBatchProgress({
            mode: PROGRESS_MODE.TASK_BASED,
            actionLabel: 'โหลดแล้ว',
            unitLabel: 'รายการ',
            completed,
            total,
          }),
          completed,
          total,
          percent: Math.min(100, Math.round((completed / total) * 100)),
          finalizing: false,
          finalized,
        })
      );
    };

    emitLoad(0, plannedTotal, 'load_structure', 'กำลังโหลดโครงสร้างรายวิชาและรายชื่อห้องเรียน...', false);
    const [course, rawClassrooms, rawChapters, rawAssessments, gradingPolicy] = await runTrackedParallel(
      [
        () => storeClient.getCourse(normalizedCourseId),
        () => storeClient.listClassrooms(normalizedCourseId),
        () => storeClient.listChapters(normalizedCourseId),
        () => storeClient.listAssessments(normalizedCourseId),
        () => storeClient.getGradingPolicy(normalizedCourseId),
      ],
      {
        onProgress(p) {
          if (p.failed === 0) {
            emitLoad(p.completed, plannedTotal, 'load_structure', 'กำลังโหลดโครงสร้างรายวิชาและรายชื่อห้องเรียน...', false);
          }
        },
      }
    );

    if (!course) {
      throw createDomainError('score/course-not-found');
    }

    const classrooms = sortClassrooms(rawClassrooms).filter((room) => room.active === true);
    const chapters = sortChapters(rawChapters);
    const assessments = sortAssessments(rawAssessments, chapters);

    const requestedRoomId =
      typeof classroomId === 'string' && classroomId.trim() !== '' ? classroomId.trim() : null;
    const matchedRoom = requestedRoomId
      ? classrooms.find((room) => room.id === requestedRoomId) || null
      : null;
    const selectedClassroomId = matchedRoom?.id || classrooms[0]?.id || null;

    let students = [];
    const draftsByStudentId = {};

    if (selectedClassroomId) {
      const [rawStudents, rawDrafts] = await runTrackedParallel(
        [
          () => storeClient.listStudentsByClassroom(normalizedCourseId, selectedClassroomId),
          () => storeClient.listScoreDraftsByClassroom(normalizedCourseId, selectedClassroomId),
        ],
        {
          onProgress(p) {
            if (p.failed === 0 && p.completed < 2) {
              emitLoad(5 + p.completed, plannedTotal, 'load_room', 'กำลังโหลดรายชื่อนักเรียนและคะแนนร่าง...', false);
            }
          },
        }
      );
      students = sortStudents(rawStudents.filter((student) => student.active === true));
      for (const draft of rawDrafts || []) {
        if (draft?.studentId) {
          draftsByStudentId[draft.studentId] = draft;
        }
      }
      emitLoad(plannedTotal, plannedTotal, 'load_complete', 'โหลดตารางบันทึกคะแนนเสร็จสมบูรณ์', true);
    } else {
      emitLoad(5, 5, 'load_complete', 'โหลดข้อมูลโครงสร้างรายวิชาเสร็จสมบูรณ์', true);
    }

    return {
      course,
      classrooms,
      selectedClassroomId,
      chapters,
      assessments,
      gradingPolicy: gradingPolicy || null,
      students,
      draftsByStudentId,
    };
  }

  async function saveScoreDrafts({
    classroomId,
    rows,
    assessmentsById = null,
    chunkSize = DEFAULT_SAVE_CHUNK_SIZE,
    onProgress = null,
  } = {}) {
    const cleanClassroomId = typeof classroomId === 'string' ? classroomId.trim() : '';
    if (!isSafeDocId(cleanClassroomId, 60)) {
      throw createDomainError('validation/invalid-input', 'รหัสห้องเรียนไม่ถูกต้อง');
    }
    if (!Array.isArray(rows) || rows.length === 0) {
      throw createDomainError('score/empty-save');
    }

    const assessmentLookup = assessmentsById
      ? buildAssessmentLookup(assessmentsById)
      : buildAssessmentLookup(await storeClient.listAssessments(normalizedCourseId));

    const validatedRows = [];
    const seenStudentIds = new Set();

    for (const row of rows) {
      const studentId = typeof row?.studentId === 'string' ? row.studentId.trim() : '';
      if (!isSafeDocId(studentId, 40)) {
        throw createDomainError('validation/invalid-input', 'พบรหัสนักเรียนไม่ถูกต้องในรายการบันทึก');
      }
      if (seenStudentIds.has(studentId)) {
        throw createDomainError('validation/invalid-input', 'พบรหัสนักเรียนซ้ำในชุดบันทึกเดียวกัน');
      }
      seenStudentIds.add(studentId);

      const expectedVersion = row?.expectedVersion;
      if (!Number.isInteger(expectedVersion) || expectedVersion < 0) {
        throw createDomainError('validation/invalid-input', 'หมายเลขเวอร์ชันของเอกสารคะแนนไม่ถูกต้อง');
      }

      const rowClassroomId =
        typeof row?.classroomId === 'string' && row.classroomId.trim() !== ''
          ? row.classroomId.trim()
          : cleanClassroomId;
      if (!isSafeDocId(rowClassroomId, 60)) {
        throw createDomainError('validation/invalid-input', 'รหัสห้องเรียนของนักเรียนไม่ถูกต้อง');
      }

      const rawPatches = row?.scorePatches;
      if (!rawPatches || typeof rawPatches !== 'object' || Array.isArray(rawPatches)) {
        throw createDomainError('validation/invalid-input', 'ไม่พบข้อมูลช่องคะแนนที่ต้องการบันทึก');
      }

      const patchEntries = Object.entries(rawPatches);
      if (patchEntries.length === 0) {
        continue;
      }

      const serializedPatches = {};
      for (const [assessmentId, rawEntry] of patchEntries) {
        const assessment = assessmentLookup.get(assessmentId);
        if (!assessment) {
          throw createDomainError('score/unknown-assessment');
        }

        const scoreCheck = validateScoreEntry(rawEntry, assessment);
        if (!scoreCheck.valid) {
          throw createDomainError('validation/invalid-input', scoreCheck.error);
        }

        const publicNoteCheck = validateCellNote(rawEntry?.publicNote, 'หมายเหตุสาธารณะ');
        if (!publicNoteCheck.valid) {
          throw createDomainError('validation/invalid-input', publicNoteCheck.error);
        }

        const privateNoteCheck = validateCellNote(rawEntry?.privateNote, 'หมายเหตุส่วนตัวครู');
        if (!privateNoteCheck.valid) {
          throw createDomainError('validation/invalid-input', privateNoteCheck.error);
        }

        serializedPatches[assessmentId] = serializeDraftEntry({
          rawScore: scoreCheck.value.rawScore,
          status: scoreCheck.value.status,
          publicNote: publicNoteCheck.value,
          privateNote: privateNoteCheck.value,
        });
      }

      validatedRows.push({
        studentId,
        classroomId: rowClassroomId,
        expectedVersion,
        serializedPatches,
      });
    }

    if (validatedRows.length === 0) {
      throw createDomainError('score/empty-save');
    }

    const normalizedChunkSize =
      Number.isInteger(chunkSize) && chunkSize >= 1 && chunkSize <= DEFAULT_SAVE_CHUNK_SIZE
        ? chunkSize
        : DEFAULT_SAVE_CHUNK_SIZE;

    const chunks = [];
    for (let i = 0; i < validatedRows.length; i += normalizedChunkSize) {
      chunks.push(validatedRows.slice(i, i + normalizedChunkSize));
    }

    const savedRows = [];
    const conflicts = [];
    const batchResults = [];
    const totalItems = validatedRows.length;
    const totalBatches = chunks.length;
    let savedBatchCount = 0;
    let conflictedChunkItems = 0;

    const emitSaveProgress = (payload) => {
      if (typeof onProgress === 'function') {
        safeInvokeProgress(onProgress, Object.freeze(payload));
      }
    };

    emitSaveProgress({
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      phase: 'save_start',
      label: 'กำลังบันทึกคะแนน...',
      detail: formatBatchProgress({
        mode: PROGRESS_MODE.COMMITTED_BATCH,
        verb: 'บันทึกสำเร็จ',
        itemUnit: 'คน',
        batchUnit: 'ชุด',
        completedItems: 0,
        totalItems,
        completedBatches: 0,
        totalBatches,
      }),
      completed: 0,
      total: totalItems,
      percent: 0,
      completedItems: 0,
      totalItems,
      completedBatches: 0,
      totalBatches,
      failedItems: 0,
      finalizing: false,
      finalized: false,
    });

    for (let chunkIndex = 0; chunkIndex < chunks.length; chunkIndex += 1) {
      const chunk = chunks[chunkIndex];
      const chunkStudentIds = chunk.map((item) => item.studentId);

      try {
        const chunkOutcome = await storeClient.runTransaction(async (tx) => {
          // Read ALL documents in the chunk before checking versions or writing.
          const readPairs = [];
          for (const item of chunk) {
            const existing = await tx.getScoreDraft(normalizedCourseId, item.studentId);
            readPairs.push({ item, existing });
          }

          const chunkConflicts = [];
          for (const { item, existing } of readPairs) {
            const serverVersion =
              existing && Number.isInteger(existing.version) && existing.version >= 1
                ? existing.version
                : 0;
            if (serverVersion !== item.expectedVersion) {
              chunkConflicts.push({
                studentId: item.studentId,
                expectedVersion: item.expectedVersion,
                serverVersion,
                serverDraft: existing || null,
                localPatches: item.serializedPatches,
              });
            }
          }

          if (chunkConflicts.length > 0) {
            return {
              status: 'conflict',
              conflicts: chunkConflicts,
              savedRows: [],
              operationId: null,
            };
          }

          const chunkSavedRows = [];
          const touchedAssessmentIds = new Set();
          let changedCellCount = 0;
          let invalidatedGradeCount = 0;

          for (const { item, existing } of readPairs) {
            const prevVersion =
              existing && Number.isInteger(existing.version) && existing.version >= 1
                ? existing.version
                : 0;
            const mergedScores =
              existing?.scores && typeof existing.scores === 'object'
                ? { ...existing.scores }
                : {};

            for (const [assessmentId, serializedEntry] of Object.entries(item.serializedPatches)) {
              mergedScores[assessmentId] = serializedEntry;
              touchedAssessmentIds.add(assessmentId);
              changedCellCount += 1;
            }

            if (existing?.gradeConfirmation !== null && existing?.gradeConfirmation !== undefined) {
              invalidatedGradeCount += 1;
            }

            const nextDraft = {
              studentId: item.studentId,
              classroomId: item.classroomId,
              scores: mergedScores,
              version: prevVersion + 1,
              updatedBy: normalizedTeacherUid,
              gradeConfirmation: null,
            };

            // The store returns the draft as it reads back after the save (its new version).
            const storedDraft = tx.setScoreDraft(normalizedCourseId, item.studentId, nextDraft);
            chunkSavedRows.push(storedDraft ?? nextDraft);
          }

          const audit = buildAuditPayload('save_score_drafts', cleanClassroomId, {
            classroomId: cleanClassroomId,
            savedRowCount: chunkSavedRows.length,
            changedCellCount,
            assessmentIds: [...touchedAssessmentIds],
            chunkIndex: chunkIndex + 1,
            totalChunks: chunks.length,
            invalidatedGradeCount,
          });
          tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);

          return {
            status: 'saved',
            conflicts: [],
            savedRows: chunkSavedRows,
            operationId: audit.data.operationId,
          };
        });

        if (chunkOutcome.status === 'conflict') {
          conflicts.push(...chunkOutcome.conflicts);
          conflictedChunkItems += chunk.length;
          batchResults.push({
            chunkIndex: chunkIndex + 1,
            totalChunks: chunks.length,
            studentIds: chunkStudentIds,
            status: 'conflict',
            conflictStudentIds: chunkOutcome.conflicts.map((c) => c.studentId),
          });
          const notStartedItems = Math.max(0, totalItems - savedRows.length - conflictedChunkItems);
          emitSaveProgress({
            mode: PROGRESS_MODE.COMMITTED_BATCH,
            phase: 'save_conflict',
            label: 'พบข้อมูลคะแนนเวอร์ชันไม่ตรงกันบางชุด',
            detail: formatBatchProgress({
              mode: PROGRESS_MODE.COMMITTED_BATCH,
              verb: 'บันทึกสำเร็จ',
              itemUnit: 'คน',
              completedItems: savedRows.length,
              totalItems,
              failedItems: conflictedChunkItems,
              notStartedItems,
            }),
            completed: savedRows.length,
            total: totalItems,
            percent: Math.min(99, Math.round((savedRows.length / totalItems) * 100)),
            completedItems: savedRows.length,
            totalItems,
            completedBatches: savedBatchCount,
            totalBatches,
            failedItems: conflictedChunkItems,
            notStartedItems,
            finalizing: false,
            finalized: false,
          });
        } else {
          savedRows.push(...chunkOutcome.savedRows);
          savedBatchCount += 1;
          batchResults.push({
            chunkIndex: chunkIndex + 1,
            totalChunks: chunks.length,
            studentIds: chunkStudentIds,
            status: 'saved',
            operationId: chunkOutcome.operationId,
          });
          const hasConflicts = conflictedChunkItems > 0;
          const isCleanDone = !hasConflicts && chunkIndex + 1 === totalBatches;
          const notStartedItems = Math.max(0, totalItems - savedRows.length - conflictedChunkItems);
          const rawPct = Math.round((savedRows.length / totalItems) * 100);
          emitSaveProgress({
            mode: PROGRESS_MODE.COMMITTED_BATCH,
            phase: isCleanDone ? 'save_complete' : 'save_chunk',
            label: isCleanDone ? 'บันทึกคะแนนเสร็จสมบูรณ์' : 'กำลังบันทึกคะแนน...',
            detail: hasConflicts
              ? formatBatchProgress({
                  mode: PROGRESS_MODE.COMMITTED_BATCH,
                  verb: 'บันทึกสำเร็จ',
                  itemUnit: 'คน',
                  completedItems: savedRows.length,
                  totalItems,
                  failedItems: conflictedChunkItems,
                  notStartedItems,
                })
              : formatBatchProgress({
                  mode: PROGRESS_MODE.COMMITTED_BATCH,
                  verb: 'บันทึกสำเร็จ',
                  itemUnit: 'คน',
                  batchUnit: 'ชุด',
                  completedItems: savedRows.length,
                  totalItems,
                  completedBatches: savedBatchCount,
                  totalBatches,
                }),
            completed: savedRows.length,
            total: totalItems,
            percent: hasConflicts ? Math.min(99, rawPct) : Math.min(100, rawPct),
            completedItems: savedRows.length,
            totalItems,
            completedBatches: savedBatchCount,
            totalBatches,
            failedItems: conflictedChunkItems,
            notStartedItems,
            finalizing: false,
            finalized: isCleanDone,
          });
        }
      } catch (error) {
        const failedStudentIds = [];
        for (let rem = chunkIndex; rem < chunks.length; rem += 1) {
          for (const row of chunks[rem]) {
            failedStudentIds.push(row.studentId);
          }
        }
        const totalFailedItems = conflictedChunkItems + chunk.length;
        const notStartedItems = Math.max(0, totalItems - savedRows.length - totalFailedItems);
        emitSaveProgress({
          mode: PROGRESS_MODE.COMMITTED_BATCH,
          phase: 'save_error',
          label: 'การบันทึกคะแนนหยุดชะงัก',
          detail: formatBatchProgress({
            mode: PROGRESS_MODE.COMMITTED_BATCH,
            verb: 'บันทึกสำเร็จ',
            itemUnit: 'คน',
            completedItems: savedRows.length,
            totalItems,
            failedItems: totalFailedItems,
            notStartedItems,
          }),
          completed: savedRows.length,
          total: totalItems,
          percent: Math.min(99, Math.round((savedRows.length / totalItems) * 100)),
          completedItems: savedRows.length,
          totalItems,
          completedBatches: savedBatchCount,
          totalBatches,
          failedItems: totalFailedItems,
          notStartedItems,
          finalizing: false,
          finalized: false,
        });
        const mapped = mapScoreServiceError(error);
        batchResults.push({
          chunkIndex: chunkIndex + 1,
          totalChunks: chunks.length,
          studentIds: chunkStudentIds,
          status: 'error',
          errorCode: mapped.code,
          errorMessage: mapped.message,
        });

        if (savedRows.length > 0 || conflicts.length > 0) {
          error.partialResult = {
            savedRows,
            savedCount: savedRows.length,
            conflicts,
            failedStudentIds,
            batchResults,
          };
        }
        throw error;
      }
    }

    const ok = conflicts.length === 0;
    const status = ok ? 'saved' : savedRows.length > 0 ? 'partial_conflict' : 'conflict';
    return {
      ok,
      status,
      savedRows,
      savedCount: savedRows.length,
      conflicts,
      failedStudentIds: [],
      batchResults,
    };
  }

  /**
   * OD04 batch grade confirmation. The server recomputes every grade from the stored scores and
   * the confirmed policy, stores it with a fingerprint and rejects the whole batch when any student
   * is not ready (GRADE_NOT_READY). Any later score or structure change clears the confirmation.
   */
  async function confirmGrades({ studentIds, confirmed = true } = {}) {
    const ids = Array.isArray(studentIds) ? [...new Set(studentIds)] : [];
    if (ids.length === 0 || ids.length > 150 || ids.some((id) => typeof id !== 'string' || !isSafeDocId(id, 40))) {
      throw createDomainError('validation/invalid-input', 'กรุณาเลือกนักเรียน 1–150 คนเพื่อยืนยันเกรด');
    }
    const result = await gas.confirmGrades(normalizedCourseId, ids, confirmed === true);
    return { affected: result.affected };
  }

  return {
    loadRoomScoreSheet,
    saveScoreDrafts,
    confirmGrades,
  };
}

export function createDefaultScoreService({ courseId, teacherUid }) {
  return createScoreService({ storeClient: getGasStoreClient(), courseId, teacherUid });
}
