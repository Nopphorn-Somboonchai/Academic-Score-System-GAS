import { call } from '../api/client.js';
import { getGasStoreClient, gas } from '../api/gas-store.js';
import * as cache from '../api/store.js';
import { validateCourseMetadataInput } from '../utils/course-metadata.js';
import { summarizeStructurePlan } from '../utils/score-calculator.js';
import { isSafeDocId } from '../utils/validation.js';
import {
  PROGRESS_MODE,
  formatBatchProgress,
  runTrackedParallel,
  safeInvokeProgress,
} from '../utils/progress-tracker.js';

export const MAX_BACKUP_JSON_BYTES = 20 * 1024 * 1024;
const PLAN_TOLERANCE = 1e-9;

const BACKUP_ERROR_TABLE = Object.freeze({
  'validation/invalid-input': Object.freeze({
    message: 'ข้อมูลการตั้งค่า รายงาน หรือไฟล์สำรองไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง',
    recoverable: true,
  }),
  'backup/course-not-found': Object.freeze({
    message: 'ไม่พบข้อมูลรายวิชานี้ในระบบ',
    recoverable: false,
  }),
  'permission-denied': Object.freeze({
    message: 'ไม่มีสิทธิ์เข้าถึงรายงาน ประวัติการใช้งาน หรือการสำรอง/กู้คืนข้อมูลรายวิชานี้',
    recoverable: false,
  }),
  unavailable: Object.freeze({
    message: 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่',
    recoverable: true,
  }),
  'backup/invalid-file': Object.freeze({
    message: 'ไฟล์ที่เลือกไม่ใช่ไฟล์สำรองข้อมูล JSON ของระบบนี้ หรือไฟล์เสียหาย',
    recoverable: true,
  }),
  'backup/file-too-large': Object.freeze({
    message: 'ไฟล์สำรองข้อมูลมีขนาดใหญ่เกินกำหนด (สูงสุด 20 MB)',
    recoverable: true,
  }),
});

const FALLBACK_BACKUP_ERROR = Object.freeze({
  code: 'backup/unknown',
  message: 'ไม่สามารถดำเนินการรายงาน ตั้งค่า หรือสำรอง/กู้คืนข้อมูลได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
  recoverable: true,
});

function createDomainError(code, customMessage = null) {
  const mapped = BACKUP_ERROR_TABLE[code] || FALLBACK_BACKUP_ERROR;
  const err = new Error(customMessage || mapped.message);
  err.name = 'BackupServiceError';
  err.code = code;
  err.recoverable = mapped.recoverable;
  err.isBackupServiceError = true;
  return err;
}

