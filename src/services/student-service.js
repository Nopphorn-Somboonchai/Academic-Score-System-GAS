import { getGasStoreClient, gas } from '../api/gas-store.js';
import * as cache from '../api/store.js';
import {
  isSafeDocId,
  normalizeClassroomNameKey,
  validateClassroomInput,
  validateStudentInput,
} from '../utils/validation.js';
import {
  PROGRESS_MODE,
  formatBatchProgress,
  safeInvokeProgress,
} from '../utils/progress-tracker.js';

const STUDENT_ERROR_TABLE = Object.freeze({
  'validation/invalid-input': Object.freeze({
    message: 'ข้อมูลที่กรอกไม่ถูกต้อง กรุณาตรวจสอบช่องที่แจ้งเตือน',
    recoverable: true,
  }),
  'student/duplicate-classroom-name': Object.freeze({
    message: 'มีห้องเรียนชื่อนี้อยู่แล้วในรายวิชานี้',
    recoverable: true,
  }),
  'student/duplicate-classroom-id': Object.freeze({
    message: 'รหัสห้องเรียนนี้มีอยู่ในระบบแล้ว กรุณาลองอีกครั้ง',
    recoverable: true,
  }),
  'student/classroom-not-found': Object.freeze({
    message: 'ไม่พบห้องเรียนที่เลือกในรายวิชานี้',
    recoverable: true,
  }),
  'student/classroom-inactive': Object.freeze({
    message: 'ห้องเรียนที่เลือกถูกปิดใช้งานแล้ว กรุณาเลือกห้องเรียนที่เปิดใช้งานอยู่',
    recoverable: true,
  }),
  'student/roster-conflict': Object.freeze({
    message: 'ข้อมูลในไฟล์ไม่ตรงกับนักเรียนที่มีอยู่ในระบบ ไม่ได้นำเข้าข้อมูลใด ๆ',
    recoverable: true,
  }),
  'student/duplicate-student-id': Object.freeze({
    message: 'มีรหัสนักเรียนนี้อยู่ในทะเบียนแล้ว ไม่สามารถเพิ่มซ้ำได้',
    recoverable: true,
  }),
  'student/not-found': Object.freeze({
    message: 'ไม่พบข้อมูลนักเรียนรายนี้ในทะเบียน',
    recoverable: true,
  }),
  'student/empty-import': Object.freeze({
    message: 'ไม่มีรายการนักเรียนที่พร้อมนำเข้า กรุณาตรวจสอบข้อมูลในไฟล์อีกครั้ง',
    recoverable: true,
  }),
  'permission-denied': Object.freeze({
    message: 'ไม่มีสิทธิ์จัดการข้อมูลทะเบียนในรายวิชานี้',
    recoverable: false,
  }),
  unavailable: Object.freeze({
    message: 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่',
    recoverable: true,
  }),
});

const FALLBACK_STUDENT_ERROR = Object.freeze({
  code: 'student/unknown',
  message: 'ไม่สามารถดำเนินการกับข้อมูลทะเบียนได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
  recoverable: true,
});

function createDomainError(code, customMessage = null, fieldErrors = null) {
  const mapped = STUDENT_ERROR_TABLE[code] || FALLBACK_STUDENT_ERROR;
  const err = new Error(customMessage || mapped.message);
  err.name = 'StudentServiceError';
  err.code = code;
  err.recoverable = mapped.recoverable;
  err.isStudentServiceError = true;
  if (fieldErrors) {
    err.fieldErrors = fieldErrors;
  }
  return err;
}

export function mapStudentServiceError(error) {
  if (error?.isApiError) {
    return { code: error.code, message: error.message, recoverable: error.recoverable, fieldErrors: null };
  }
  if (error?.isStudentServiceError) {
    return {
      code: error.code,
      message: error.message,
      recoverable: Boolean(error.recoverable),
      fieldErrors: error.fieldErrors || null,
    };
  }
  const rawCode = typeof error?.code === 'string' ? error.code.trim() : '';
  const entry = STUDENT_ERROR_TABLE[rawCode];
  if (entry) {
    return {
      code: rawCode,
      message: entry.message,
      recoverable: entry.recoverable,
      fieldErrors: null,
    };
  }
  return {
    ...FALLBACK_STUDENT_ERROR,
    fieldErrors: null,
  };
}

