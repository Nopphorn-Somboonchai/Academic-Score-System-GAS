import { getGasStoreClient } from '../api/gas-store.js';
import {
  EXPORT_FORMATS,
  EXPORT_SOURCES,
  MAX_EXPORT_COLUMNS,
  validateColumnLabel,
} from '../utils/export-builder.js';
import { isSafeDocId } from '../utils/validation.js';
import {
  PROGRESS_MODE,
  formatBatchProgress,
  runTrackedParallel,
  safeInvokeProgress,
} from '../utils/progress-tracker.js';

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const MAX_PRESET_NAME_LENGTH = 80;
const MAX_FIELD_ID_LENGTH = 120;
const MAX_VARIANT_LENGTH = 40;

const EXPORT_ERROR_TABLE = Object.freeze({
  'validation/invalid-input': Object.freeze({
    message: 'ข้อมูลการตั้งค่าส่งออกหรือ Preset ไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง',
    recoverable: true,
  }),
  'export/course-not-found': Object.freeze({
    message: 'ไม่พบข้อมูลรายวิชานี้ในระบบ',
    recoverable: false,
  }),
  'export/preset-not-found': Object.freeze({
    message: 'ไม่พบ Preset ที่ต้องการแก้ไขหรือลบ อาจถูกลบไปแล้ว',
    recoverable: true,
  }),
  'permission-denied': Object.freeze({
    message: 'ไม่มีสิทธิ์เข้าถึงหรือส่งออกข้อมูลในรายวิชานี้',
    recoverable: false,
  }),
  unavailable: Object.freeze({
    message: 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่',
    recoverable: true,
  }),
});

const FALLBACK_EXPORT_ERROR = Object.freeze({
  code: 'export/unknown',
  message: 'ไม่สามารถโหลดข้อมูล จัดการ Preset หรือส่งออกไฟล์ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
  recoverable: true,
});

function createDomainError(code, customMessage = null) {
  const mapped = EXPORT_ERROR_TABLE[code] || FALLBACK_EXPORT_ERROR;
  const err = new Error(customMessage || mapped.message);
  err.name = 'ExportServiceError';
  err.code = code;
  err.recoverable = mapped.recoverable;
  err.isExportServiceError = true;
  return err;
}