export function mapBackupServiceError(error) {
  if (error?.isApiError) {
    return { code: error.code, message: error.message, recoverable: error.recoverable };
  }
  if (error?.isBackupServiceError) {
    return {
      code: error.code,
      message: error.message,
      recoverable: Boolean(error.recoverable),
    };
  }
  const rawCode = typeof error?.code === 'string' ? error.code.trim() : '';
  const entry = BACKUP_ERROR_TABLE[rawCode];
  if (entry) {
    return {
      code: rawCode,
      message: entry.message,
      recoverable: entry.recoverable,
    };
  }
  return { ...FALLBACK_BACKUP_ERROR };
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

function indexByStudentId(rows) {
  const map = {};
  for (const row of rows || []) {
    if (row?.studentId) {
      map[row.studentId] = row;
    }
  }
  return map;
}

export function createBackupService({ storeClient, courseId, teacherUid }) {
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

  function emitTaskProgress(
    onProgress,
    {
      phase,
      label,
      actionLabel = 'โหลดแล้ว',
      unitLabel = 'รายการ',
      completed,
      total,
      finalizing = false,
      finalized = false,
      detail = null,
    }
  ) {
    if (typeof onProgress !== 'function') return;
    const rawPct = total > 0 ? Math.round((completed / total) * 100) : 0;
    const percent = finalized ? 100 : Math.min(finalizing ? 99 : 100, Math.max(0, rawPct));
    safeInvokeProgress(
      onProgress,
      Object.freeze({
        mode: PROGRESS_MODE.TASK_BASED,
        phase,
        label,
        detail:
          detail ||
          formatBatchProgress({
            mode: PROGRESS_MODE.TASK_BASED,
            actionLabel,
            unitLabel,
            completed,
            total,
          }),
        completed,
        total,
        percent,
        finalizing,
        finalized,
      })
    );
  }

  async function loadDashboardSummary({ onProgress = null } = {}) {
    // UI §5 + D021: lightweight summary without reading score_drafts, published_scores, or legacy binding collections
    const hasPublishedStruct = typeof storeClient.getPublishedStructure === 'function';
    const tasks = [
      () => storeClient.getCourse(normalizedCourseId),
      () => storeClient.listClassrooms(normalizedCourseId),
      () => storeClient.listStudents(normalizedCourseId),
      () => storeClient.listChapters(normalizedCourseId),
      () => storeClient.listAssessments(normalizedCourseId),
      () => storeClient.getGradingPolicy(normalizedCourseId),
    ];
    if (hasPublishedStruct) {
      tasks.push(() => storeClient.getPublishedStructure(normalizedCourseId));
    }
    const totalReads = tasks.length;
    emitTaskProgress(onProgress, {
      phase: 'load_dashboard',
      label: 'กำลังโหลดข้อมูลภาพรวมรายวิชา...',
      completed: 0,
      total: totalReads,
    });
    const results = await runTrackedParallel(tasks, {
      onProgress(p) {
        if (p.failed === 0 && p.completed < totalReads) {
          emitTaskProgress(onProgress, {
            phase: 'load_dashboard',
            label: 'กำลังโหลดข้อมูลภาพรวมรายวิชา...',
            completed: p.completed,
            total: totalReads,
          });
        }
      },
    });
    const [course, rawClassrooms, rawStudents, rawChapters, rawAssessments, gradingPolicy] = results;
    const publishedStructure = hasPublishedStruct ? results[6] : null;

    if (!course) {
      throw createDomainError('backup/course-not-found');
    }

    const activeClassrooms = sortClassrooms(rawClassrooms).filter((r) => r.active === true);
    const activeStudents = (rawStudents || []).filter((s) => s.active === true);
    const activeChapters = sortChapters(rawChapters).filter((c) => c.active === true);
    const planSummary = summarizeStructurePlan(rawAssessments || [], course.semesterMax || 100);
    const publishedAssessmentsCount =
      publishedStructure?.assessments && typeof publishedStructure.assessments === 'object'
        ? Object.keys(publishedStructure.assessments).length
        : 0;

    emitTaskProgress(onProgress, {
      phase: 'load_dashboard_complete',
      label: 'โหลดข้อมูลภาพรวมรายวิชาเสร็จสมบูรณ์',
      completed: totalReads,
      total: totalReads,
      finalized: true,
    });

    const confirmedGrades = (rawStudents || []).filter((student) => student.active === true &&
      cache.find('Students', student.id)?.enrollments.some((entry) => entry.courseId === normalizedCourseId &&
        entry.confirmation)).length;

    return {
      course,
      portalEnabled: cache.settings()?.portalEnabled === true,
      classrooms: activeClassrooms,
      chapters: activeChapters,
      assessments: rawAssessments || [],
      gradingPolicy: gradingPolicy || null,
      publishedStructure: publishedStructure || null,
      planSummary,
      counts: {
        activeStudents: activeStudents.length,
        activeClassrooms: activeClassrooms.length,
        activeChapters: activeChapters.length,
        activeAssessments: planSummary.activeCount,
        publishedAssessmentsCount,
        gradingPolicyConfirmed: gradingPolicy?.confirmed === true,
        confirmedGrades,
      },
    };
  }

  async function loadReportScoreSource(source = 'draft', { onProgress = null } = {}) {
    const normalizedSource = source === 'draft' ? 'draft' : 'published';
    const isPublished = normalizedSource === 'published';
    const totalReads = isPublished ? 2 : 1;
    const label = isPublished ? 'กำลังโหลดคะแนนที่เผยแพร่แล้ว...' : 'กำลังโหลดคะแนนร่างล่าสุด...';
    const doneLabel = isPublished ? 'โหลดคะแนนที่เผยแพร่แล้วเสร็จสมบูรณ์' : 'โหลดคะแนนร่างล่าสุดเสร็จสมบูรณ์';

    emitTaskProgress(onProgress, {
      phase: 'load_report_source',
      label,
      completed: 0,
      total: totalReads,
    });

    if (isPublished) {
      const [publishedStructure, rawPublished] = await runTrackedParallel(
        [
          () => storeClient.getPublishedStructure(normalizedCourseId),
          () => storeClient.listPublishedScores(normalizedCourseId),
        ],
        {
          onProgress(p) {
            if (p.failed === 0 && p.completed < totalReads) {
              emitTaskProgress(onProgress, {
                phase: 'load_report_source',
                label,
                completed: p.completed,
                total: totalReads,
              });
            }
          },
        }
      );
      emitTaskProgress(onProgress, {
        phase: 'load_report_source_complete',
        label: doneLabel,
        completed: totalReads,
        total: totalReads,
        finalized: true,
      });
      return {
        source: 'published',
        publishedStructure: publishedStructure || null,
        publishedByStudentId: indexByStudentId(rawPublished),
      };
    }

    const rawDrafts = await storeClient.listScoreDrafts(normalizedCourseId);
    emitTaskProgress(onProgress, {
      phase: 'load_report_source_complete',
      label: doneLabel,
      completed: totalReads,
      total: totalReads,
      finalized: true,
    });
    return {
      source: 'draft',
      draftsByStudentId: indexByStudentId(rawDrafts),
    };
  }

  async function loadReportWorkspace({ source = 'draft', onProgress = null } = {}) {
    const normalizedSource = source === 'draft' ? 'draft' : 'published';
    const isPublished = normalizedSource === 'published';
    const tasks = [
      () => storeClient.getCourse(normalizedCourseId),
      () => storeClient.listClassrooms(normalizedCourseId),
      () => storeClient.listChapters(normalizedCourseId),
      () => storeClient.listAssessments(normalizedCourseId),
      () => storeClient.getGradingPolicy(normalizedCourseId),
      () => storeClient.listStudents(normalizedCourseId),
      ...(isPublished
        ? [
            () => storeClient.getPublishedStructure(normalizedCourseId),
            () => storeClient.listPublishedScores(normalizedCourseId),
          ]
        : [() => storeClient.listScoreDrafts(normalizedCourseId)]),
    ];
    const totalReads = tasks.length;

    emitTaskProgress(onProgress, {
      phase: 'load_report_workspace',
      label: 'กำลังโหลดข้อมูลรายงานสถิติ...',
      completed: 0,
      total: totalReads,
    });

    const results = await runTrackedParallel(tasks, {
      onProgress(p) {
        if (p.failed === 0 && p.completed < totalReads) {
          emitTaskProgress(onProgress, {
            phase: 'load_report_workspace',
            label: 'กำลังโหลดข้อมูลรายงานสถิติ...',
            completed: p.completed,
            total: totalReads,
          });
        }
      },
    });
    const [course, rawClassrooms, rawChapters, rawAssessments, gradingPolicy, rawStudents] = results;

    if (!course) {
      throw createDomainError('backup/course-not-found');
    }

    const classrooms = sortClassrooms(rawClassrooms);
    const publishedStructure = isPublished ? results[6] || null : null;
    const publishedByStudentId = isPublished ? indexByStudentId(results[7]) : null;
    const draftsByStudentId = isPublished ? null : indexByStudentId(results[6]);

    emitTaskProgress(onProgress, {
      phase: 'load_report_workspace_complete',
      label: 'โหลดข้อมูลรายงานสถิติเสร็จสมบูรณ์',
      completed: totalReads,
      total: totalReads,
      finalized: true,
    });

    return {
      course,
      classrooms: classrooms.filter((r) => r.active === true),
      auditClassrooms: classrooms,
      chapters: sortChapters(rawChapters),
      assessments: rawAssessments || [],
      gradingPolicy: gradingPolicy || null,
      students: (rawStudents || []).filter((s) => s.active === true),
      source: normalizedSource,
      publishedStructure,
      publishedByStudentId,
      draftsByStudentId,
    };
  }

  async function listAuditLogs({ pageSize = 25, cursor = null } = {}) {
    // The server keeps a receipt per data change ({action, at}) for the whole system, newest first.
    void pageSize;
    void cursor;
    const { entries } = await storeClient.listAuditLogs();
    return {
      items: entries.map((entry, index) => ({
        id: `${entry.at}-${index}`,
        action: entry.action,
        createdAt: entry.at,
        actorUid: 'ครูผู้สอน',
        result: 'ok',
        changes: {},
      })),
      hasMore: false,
      nextCursor: null,
    };
  }

  async function loadCourseSettings({ onProgress = null } = {}) {
    const totalReads = 3;
    emitTaskProgress(onProgress, {
      phase: 'load_settings',
      label: 'กำลังโหลดการตั้งค่ารายวิชา...',
      completed: 0,
      total: totalReads,
    });
    const [course, rawAssessments, gradingPolicy] = await runTrackedParallel(
      [
        () => storeClient.getCourse(normalizedCourseId),
        () => storeClient.listAssessments(normalizedCourseId),
        () => storeClient.getGradingPolicy(normalizedCourseId),
      ],
      {
        onProgress(p) {
          if (p.failed === 0 && p.completed < totalReads) {
            emitTaskProgress(onProgress, {
              phase: 'load_settings',
              label: 'กำลังโหลดการตั้งค่ารายวิชา...',
              completed: p.completed,
              total: totalReads,
            });
          }
        },
      }
    );
    if (!course) {
      throw createDomainError('backup/course-not-found');
    }
    const planSummary = summarizeStructurePlan(rawAssessments || [], course.semesterMax || 100);
    emitTaskProgress(onProgress, {
      phase: 'load_settings_complete',
      label: 'โหลดการตั้งค่ารายวิชาเสร็จสมบูรณ์',
      completed: totalReads,
      total: totalReads,
      finalized: true,
    });
    return {
      course,
      planSummary,
      gradingPolicy: gradingPolicy || null,
    };
  }

  async function updateCourseMetadata(input = {}) {
    const validation = validateCourseMetadataInput(input);
    if (!validation.valid) {
      throw createDomainError(
        'validation/invalid-input',
        Object.values(validation.errors)[0] || 'ข้อมูลตั้งค่ารายวิชาไม่ถูกต้อง'
      );
    }

    const assessments = await storeClient.listAssessments(normalizedCourseId);
    const planWithNewMax = summarizeStructurePlan(assessments || [], validation.value.semesterMax);
    const opId = createOperationId('update_course_settings');

    let updatedCourse = null;
    let policyAutoUnconfirmed = false;

    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('backup/course-not-found');
      }
      const existingPolicy = await tx.getGradingPolicy(normalizedCourseId);
      const currentStructVer =
        Number.isInteger(existingCourse.structureVersion) && existingCourse.structureVersion >= 1
          ? existingCourse.structureVersion
          : 1;
      const semesterMaxChanged =
        Math.abs((existingCourse.semesterMax || 0) - validation.value.semesterMax) > PLAN_TOLERANCE;
      const nextStructureVersion = semesterMaxChanged ? currentStructVer + 1 : currentStructVer;

      updatedCourse = {
        title: validation.value.title,
        subjectCode: validation.value.subjectCode,
        academicYear: validation.value.academicYear,
        term: validation.value.term,
        teacherUid: existingCourse.teacherUid, // Immutable per Rules
        semesterMax: validation.value.semesterMax,
        status: validation.value.status,
        structureVersion: nextStructureVersion,
      };
      tx.setCourse(normalizedCourseId, updatedCourse);

      // D014: auto-unconfirm grading policy if semesterMax drifts from plannedTotal
      if (
        semesterMaxChanged &&
        existingPolicy &&
        existingPolicy.confirmed === true &&
        !planWithNewMax.matchesSemesterMax
      ) {
        policyAutoUnconfirmed = true;
        tx.setGradingPolicy(normalizedCourseId, {
          policyVersion: (existingPolicy.policyVersion || 1) + 1,
          bands: Array.isArray(existingPolicy.bands) ? existingPolicy.bands : [],
          rounding: existingPolicy.rounding,
          missingPolicy: existingPolicy.missingPolicy,
          exemptPolicy: existingPolicy.exemptPolicy,
          confirmed: false,
        });
      }

      const audit = buildAuditPayload('update_course_settings', normalizedCourseId, opId, {
        semesterMax: updatedCourse.semesterMax,
        status: updatedCourse.status,
        academicYear: updatedCourse.academicYear,
        term: updatedCourse.term,
        policyAutoUnconfirmed,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
    });

    return {
      course: { id: normalizedCourseId, ...updatedCourse },
      policyAutoUnconfirmed,
      operationId: opId,
    };
  }

  return {
    loadDashboardSummary,
    loadReportScoreSource,
    loadReportWorkspace,
    listAuditLogs,
    loadCourseSettings,
    updateCourseMetadata,
  };
}