function createShortRandomToken() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  }
  return Math.random().toString(36).slice(2, 12);
}

function generateClassroomId() {
  return `room_${Date.now().toString(36)}_${createShortRandomToken()}`;
}

function createOperationId(action) {
  const safeAction = String(action || 'op').replace(/[^a-z0-9_]/gi, '_').slice(0, 32);
  return `op_${safeAction}_${Date.now().toString(36)}_${createShortRandomToken()}`;
}

function sanitizeAuditFilename(raw) {
  if (typeof raw !== 'string') {
    return null;
  }
  const base = raw.split(/[\\/]/).pop() || '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
  return cleaned || null;
}

function sortClassrooms(rows) {
  return [...rows].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) {
      return orderDiff;
    }
    return String(a.name || '').localeCompare(String(b.name || ''), 'th');
  });
}

function sortStudents(rows) {
  return [...rows].sort((a, b) => {
    const numDiff = (a.number ?? 0) - (b.number ?? 0);
    if (numDiff !== 0) {
      return numDiff;
    }
    return String(a.studentId || '').localeCompare(String(b.studentId || ''), 'en');
  });
}

function assertContext(courseId, teacherUid) {
  if (!isSafeDocId(courseId, 80)) {
    throw createDomainError('validation/invalid-input', 'ไม่พบรหัสรายวิชาที่ถูกต้อง');
  }
  if (typeof teacherUid !== 'string' || teacherUid.trim() === '') {
    throw createDomainError('permission-denied');
  }
}

export const MAX_ENROLLMENT_BATCH = 200;