export function mapExportServiceError(error) {
  if (error?.isApiError) {
    return { code: error.code, message: error.message, recoverable: error.recoverable, fieldErrors: null };
  }
  if (error?.isExportServiceError) {
    return {
      code: error.code,
      message: error.message,
      recoverable: Boolean(error.recoverable),
    };
  }
  const rawCode = typeof error?.code === 'string' ? error.code.trim() : '';
  const entry = EXPORT_ERROR_TABLE[rawCode];
  if (entry) {
    return {
      code: rawCode,
      message: entry.message,
      recoverable: entry.recoverable,
    };
  }
  return { ...FALLBACK_EXPORT_ERROR };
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

function sortClassrooms(rows) {
  return [...(rows || [])].sort((a, b) => {
    const diff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    return diff !== 0 ? diff : String(a.name || '').localeCompare(String(b.name || ''), 'th');
  });
}

function sortChapters(rows) {
  return [...(rows || [])].sort((a, b) => {
    const diff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    return diff !== 0 ? diff : String(a.title || '').localeCompare(String(b.title || ''), 'th');
  });
}

function sortAssessments(rows, chapters = []) {
  const chapterOrder = new Map();
  sortChapters(chapters).forEach((ch, idx) => chapterOrder.set(ch.id, idx));
  return [...(rows || [])].sort((a, b) => {
    const chA = a.chapterId ?? null;
    const chB = b.chapterId ?? null;
    const idxA = chA === null ? Number.MAX_SAFE_INTEGER : (chapterOrder.get(chA) ?? Number.MAX_SAFE_INTEGER - 1);
    const idxB = chB === null ? Number.MAX_SAFE_INTEGER : (chapterOrder.get(chB) ?? Number.MAX_SAFE_INTEGER - 1);
    if (idxA !== idxB) return idxA - idxB;
    const diff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    return diff !== 0 ? diff : String(a.id || '').localeCompare(String(b.id || ''), 'en');
  });
}

function sortStudents(rows) {
  return [...(rows || [])].sort((a, b) => {
    const diff = (a.number ?? 0) - (b.number ?? 0);
    return diff !== 0 ? diff : String(a.studentId || '').localeCompare(String(b.studentId || ''), 'en');
  });
}

function sortPresets(rows) {
  return [...(rows || [])].sort((a, b) =>
    String(a.name || '').localeCompare(String(b.name || ''), 'th')
  );
}

function indexByStudentId(rows) {
  const map = {};
  for (const row of rows || []) {
    if (row?.studentId) {
      map[row.studentId] = row;
    }
  }
  return map;
}

export function validateExportPresetInput(input = {}) {
  const rawName = typeof input?.name === 'string' ? input.name.trim() : '';
  if (rawName.length === 0 || rawName.length > MAX_PRESET_NAME_LENGTH || CONTROL_CHAR_PATTERN.test(rawName)) {
    return {
      valid: false,
      value: null,
      error: `ชื่อ Preset ต้องเป็นข้อความยาว 1–${MAX_PRESET_NAME_LENGTH} ตัวอักษร และไม่มีอักขระควบคุม`,
    };
  }

  const format = input?.format;
  if (format !== EXPORT_FORMATS.XLSX && format !== EXPORT_FORMATS.CSV) {
    return { valid: false, value: null, error: 'รูปแบบไฟล์ของ Preset ต้องเป็น xlsx หรือ csv' };
  }

  const source = input?.source;
  if (source !== EXPORT_SOURCES.PUBLISHED && source !== EXPORT_SOURCES.DRAFT) {
    return { valid: false, value: null, error: 'แหล่งข้อมูลของ Preset ต้องเป็น published หรือ draft' };
  }

  if (typeof input?.splitRooms !== 'boolean') {
    return { valid: false, value: null, error: 'ตัวเลือกแยก Sheet ตามห้องไม่ถูกต้อง' };
  }
  const splitRooms = format === EXPORT_FORMATS.XLSX ? input.splitRooms : false;

  if (!Array.isArray(input?.columns) || input.columns.length === 0) {
    return { valid: false, value: null, error: 'Preset ต้องมีคอลัมน์ที่เลือกอย่างน้อย 1 คอลัมน์' };
  }
  if (input.columns.length > MAX_EXPORT_COLUMNS) {
    return { valid: false, value: null, error: `Preset รองรับได้สูงสุด ${MAX_EXPORT_COLUMNS} คอลัมน์` };
  }

  const normalizedColumns = [];
  for (let i = 0; i < input.columns.length; i += 1) {
    const col = input.columns[i];
    const fieldId = typeof col?.fieldId === 'string' ? col.fieldId.trim() : '';
    const variant = typeof col?.variant === 'string' ? col.variant.trim() : '';
    const labelCheck = validateColumnLabel(col?.label);
    if (
      fieldId.length === 0 ||
      fieldId.length > MAX_FIELD_ID_LENGTH ||
      CONTROL_CHAR_PATTERN.test(fieldId) ||
      variant.length === 0 ||
      variant.length > MAX_VARIANT_LENGTH ||
      CONTROL_CHAR_PATTERN.test(variant) ||
      !labelCheck.valid
    ) {
      return {
        valid: false,
        value: null,
        error: `คอลัมน์ลำดับที่ ${i + 1} ใน Preset ไม่ถูกต้อง: ${labelCheck.error || 'รหัสฟิลด์ไม่ถูกต้อง'}`,
      };
    }
    normalizedColumns.push({
      fieldId,
      label: labelCheck.value,
      variant,
    });
  }

  return {
    valid: true,
    value: {
      name: rawName,
      columns: normalizedColumns,
      format,
      splitRooms,
      source,
    },
    error: null,
  };
}

export function createExportService({ storeClient, courseId, teacherUid }) {
  if (!isSafeDocId(courseId, 80)) {
    throw createDomainError('validation/invalid-input', 'ไม่พบรหัสรายวิชาที่ถูกต้อง');
  }
  if (typeof teacherUid !== 'string' || teacherUid.trim() === '') {
    throw createDomainError('permission-denied');
  }
  const normalizedCourseId = courseId.trim();
  const normalizedTeacherUid = teacherUid.trim();

  function buildAuditPayload(action, targetId, operationId, changes) {
    const logId = `${operationId}_${createShortRandomToken()}`.slice(0, 120);
    return {
      logId,
      data: {
        actorUid: normalizedTeacherUid,
        action,
        targetId: String(targetId).slice(0, 120),
        courseId: normalizedCourseId,
        operationId,
        changes,
        result: 'ok',
      },
    };
  }

  async function loadScoreSource(source = EXPORT_SOURCES.DRAFT, { onProgress = null } = {}) {
    const normalizedSource = source === EXPORT_SOURCES.DRAFT ? EXPORT_SOURCES.DRAFT : EXPORT_SOURCES.PUBLISHED;
    const isPublished = normalizedSource === EXPORT_SOURCES.PUBLISHED;
    const totalReads = isPublished ? 2 : 1;
    const label = isPublished ? 'กำลังโหลดคะแนนที่เผยแพร่แล้ว...' : 'กำลังโหลดคะแนนร่างล่าสุด...';
    const doneLabel = isPublished ? 'โหลดคะแนนที่เผยแพร่แล้วเสร็จสมบูรณ์' : 'โหลดคะแนนร่างล่าสุดเสร็จสมบูรณ์';

    const emitSource = (completed, finalized = false) => {
      if (typeof onProgress !== 'function') return;
      safeInvokeProgress(
        onProgress,
        Object.freeze({
          mode: PROGRESS_MODE.TASK_BASED,
          phase: finalized ? 'load_source_complete' : 'load_source',
          label: finalized ? doneLabel : label,
          detail: formatBatchProgress({
            mode: PROGRESS_MODE.TASK_BASED,
            actionLabel: 'โหลดแล้ว',
            unitLabel: 'รายการ',
            completed,
            total: totalReads,
          }),
          completed,
          total: totalReads,
          percent: Math.min(100, Math.round((completed / totalReads) * 100)),
          finalizing: false,
          finalized,
        })
      );
    };

    emitSource(0, false);
    if (isPublished) {
      const [publishedStructure, rawPublished] = await runTrackedParallel(
        [
          () => storeClient.getPublishedStructure(normalizedCourseId),
          () => storeClient.listPublishedScores(normalizedCourseId),
        ],
        {
          onProgress(p) {
            if (p.failed === 0 && p.completed < totalReads) {
              emitSource(p.completed, false);
            }
          },
        }
      );
      emitSource(totalReads, true);
      return {
        source: EXPORT_SOURCES.PUBLISHED,
        publishedStructure: publishedStructure || null,
        publishedByStudentId: indexByStudentId(rawPublished),
      };
    }

    const rawDrafts = await storeClient.listScoreDrafts(normalizedCourseId);
    emitSource(totalReads, true);
    return {
      source: EXPORT_SOURCES.DRAFT,
      draftsByStudentId: indexByStudentId(rawDrafts),
    };
  }

  async function loadExportWorkspace({ source = EXPORT_SOURCES.DRAFT, onProgress = null } = {}) {
    const normalizedSource = source === EXPORT_SOURCES.DRAFT ? EXPORT_SOURCES.DRAFT : EXPORT_SOURCES.PUBLISHED;
    const isPublished = normalizedSource === EXPORT_SOURCES.PUBLISHED;
    const tasks = [
      () => storeClient.getCourse(normalizedCourseId),
      () => storeClient.listClassrooms(normalizedCourseId),
      () => storeClient.listChapters(normalizedCourseId),
      () => storeClient.listAssessments(normalizedCourseId),
      () => storeClient.getGradingPolicy(normalizedCourseId),
      () => storeClient.listStudents(normalizedCourseId),
      () => storeClient.listExportPresets(normalizedCourseId, normalizedTeacherUid),
      ...(isPublished
        ? [
            () => storeClient.getPublishedStructure(normalizedCourseId),
            () => storeClient.listPublishedScores(normalizedCourseId),
          ]
        : [() => storeClient.listScoreDrafts(normalizedCourseId)]),
    ];
    const totalReads = tasks.length;
    const emitLoad = (completed, finalized = false) => {
      if (typeof onProgress !== 'function') return;
      safeInvokeProgress(
        onProgress,
        Object.freeze({
          mode: PROGRESS_MODE.TASK_BASED,
          phase: finalized ? 'load_export_complete' : 'load_export_workspace',
          label: finalized ? 'โหลดข้อมูลสำหรับส่งออกเสร็จสมบูรณ์' : 'กำลังโหลดข้อมูลสำหรับส่งออกไฟล์...',
          detail: formatBatchProgress({
            mode: PROGRESS_MODE.TASK_BASED,
            actionLabel: 'โหลดแล้ว',
            unitLabel: 'รายการ',
            completed,
            total: totalReads,
          }),
          completed,
          total: totalReads,
          percent: Math.min(100, Math.round((completed / totalReads) * 100)),
          finalizing: false,
          finalized,
        })
      );
    };

    emitLoad(0, false);
    const results = await runTrackedParallel(tasks, {
      onProgress(p) {
        if (p.failed === 0 && p.completed < totalReads) {
          emitLoad(p.completed, false);
        }
      },
    });
    const [course, rawClassrooms, rawChapters, rawAssessments, gradingPolicy, rawStudents, rawPresets] = results;

    if (!course) {
      throw createDomainError('export/course-not-found');
    }

    const classrooms = sortClassrooms(rawClassrooms).filter((r) => r.active === true);
    const chapters = sortChapters(rawChapters);
    const assessments = sortAssessments(rawAssessments, chapters);
    const students = sortStudents(rawStudents);
    const presets = sortPresets(rawPresets);

    const publishedStructure = isPublished ? results[7] || null : null;
    const publishedByStudentId = isPublished ? indexByStudentId(results[8]) : null;
    const draftsByStudentId = isPublished ? null : indexByStudentId(results[7]);

    emitLoad(totalReads, true);

    return {
      course,
      classrooms,
      chapters,
      assessments,
      gradingPolicy: gradingPolicy || null,
      students,
      presets,
      source: normalizedSource,
      publishedStructure,
      publishedByStudentId,
      draftsByStudentId,
    };
  }

  async function saveExportPreset({
    presetId = null,
    name,
    columns,
    format,
    splitRooms = false,
    source = EXPORT_SOURCES.DRAFT,
  } = {}) {
    const validation = validateExportPresetInput({
      name,
      columns,
      format,
      splitRooms: Boolean(splitRooms),
      source,
    });
    if (!validation.valid) {
      throw createDomainError('validation/invalid-input', validation.error);
    }

    const isUpdate = presetId !== null && presetId !== undefined && String(presetId).trim() !== '';
    let resolvedId = null;
    if (isUpdate) {
      const cleanId = String(presetId).trim();
      if (!isSafeDocId(cleanId, 80)) {
        throw createDomainError('validation/invalid-input', 'รหัส Preset ไม่ถูกต้อง');
      }
      resolvedId = cleanId;
    } else {
      resolvedId = `preset_${Date.now().toString(36)}_${createShortRandomToken()}`;
    }

    const payload = {
      name: validation.value.name,
      ownerUid: normalizedTeacherUid,
      columns: validation.value.columns,
      format: validation.value.format,
      splitRooms: validation.value.splitRooms,
      source: validation.value.source,
    };

    const opId = createOperationId('save_export_preset');
    await storeClient.runTransaction(async (tx) => {
      if (isUpdate) {
        const existing = await tx.getExportPreset(normalizedCourseId, resolvedId);
        if (!existing) {
          throw createDomainError('export/preset-not-found');
        }
        if (existing.ownerUid !== normalizedTeacherUid) {
          throw createDomainError('permission-denied');
        }
      }
      tx.setExportPreset(normalizedCourseId, resolvedId, payload);
      const audit = buildAuditPayload('save_export_preset', resolvedId, opId, {
        presetId: resolvedId,
        isUpdate,
        columnCount: payload.columns.length,
        format: payload.format,
        source: payload.source,
        splitRooms: payload.splitRooms,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
    });

    return {
      id: resolvedId,
      ...payload,
    };
  }

  async function deleteExportPreset({ presetId } = {}) {
    const cleanId = typeof presetId === 'string' ? presetId.trim() : '';
    if (!isSafeDocId(cleanId, 80)) {
      throw createDomainError('validation/invalid-input', 'รหัส Preset ไม่ถูกต้อง');
    }

    const opId = createOperationId('delete_export_preset');
    await storeClient.runTransaction(async (tx) => {
      const existing = await tx.getExportPreset(normalizedCourseId, cleanId);
      if (!existing) {
        throw createDomainError('export/preset-not-found');
      }
      if (existing.ownerUid !== normalizedTeacherUid) {
        throw createDomainError('permission-denied');
      }
      tx.deleteExportPreset(normalizedCourseId, cleanId);
      const audit = buildAuditPayload('delete_export_preset', cleanId, opId, {
        presetId: cleanId,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
    });

    return { ok: true, presetId: cleanId };
  }

  async function recordExportAudit({
    source,
    format,
    splitRooms = false,
    classroomIds = [],
    studentCount = 0,
    columnCount = 0,
    presetId = null,
  } = {}) {
    if (
      (source !== EXPORT_SOURCES.PUBLISHED && source !== EXPORT_SOURCES.DRAFT) ||
      (format !== EXPORT_FORMATS.XLSX && format !== EXPORT_FORMATS.CSV) ||
      !Number.isInteger(studentCount) ||
      studentCount <= 0 ||
      !Number.isInteger(columnCount) ||
      columnCount <= 0
    ) {
      throw createDomainError('validation/invalid-input', 'ข้อมูลสรุปการส่งออกสำหรับบันทึกประวัติไม่ถูกต้อง');
    }

    const safeRoomIds = [...new Set((classroomIds || []).map((id) => String(id).trim()).filter(Boolean))].slice(0, 50);
    const safePresetId =
      typeof presetId === 'string' && presetId.trim() !== '' && isSafeDocId(presetId.trim(), 80)
        ? presetId.trim()
        : null;

    const opId = createOperationId('export_scores');
    const audit = buildAuditPayload('export_scores', source, opId, {
      source,
      format,
      splitRooms: format === EXPORT_FORMATS.XLSX && Boolean(splitRooms),
      classroomIds: safeRoomIds,
      studentCount,
      columnCount,
      presetId: safePresetId,
    });
    await storeClient.createAuditLog(normalizedCourseId, audit.logId, audit.data);

    return {
      operationId: opId,
      loggedAt: new Date().toISOString(),
    };
  }

  return {
    loadExportWorkspace,
    loadScoreSource,
    saveExportPreset,
    deleteExportPreset,
    recordExportAudit,
  };
}

export function createDefaultExportService({ courseId, teacherUid }) {
  return createExportService({ storeClient: getGasStoreClient(), courseId, teacherUid });
}