/** Counts rows per tab of a GAS backup file (schema 2) for the summary shown before restore. */
export function summarizeBackupFile(file) {
  const data = file && typeof file === 'object' ? file.data : null;
  if (!data || typeof data !== 'object') return null;
  const count = (tab) => (Array.isArray(data[tab]) ? data[tab].length : 0);
  return {
    format: file.format,
    schemaVersion: file.schemaVersion,
    courses: count('Courses'),
    classrooms: count('Classrooms'),
    students: count('Students'),
    chapters: count('Chapters'),
    assessments: count('Assessments'),
    scores: count('Scores'),
    gradingPolicies: count('GradingPolicy'),
    exportPresets: count('ExportPresets'),
    schoolName: Array.isArray(data.Settings) ? data.Settings[0]?.schoolName ?? '' : '',
  };
}

/** Reads a chosen .json file into an object without sending anything. */
export async function readBackupFile(fileHandle) {
  if (!fileHandle || typeof fileHandle.text !== 'function') {
    throw createDomainError('backup/invalid-file');
  }
  if (fileHandle.size > MAX_BACKUP_JSON_BYTES) {
    throw createDomainError('backup/file-too-large');
  }
  let parsed;
  try {
    parsed = JSON.parse(await fileHandle.text());
  } catch {
    throw createDomainError('backup/invalid-file');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof parsed.data !== 'object') {
    throw createDomainError('backup/invalid-file');
  }
  return parsed;
}