export function createStudentService({
  storeClient,
  courseId,
  teacherUid,
  gasApi = gas,
  cacheStore = cache,
}) {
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

  async function listClassrooms({ includeInactive = true } = {}) {
    const rows = await storeClient.listClassrooms(normalizedCourseId);
    const filtered = includeInactive ? rows : rows.filter((row) => row.active === true);
    return sortClassrooms(filtered);
  }

  async function createClassroom(input = {}) {
    const validated = validateClassroomInput({
      name: input.name,
      sortOrder: input.sortOrder,
      active: input.active === undefined ? true : input.active,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, validated.errors);
    }

    const classroomId =
      input.classroomId !== undefined ? String(input.classroomId).trim() : generateClassroomId();
    if (!isSafeDocId(classroomId, 60)) {
      throw createDomainError('validation/invalid-input', 'รหัสห้องเรียนไม่ถูกต้อง', {
        classroomId: 'รหัสห้องเรียนไม่ถูกต้อง',
      });
    }

    const existingClassrooms = await storeClient.listClassrooms(normalizedCourseId);
    const targetKey = normalizeClassroomNameKey(validated.value.name);
    const duplicate = existingClassrooms.some(
      (room) => normalizeClassroomNameKey(room.name) === targetKey
    );
    if (duplicate) {
      throw createDomainError('student/duplicate-classroom-name', null, {
        name: 'มีห้องเรียนชื่อนี้อยู่แล้วในรายวิชานี้',
      });
    }

    const payload = {
      name: validated.value.name,
      sortOrder: validated.value.sortOrder,
      active: validated.value.active,
    };

    await storeClient.runTransaction(async (tx) => {
      const existing = await tx.getClassroom(normalizedCourseId, classroomId);
      if (existing) {
        throw createDomainError('student/duplicate-classroom-id');
      }
      tx.setClassroom(normalizedCourseId, classroomId, payload);
      const audit = buildAuditPayload('create_classroom', classroomId, {
        name: payload.name,
        sortOrder: payload.sortOrder,
        active: payload.active,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
    });

    return { id: classroomId, ...payload };
  }

  async function updateClassroom(classroomId, input = {}) {
    const cleanId = typeof classroomId === 'string' ? classroomId.trim() : '';
    if (!isSafeDocId(cleanId, 60)) {
      throw createDomainError('student/classroom-not-found');
    }

    const validated = validateClassroomInput({
      name: input.name,
      sortOrder: input.sortOrder,
      active: input.active === undefined ? true : input.active,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, validated.errors);
    }

    const existingClassrooms = await storeClient.listClassrooms(normalizedCourseId);
    const targetKey = normalizeClassroomNameKey(validated.value.name);
    const duplicate = existingClassrooms.some(
      (room) => room.id !== cleanId && normalizeClassroomNameKey(room.name) === targetKey
    );
    if (duplicate) {
      throw createDomainError('student/duplicate-classroom-name', null, {
        name: 'มีห้องเรียนชื่อนี้อยู่แล้วในรายวิชานี้',
      });
    }

    let updated = null;
    await storeClient.runTransaction(async (tx) => {
      const existing = await tx.getClassroom(normalizedCourseId, cleanId);
      if (!existing) {
        throw createDomainError('student/classroom-not-found');
      }

      const nextActive = input.active === undefined ? existing.active : validated.value.active;
      const payload = {
        name: validated.value.name,
        sortOrder: validated.value.sortOrder,
        active: nextActive,
      };

      tx.setClassroom(normalizedCourseId, cleanId, payload);
      const audit = buildAuditPayload('update_classroom', cleanId, {
        name: payload.name,
        sortOrder: payload.sortOrder,
        active: payload.active,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
      updated = { id: cleanId, ...payload };
    });

    return updated;
  }

  async function setClassroomActive(classroomId, active) {
    const cleanId = typeof classroomId === 'string' ? classroomId.trim() : '';
    if (!isSafeDocId(cleanId, 60)) {
      throw createDomainError('student/classroom-not-found');
    }
    if (typeof active !== 'boolean') {
      throw createDomainError('validation/invalid-input', 'สถานะห้องเรียนต้องเป็นค่าจริงหรือเท็จ');
    }

    let updated = null;
    await storeClient.runTransaction(async (tx) => {
      const existing = await tx.getClassroom(normalizedCourseId, cleanId);
      if (!existing) {
        throw createDomainError('student/classroom-not-found');
      }

      const payload = {
        name: existing.name,
        sortOrder: existing.sortOrder,
        active,
      };
      tx.setClassroom(normalizedCourseId, cleanId, payload);
      const action = active ? 'reactivate_classroom' : 'archive_classroom';
      const audit = buildAuditPayload(action, cleanId, {
        name: payload.name,
        active,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
      updated = { id: cleanId, ...payload };
    });

    return updated;
  }

  async function listStudents({ classroomId = null, includeInactive = true } = {}) {
    const cleanRoomId =
      typeof classroomId === 'string' && classroomId.trim() !== '' ? classroomId.trim() : null;
    const rows = await storeClient.listStudents(normalizedCourseId, {
      classroomId: cleanRoomId,
    });
    const filtered = includeInactive ? rows : rows.filter((row) => row.active === true);
    return sortStudents(filtered);
  }

  async function createStudent(input = {}) {
    const validated = validateStudentInput({
      studentId: input.studentId,
      fullName: input.fullName,
      classroomId: input.classroomId,
      number: input.number,
      active: input.active === undefined ? true : input.active,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, validated.errors);
    }

    const { studentId, fullName, classroomId, number, active } = validated.value;
    const payload = {
      studentId,
      fullName,
      classroomId,
      number,
      boundUid: null,
      active,
    };

    await storeClient.runTransaction(async (tx) => {
      const classroom = await tx.getClassroom(normalizedCourseId, classroomId);
      if (!classroom) {
        throw createDomainError('student/classroom-not-found', null, {
          classroomId: 'ไม่พบห้องเรียนที่เลือกในรายวิชานี้',
        });
      }
      if (!classroom.active) {
        throw createDomainError('student/classroom-inactive', null, {
          classroomId: 'ห้องเรียนที่เลือกถูกปิดใช้งานแล้ว กรุณาเลือกห้องเรียนอื่น',
        });
      }

      const existing = await tx.getStudent(normalizedCourseId, studentId);
      if (existing) {
        throw createDomainError('student/duplicate-student-id', null, {
          studentId: 'มีรหัสนักเรียนนี้อยู่ในทะเบียนแล้ว',
        });
      }

      tx.setStudent(normalizedCourseId, studentId, payload);
      const audit = buildAuditPayload('create_student', studentId, {
        classroomId,
        number,
        active,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
    });

    return payload;
  }

  async function updateStudent(studentId, input = {}) {
    if (typeof studentId !== 'string' || !isSafeDocId(studentId, 40)) {
      throw createDomainError('student/not-found');
    }
    const cleanStudentId = studentId.trim();

    const validated = validateStudentInput({
      studentId: cleanStudentId,
      fullName: input.fullName,
      classroomId: input.classroomId,
      number: input.number,
      active: true,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, validated.errors);
    }

    const { fullName, classroomId, number } = validated.value;
    let updatedStudent = null;
    let draftSynced = false;

    await storeClient.runTransaction(async (tx) => {
      const existing = await tx.getStudent(normalizedCourseId, cleanStudentId);
      if (!existing) {
        throw createDomainError('student/not-found');
      }

      const targetClassroom = await tx.getClassroom(normalizedCourseId, classroomId);
      if (!targetClassroom) {
        throw createDomainError('student/classroom-not-found', null, {
          classroomId: 'ไม่พบห้องเรียนที่เลือกในรายวิชานี้',
        });
      }

      const classroomChanged = existing.classroomId !== classroomId;
      if (classroomChanged && !targetClassroom.active) {
        throw createDomainError('student/classroom-inactive', null, {
          classroomId: 'ไม่สามารถย้ายไปยังห้องเรียนที่ปิดใช้งานได้',
        });
      }

      const boundUid =
        typeof existing.boundUid === 'string' && existing.boundUid.trim() !== ''
          ? existing.boundUid.trim()
          : null;

      let existingDraft = null;
      if (classroomChanged && typeof tx.getScoreDraft === 'function') {
        existingDraft = await tx.getScoreDraft(normalizedCourseId, cleanStudentId);
      }

      const nextStudent = {
        studentId: existing.studentId,
        fullName,
        classroomId,
        number,
        boundUid,
        active: Boolean(existing.active),
      };

      const shouldSyncDraft =
        classroomChanged &&
        existingDraft !== null &&
        existingDraft.classroomId !== classroomId &&
        typeof tx.setScoreDraft === 'function';

      tx.setStudent(normalizedCourseId, cleanStudentId, nextStudent);

      if (shouldSyncDraft) {
        const prevVersion =
          Number.isInteger(existingDraft.version) && existingDraft.version >= 1
            ? existingDraft.version
            : 0;
        tx.setScoreDraft(normalizedCourseId, cleanStudentId, {
          studentId: existingDraft.studentId || cleanStudentId,
          classroomId,
          scores: existingDraft.scores && typeof existingDraft.scores === 'object' ? existingDraft.scores : {},
          version: prevVersion + 1,
          updatedBy: normalizedTeacherUid,
          gradeConfirmation: existingDraft.gradeConfirmation ?? null,
        });
      }

      const action = classroomChanged ? 'move_student_classroom' : 'update_student';
      const audit = buildAuditPayload(action, cleanStudentId, {
        classroomId,
        previousClassroomId: existing.classroomId,
        numberChanged: existing.number !== number,
        fullNameChanged: existing.fullName !== fullName,
        draftSynced: shouldSyncDraft,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);

      updatedStudent = nextStudent;
      draftSynced = shouldSyncDraft;
    });

    return {
      student: updatedStudent,
      enrollmentSynced: false,
      draftSynced,
    };
  }

  async function setStudentActive(studentId, active) {
    if (typeof studentId !== 'string' || !isSafeDocId(studentId, 40)) {
      throw createDomainError('student/not-found');
    }
    if (typeof active !== 'boolean') {
      throw createDomainError('validation/invalid-input', 'สถานะนักเรียนต้องเป็นค่าจริงหรือเท็จ');
    }
    const cleanStudentId = studentId.trim();

    let updated = null;
    await storeClient.runTransaction(async (tx) => {
      const existing = await tx.getStudent(normalizedCourseId, cleanStudentId);
      if (!existing) {
        throw createDomainError('student/not-found');
      }
      const nextStudent = {
        studentId: existing.studentId,
        fullName: existing.fullName,
        classroomId: existing.classroomId,
        number: existing.number,
        boundUid: null,
        active,
      };
      // Course-level: the adapter turns this into enrollments.set enroll|deactivate for this course.
      tx.setStudent(normalizedCourseId, cleanStudentId, nextStudent);
      updated = nextStudent;
    });

    return updated;
  }

  /**
   * Imports a roster into this course with one `roster.import` call per 150 rows.
   * New IDs are created and enrolled; an existing student whose room, number and name match is
   * enrolled; IDs already active in this course or whose details differ are skipped and reported
   * (the original rule: never overwrite an existing record during import).
   */
  async function importRosterStudents(rows, { filename = null, onProgress = null } = {}) {
    void filename;
    if (!Array.isArray(rows) || rows.length === 0) {
      throw createDomainError('student/empty-import');
    }

    const validatedRows = [];
    const seenIds = new Set();
    for (const row of rows) {
      const validated = validateStudentInput({
        studentId: row?.studentId,
        fullName: row?.fullName,
        classroomId: row?.classroomId,
        number: row?.number,
        active: true,
      });
      if (!validated.valid) {
        throw createDomainError('validation/invalid-input', null, validated.errors);
      }
      if (seenIds.has(validated.value.studentId)) {
        throw createDomainError('student/duplicate-student-id');
      }
      seenIds.add(validated.value.studentId);
      validatedRows.push(validated.value);
    }

    await cacheStore.ensureLoaded();
    for (const roomId of new Set(validatedRows.map((item) => item.classroomId))) {
      const room = cacheStore.find('Classrooms', roomId);
      if (!room) throw createDomainError('student/classroom-not-found');
      if (!room.active) throw createDomainError('student/classroom-inactive');
    }

    // Plan 4.3: an ID that already exists with a different room, number or name (or a student who left
    // school) stops the whole import so the teacher can fix the file; nothing is written.
    const importable = [];
    const skippedConflicts = [];
    const mismatches = [];
    for (const item of validatedRows) {
      const existing = cacheStore.find('Students', item.studentId);
      const enrollment = existing?.enrollments.find((entry) => entry.courseId === normalizedCourseId);
      const sameDetails = existing && existing.active && existing.classroomId === item.classroomId &&
        existing.number === item.number && existing.fullName === item.fullName;
      if (existing && !sameDetails) {
        mismatches.push(item.studentId);
      } else if (enrollment?.active) {
        skippedConflicts.push(item.studentId);
      } else {
        importable.push({ id: item.studentId, classroomId: item.classroomId, number: item.number,
          fullName: item.fullName });
      }
    }
    if (mismatches.length > 0) {
      const shown = mismatches.slice(0, 10).join(', ');
      const more = mismatches.length > 10 ? ` และอีก ${mismatches.length - 10} คน` : '';
      throw createDomainError('student/roster-conflict',
        `ไม่ได้นำเข้า: รหัส ${shown}${more} มีอยู่ในระบบแล้วแต่ห้อง เลขที่ หรือชื่อไม่ตรงกับไฟล์ (หรือออกจากโรงเรียนแล้ว) ` +
        'กรุณาแก้ไฟล์ให้ตรงกับข้อมูลเดิม หรือแก้ข้อมูลนักเรียนก่อน แล้วนำเข้าใหม่');
    }
    if (importable.length === 0) {
      throw createDomainError('student/roster-conflict',
        `นักเรียนทั้ง ${skippedConflicts.length} คนในไฟล์ลงทะเบียนในรายวิชานี้อยู่แล้ว ไม่มีข้อมูลใหม่ให้นำเข้า`);
    }

    const chunks = [];
    for (let i = 0; i < importable.length; i += 150) {
      chunks.push(importable.slice(i, i + 150));
    }
    const totalItems = validatedRows.length;
    const totalBatches = Math.max(1, chunks.length);
    const emitImportProgress = (payload) => {
      if (typeof onProgress === 'function') {
        safeInvokeProgress(onProgress, Object.freeze(payload));
      }
    };
    const progressPayload = (phase, label, processedItems, completedBatches, extra = {}) => ({
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      phase,
      label,
      detail: formatBatchProgress({
        mode: PROGRESS_MODE.COMMITTED_BATCH,
        verb: 'นำเข้าสำเร็จ',
        itemUnit: 'คน',
        batchUnit: 'ชุด',
        completedItems: processedItems,
        totalItems,
        completedBatches,
        totalBatches,
      }),
      completed: processedItems,
      total: totalItems,
      percent: Math.min(100, Math.round((processedItems / totalItems) * 100)),
      completedItems: processedItems,
      totalItems,
      completedBatches,
      totalBatches,
      failedItems: 0,
      finalizing: false,
      finalized: false,
      ...extra,
    });

    emitImportProgress(progressPayload('import_start', 'กำลังนำเข้าข้อมูลนักเรียน...', 0, 0));
    const importedIds = [];
    for (let index = 0; index < chunks.length; index += 1) {
      try {
        await gasApi.importRoster(normalizedCourseId, chunks[index]);
      } catch (error) {
        const processed = importedIds.length + skippedConflicts.length;
        emitImportProgress(progressPayload('import_error', 'การนำเข้าข้อมูลนักเรียนหยุดชะงัก', processed, index, {
          percent: Math.min(99, Math.round((processed / totalItems) * 100)),
          failedItems: chunks[index].length,
        }));
        if (importedIds.length > 0) {
          error.partialResult = { importedCount: importedIds.length, importedIds, skippedConflicts };
        }
        throw error;
      }
      importedIds.push(...chunks[index].map((item) => item.id));
    }
    const detail = skippedConflicts.length > 0
      ? `นำเข้าใหม่ ${importedIds.length} คน · ข้ามรหัสที่ลงทะเบียนในรายวิชานี้อยู่แล้ว ${skippedConflicts.length} คน`
      : null;
    emitImportProgress({
      ...progressPayload('import_complete', 'นำเข้าข้อมูลนักเรียนเสร็จสมบูรณ์', totalItems, totalBatches,
        { finalized: true }),
      ...(detail ? { detail } : {}),
    });

    return {
      importedCount: importedIds.length,
      importedIds,
      skippedConflicts,
      chunkCount: chunks.length,
    };
  }

  /** Students in the school who are not enrolled in this course yet (for "add from other courses"). */
  async function listEnrollableStudents() {
    await cacheStore.ensureLoaded();
    return sortStudents(
      cacheStore.rows('Students')
        .filter((student) => student.active && !student.enrollments.some((entry) => entry.courseId === normalizedCourseId))
        .map((student) => ({
          id: student.id,
          studentId: student.id,
          fullName: student.fullName,
          classroomId: student.classroomId,
          number: student.number,
          enrollmentCount: student.enrollments.length,
        }))
    );
  }

  /**
   * Student IDs that already have a non-pending score or private note in this course.
   * Mirrors the server's `HAS_SCORES` predicate in `gas/application.js` for pre-confirmation UX;
   * the server remains the authoritative guard on every write.
   */
  async function listStudentIdsWithScores() {
    await cacheStore.ensureLoaded();
    const assessments = cacheStore.rows('Assessments') || [];
    const scores = cacheStore.rows('Scores') || [];
    const courseAssessmentIds = new Set(
      assessments
        .filter((row) => row && row.courseId === normalizedCourseId)
        .map((row) => row.id)
    );
    const withScores = new Set();
    for (const row of scores) {
      if (!row || !courseAssessmentIds.has(row.assessmentId)) {
        continue;
      }
      const status = typeof row.status === 'string' ? row.status : 'pending';
      const privateNote = typeof row.privateNote === 'string' ? row.privateNote : '';
      if (status !== 'pending' || privateNote !== '') {
        withScores.add(row.studentId);
      }
    }
    return withScores;
  }

  function normalizeUniqueStudentIds(studentIds) {
    if (
      !Array.isArray(studentIds) ||
      studentIds.some((id) => typeof id !== 'string' || !isSafeDocId(id, 40))
    ) {
      throw createDomainError('validation/invalid-input', `กรุณาเลือกนักเรียน 1–${MAX_ENROLLMENT_BATCH} คน`);
    }
    const uniqueIds = [...new Set(studentIds.map((id) => id.trim()))];
    if (uniqueIds.length === 0 || uniqueIds.length > MAX_ENROLLMENT_BATCH) {
      throw createDomainError('validation/invalid-input', `กรุณาเลือกนักเรียน 1–${MAX_ENROLLMENT_BATCH} คน`);
    }
    return uniqueIds;
  }

  async function enrollStudents(studentIds) {
    const uniqueIds = normalizeUniqueStudentIds(studentIds);
    return gasApi.setEnrollments(normalizedCourseId, uniqueIds, 'enroll');
  }

  /** Reactivates inactive enrollments in this course (requires Student Portal OFF per GAS-OD03). */
  async function reactivateStudents(studentIds) {
    return enrollStudents(studentIds);
  }

  /** Deactivates selected students in this course only; scores and other courses remain intact. */
  async function deactivateStudents(studentIds) {
    const uniqueIds = normalizeUniqueStudentIds(studentIds);
    return gasApi.setEnrollments(normalizedCourseId, uniqueIds, 'deactivate');
  }

  /** Removes selected students from this course entirely. Allowed only while none have recorded scores here. */
  async function withdrawStudents(studentIds) {
    const uniqueIds = normalizeUniqueStudentIds(studentIds);
    return gasApi.setEnrollments(normalizedCourseId, uniqueIds, 'withdraw');
  }

  /** Removes one student from this course entirely. Allowed only while they have no scores here. */
  async function withdrawStudent(studentId) {
    return withdrawStudents([studentId]);
  }

  /** "Left school": closes the student in every course; the record and scores stay for backups. */
  async function setStudentSchoolActive(studentId, active) {
    if (typeof active !== 'boolean') {
      throw createDomainError('validation/invalid-input', 'สถานะนักเรียนต้องเป็นค่าจริงหรือเท็จ');
    }
    await cacheStore.ensureLoaded();
    const existing = cacheStore.find('Students', studentId);
    if (!existing) throw createDomainError('student/not-found');
    if (existing.active === active) return existing;
    await gasApi.saveRecord('Students', studentId, {
      classroomId: existing.classroomId,
      number: existing.number,
      fullName: existing.fullName,
      active,
    });
    return cacheStore.find('Students', studentId);
  }

  return {
    listClassrooms,
    createClassroom,
    updateClassroom,
    setClassroomActive,
    listStudents,
    listStudentIdsWithScores,
    createStudent,
    updateStudent,
    setStudentActive,
    importRosterStudents,
    listEnrollableStudents,
    enrollStudents,
    reactivateStudents,
    deactivateStudents,
    withdrawStudent,
    withdrawStudents,
    setStudentSchoolActive,
  };
}

export function createDefaultStudentService({ courseId, teacherUid }) {
  return createStudentService({ storeClient: getGasStoreClient(), courseId, teacherUid });
}