/**
 * System-wide backup (OD: backup/restore covers every course at once). The server builds the file
 * with a SHA-256 checksum; the browser only downloads it. Audit logs are not part of a backup.
 */
export async function exportSystemBackup({ onProgress = null } = {}) {
  const emit = (completed, finalized) =>
    typeof onProgress === 'function' &&
    safeInvokeProgress(
      onProgress,
      Object.freeze({
        mode: PROGRESS_MODE.TASK_BASED,
        phase: finalized ? 'backup_complete' : 'backup_start',
        label: finalized ? 'สร้างไฟล์สำรองข้อมูลเสร็จสมบูรณ์' : 'กำลังสร้างไฟล์สำรองข้อมูลทุกรายวิชา...',
        detail: formatBatchProgress({
          mode: PROGRESS_MODE.TASK_BASED,
          actionLabel: 'เสร็จแล้ว',
          unitLabel: 'ขั้นตอน',
          completed,
          total: 1,
        }),
        completed,
        total: 1,
        percent: finalized ? 100 : 0,
        finalizing: false,
        finalized,
      })
    );
  emit(0, false);
  const file = await call('backup.download', {});
  emit(1, true);
  return { file, summary: summarizeBackupFile(file) };
}

/** Server-side dry run: checks format, checksum and every row without writing anything. */
export async function previewSystemRestore(file) {
  const result = await call('backup.preview', { file });
  return { counts: result.counts, summary: summarizeBackupFile(file) };
}

/** Replaces every tab except the audit log, turns the Portal off and clears grade confirmations. */
export async function executeSystemRestore(file, { confirmPreBackupDone = false } = {}) {
  if (confirmPreBackupDone !== true) {
    throw createDomainError(
      'validation/invalid-input',
      'กรุณายืนยันว่าได้สำรองข้อมูลปัจจุบันก่อนเริ่มกู้คืนข้อมูล'
    );
  }
  return gas.restoreBackup(file);
}

export function createDefaultBackupService({ courseId, teacherUid }) {
  return createBackupService({ storeClient: getGasStoreClient(), courseId, teacherUid });
}
