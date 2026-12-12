import { getGasStoreClient } from '../api/gas-store.js';
import {
  calculateWeightedScore,
  normalizeDecimalNoise,
  summarizeStructurePlan,
} from '../utils/score-calculator.js';
import { validateGradingPolicy } from '../utils/grade-calculator.js';
import {
  isSafeDocId,
  normalizeChapterTitleKey,
  validateAssessmentInput,
  validateChapterInput,
  validateSemesterMaxInput,
} from '../utils/validation.js';
import {
  PROGRESS_MODE,
  formatBatchProgress,
  runTrackedParallel,
  safeInvokeProgress,
} from '../utils/progress-tracker.js';

const PLAN_TOLERANCE = 1e-9;

const ASSESSMENT_ERROR_TABLE = Object.freeze({
  'validation/invalid-input': Object.freeze({
    message: 'ข้อมูลที่กรอกไม่ถูกต้อง กรุณาตรวจสอบช่องที่แจ้งเตือน',
    recoverable: true,
  }),
  'assessment/course-not-found': Object.freeze({
    message: 'ไม่พบข้อมูลรายวิชานี้ในระบบ',
    recoverable: false,
  }),
  'assessment/duplicate-chapter-title': Object.freeze({
    message: 'มีบทเรียนชื่อนี้อยู่แล้วในรายวิชานี้',
    recoverable: true,
  }),
  'assessment/duplicate-chapter-id': Object.freeze({
    message: 'รหัสบทเรียนนี้มีอยู่ในระบบแล้ว กรุณาลองอีกครั้ง',
    recoverable: true,
  }),
  'assessment/chapter-not-found': Object.freeze({
    message: 'ไม่พบบทเรียนที่เลือกในรายวิชานี้',
    recoverable: true,
  }),
  'assessment/chapter-inactive': Object.freeze({
    message: 'บทเรียนที่เลือกถูกปิดใช้งานแล้ว กรุณาเลือกบทเรียนที่เปิดใช้งานอยู่',
    recoverable: true,
  }),
  'assessment/duplicate-assessment-id': Object.freeze({
    message: 'รหัสรายการประเมินนี้มีอยู่ในระบบแล้ว กรุณาลองอีกครั้ง',
    recoverable: true,
  }),
  'assessment/not-found': Object.freeze({
    message: 'ไม่พบรายการประเมินที่ต้องการแก้ไข',
    recoverable: true,
  }),
  'assessment/version-conflict': Object.freeze({
    message: 'รายการประเมินนี้ถูกแก้ไขจากหน้าต่างอื่นแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนบันทึกใหม่',
    recoverable: true,
  }),
  'assessment/migration-required': Object.freeze({
    message: 'รายการนี้มีคะแนนบันทึกอยู่หรือเคยเผยแพร่แล้ว กรุณาตรวจสอบผลกระทบและยืนยันการปรับสัดส่วนคะแนนก่อนบันทึก',
    recoverable: true,
  }),
  'assessment/incompatible-raw-max': Object.freeze({
    message: 'ไม่สามารถลดคะแนนดิบเต็มต่ำกว่าคะแนนที่บันทึกไว้แล้วได้ กรุณาปรับคะแนนนักเรียนก่อนแก้ไขคะแนนเต็ม',
    recoverable: true,
  }),
  'assessment/policy-version-conflict': Object.freeze({
    message: 'เกณฑ์การให้เกรดถูกแก้ไขจากหน้าต่างอื่นแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนบันทึกใหม่',
    recoverable: true,
  }),
  'assessment/policy-not-confirmable': Object.freeze({
    message: 'ยังไม่สามารถยืนยันเกณฑ์การให้เกรดได้ กรุณาตรวจสอบผลรวมคะแนนตามแผนและช่วงเกรดให้ครบถ้วน',
    recoverable: true,
  }),
  'permission-denied': Object.freeze({
    message: 'ไม่มีสิทธิ์จัดการโครงสร้างบทเรียนและเกณฑ์คะแนนของรายวิชานี้',
    recoverable: false,
  }),
  unavailable: Object.freeze({
    message: 'ไม่สามารถเชื่อมต่อฐานข้อมูลได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่',
    recoverable: true,
  }),
});

const FALLBACK_ASSESSMENT_ERROR = Object.freeze({
  code: 'assessment/unknown',
  message: 'ไม่สามารถดำเนินการกับโครงสร้างและเกณฑ์คะแนนได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
  recoverable: true,
});

function createDomainError(code, customMessage = null, extra = {}) {
  const mapped = ASSESSMENT_ERROR_TABLE[code] || FALLBACK_ASSESSMENT_ERROR;
  const err = new Error(customMessage || mapped.message);
  err.name = 'AssessmentServiceError';
  err.code = code;
  err.recoverable = mapped.recoverable;
  err.isAssessmentServiceError = true;
  if (extra.fieldErrors) {
    err.fieldErrors = extra.fieldErrors;
  }
  if (extra.impact) {
    err.impact = extra.impact;
  }
  if (extra.blockers) {
    err.blockers = extra.blockers;
  }
  return err;
}

export function mapAssessmentServiceError(error) {
  if (error?.isApiError) {
    return { code: error.code, message: error.message, recoverable: error.recoverable, fieldErrors: null };
  }
  if (error?.isAssessmentServiceError) {
    return {
      code: error.code,
      message: error.message,
      recoverable: Boolean(error.recoverable),
      fieldErrors: error.fieldErrors || null,
      impact: error.impact || null,
      blockers: error.blockers || null,
    };
  }
  const rawCode = typeof error?.code === 'string' ? error.code.trim() : '';
  const entry = ASSESSMENT_ERROR_TABLE[rawCode];
  if (entry) {
    return {
      code: rawCode,
      message: entry.message,
      recoverable: entry.recoverable,
      fieldErrors: null,
      impact: null,
      blockers: null,
    };
  }
  return {
    ...FALLBACK_ASSESSMENT_ERROR,
    fieldErrors: null,
    impact: null,
    blockers: null,
  };
}

function createShortRandomToken() {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 10);
  }
  return Math.random().toString(36).slice(2, 12);
}

function generateChapterId() {
  return `ch_${Date.now().toString(36)}_${createShortRandomToken()}`;
}

function generateAssessmentId() {
  return `asmt_${Date.now().toString(36)}_${createShortRandomToken()}`;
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

function buildNextCoursePayload(existingCourse, overrides = {}) {
  const currentVersion =
    Number.isInteger(existingCourse.structureVersion) && existingCourse.structureVersion >= 1
      ? existingCourse.structureVersion
      : 1;
  return {
    title: existingCourse.title,
    subjectCode: existingCourse.subjectCode,
    academicYear: existingCourse.academicYear,
    term: existingCourse.term,
    teacherUid: existingCourse.teacherUid,
    semesterMax:
      overrides.semesterMax !== undefined ? overrides.semesterMax : existingCourse.semesterMax,
    status: existingCourse.status,
    structureVersion: currentVersion + 1,
  };
}

function buildUnconfirmedPolicyIfDrifted(existingPolicy, { plannedTotal, semesterMax, activeCount }) {
  if (!existingPolicy || existingPolicy.confirmed !== true) {
    return null;
  }
  const drifted = activeCount <= 0 || Math.abs(plannedTotal - semesterMax) > PLAN_TOLERANCE;
  if (!drifted) {
    return null;
  }
  const currentPolicyVersion =
    Number.isInteger(existingPolicy.policyVersion) && existingPolicy.policyVersion >= 1
      ? existingPolicy.policyVersion
      : 1;
  return {
    policyVersion: currentPolicyVersion + 1,
    bands: Array.isArray(existingPolicy.bands) ? existingPolicy.bands : [],
    rounding: existingPolicy.rounding,
    missingPolicy: existingPolicy.missingPolicy,
    exemptPolicy: existingPolicy.exemptPolicy,
    confirmed: false,
  };
}

function sumActiveAssessments(assessments, { excludeId = null, addItem = null } = {}) {
  let total = 0;
  let activeCount = 0;

  for (const item of assessments || []) {
    if (!item || (excludeId !== null && item.id === excludeId)) {
      continue;
    }
    if (item.active === true && typeof item.weightedMax === 'number' && Number.isFinite(item.weightedMax)) {
      total += item.weightedMax;
      activeCount += 1;
    }
  }

  if (addItem && addItem.active === true) {
    total += addItem.weightedMax;
    activeCount += 1;
  }

  return {
    plannedTotal: normalizeDecimalNoise(total),
    activeCount,
  };
}

function isRecordedScoreEntry(entry) {
  if (!entry || typeof entry !== 'object') {
    return false;
  }
  if (typeof entry.rawScore === 'number' && Number.isFinite(entry.rawScore)) {
    return true;
  }
  return typeof entry.status === 'string' && entry.status !== '' && entry.status !== 'pending';
}

function computeScaleImpact({
  assessmentId,
  existingAssessment,
  newRawMax,
  newWeightedMax,
  scoreDrafts,
  publishedScores,
  publishedStructure,
}) {
  const oldRawMax = existingAssessment.rawMax;
  const oldWeightedMax = existingAssessment.weightedMax;
  const scaleChanged =
    Math.abs(oldRawMax - newRawMax) > PLAN_TOLERANCE ||
    Math.abs(oldWeightedMax - newWeightedMax) > PLAN_TOLERANCE;

  let affectedDraftCount = 0;
  let affectedPublishedCount = 0;
  let maxRecordedRawScore = null;
  const incompatibleKeys = new Set();

  const inspectRows = (rows, sourceLabel) => {
    let count = 0;
    for (let i = 0; i < (rows || []).length; i += 1) {
      const row = rows[i];
      const scores = row?.scores;
      if (!scores || !Object.prototype.hasOwnProperty.call(scores, assessmentId)) {
        continue;
      }
      const entry = scores[assessmentId];
      if (!isRecordedScoreEntry(entry)) {
        continue;
      }
      count += 1;
      if (typeof entry.rawScore === 'number' && Number.isFinite(entry.rawScore)) {
        if (maxRecordedRawScore === null || entry.rawScore > maxRecordedRawScore) {
          maxRecordedRawScore = entry.rawScore;
        }
        if (entry.rawScore > newRawMax + PLAN_TOLERANCE) {
          const dedupeKey =
            typeof row.studentId === 'string' && row.studentId.trim() !== ''
              ? row.studentId.trim()
              : `${sourceLabel}_${i}`;
          incompatibleKeys.add(dedupeKey);
        }
      }
    }
    return count;
  };

  affectedDraftCount = inspectRows(scoreDrafts, 'draft');
  affectedPublishedCount = inspectRows(publishedScores, 'pub');

  const isPublishedInStructure = Boolean(
    publishedStructure?.assessments &&
      Object.prototype.hasOwnProperty.call(publishedStructure.assessments, assessmentId)
  );

  const requiresMigration =
    scaleChanged && (affectedDraftCount > 0 || affectedPublishedCount > 0 || isPublishedInStructure);
  const incompatibleScoreCount = incompatibleKeys.size;
  const canMigrate = incompatibleScoreCount === 0;

  const sampleRaws = [];
  if (maxRecordedRawScore !== null && maxRecordedRawScore <= oldRawMax && maxRecordedRawScore <= newRawMax) {
    sampleRaws.push(normalizeDecimalNoise(maxRecordedRawScore));
  }
  const halfSample = normalizeDecimalNoise(Math.min(oldRawMax, newRawMax) / 2);
  if (halfSample > 0 && !sampleRaws.includes(halfSample)) {
    sampleRaws.push(halfSample);
  }
  const fullCommon = normalizeDecimalNoise(Math.min(oldRawMax, newRawMax));
  if (fullCommon > 0 && !sampleRaws.includes(fullCommon)) {
    sampleRaws.push(fullCommon);
  }

  const sampleConversions = sampleRaws.map((sampleRaw) => ({
    sampleRaw,
    oldWeighted: normalizeDecimalNoise(calculateWeightedScore(sampleRaw, oldRawMax, oldWeightedMax)),
    newWeighted: normalizeDecimalNoise(calculateWeightedScore(sampleRaw, newRawMax, newWeightedMax)),
  }));

  return {
    assessmentId,
    scaleChanged,
    requiresMigration,
    canMigrate,
    affectedDraftCount,
    affectedPublishedCount,
    isPublishedInStructure,
    maxRecordedRawScore,
    incompatibleScoreCount,
    oldRawMax,
    newRawMax,
    oldWeightedMax,
    newWeightedMax,
    sampleConversions,
  };
}

export function createAssessmentService({ storeClient, courseId, teacherUid }) {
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

  async function getCourseStructureAndPolicy({ onProgress = null } = {}) {
    const totalReads = 4;
    const emitProgress = (completed, finalized = false) => {
      if (typeof onProgress !== 'function') return;
      safeInvokeProgress(
        onProgress,
        Object.freeze({
          mode: PROGRESS_MODE.TASK_BASED,
          phase: finalized ? 'load_structure_complete' : 'load_structure',
          label: finalized
            ? 'โหลดโครงสร้างรายวิชาและเกณฑ์คะแนนเสร็จสมบูรณ์'
            : 'กำลังโหลดโครงสร้างรายวิชาและเกณฑ์คะแนน...',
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

    emitProgress(0, false);
    const [course, rawChapters, rawAssessments, gradingPolicy] = await runTrackedParallel(
      [
        () => storeClient.getCourse(normalizedCourseId),
        () => storeClient.listChapters(normalizedCourseId),
        () => storeClient.listAssessments(normalizedCourseId),
        () => storeClient.getGradingPolicy(normalizedCourseId),
      ],
      {
        onProgress(p) {
          if (p.failed === 0 && p.completed < totalReads) {
            emitProgress(p.completed, false);
          }
        },
      }
    );
    if (!course) {
      throw createDomainError('assessment/course-not-found');
    }

    const chapters = sortChapters(rawChapters);
    const assessments = sortAssessments(rawAssessments, chapters);
    const planSummary = summarizeStructurePlan(assessments, course.semesterMax);

    emitProgress(totalReads, true);

    return {
      course,
      chapters,
      assessments,
      gradingPolicy: gradingPolicy || null,
      planSummary,
    };
  }

  async function updateCourseSemesterMax(rawSemesterMax) {
    const validated = validateSemesterMaxInput(rawSemesterMax);
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', validated.error, {
        fieldErrors: { semesterMax: validated.error },
      });
    }

    const allAssessments = await storeClient.listAssessments(normalizedCourseId);
    const { plannedTotal, activeCount } = sumActiveAssessments(allAssessments);

    let updatedCourse = null;
    let updatedPolicy = null;
    let policyAutoUnconfirmed = false;

    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('assessment/course-not-found');
      }
      const existingPolicy = await tx.getGradingPolicy(normalizedCourseId);

      const nextCourse = buildNextCoursePayload(existingCourse, {
        semesterMax: validated.value,
      });
      const unconfirmedPolicy = buildUnconfirmedPolicyIfDrifted(existingPolicy, {
        plannedTotal,
        semesterMax: nextCourse.semesterMax,
        activeCount,
      });

      tx.setCourse(normalizedCourseId, nextCourse);
      if (unconfirmedPolicy) {
        tx.setGradingPolicy(normalizedCourseId, unconfirmedPolicy);
        policyAutoUnconfirmed = true;
      }

      const audit = buildAuditPayload('update_semester_max', normalizedCourseId, {
        oldSemesterMax: existingCourse.semesterMax,
        newSemesterMax: nextCourse.semesterMax,
        structureVersion: nextCourse.structureVersion,
        policyAutoUnconfirmed,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);

      updatedCourse = nextCourse;
      updatedPolicy = unconfirmedPolicy || existingPolicy || null;
    });

    return {
      course: updatedCourse,
      gradingPolicy: updatedPolicy,
      policyAutoUnconfirmed,
      planSummary: summarizeStructurePlan(allAssessments, updatedCourse.semesterMax),
    };
  }

  async function createChapter(input = {}) {
    const validated = validateChapterInput({
      title: input.title,
      sortOrder: input.sortOrder,
      active: input.active === undefined ? true : input.active,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, {
        fieldErrors: validated.errors,
      });
    }

    const chapterId =
      input.chapterId !== undefined ? String(input.chapterId).trim() : generateChapterId();
    if (!isSafeDocId(chapterId, 60)) {
      throw createDomainError('validation/invalid-input', 'รหัสบทเรียนไม่ถูกต้อง', {
        fieldErrors: { chapterId: 'รหัสบทเรียนไม่ถูกต้อง' },
      });
    }

    const existingChapters = await storeClient.listChapters(normalizedCourseId);
    const targetKey = normalizeChapterTitleKey(validated.value.title);
    const duplicate = existingChapters.some(
      (chapter) => normalizeChapterTitleKey(chapter.title) === targetKey
    );
    if (duplicate) {
      throw createDomainError('assessment/duplicate-chapter-title', null, {
        fieldErrors: { title: 'มีบทเรียนชื่อนี้อยู่แล้วในรายวิชานี้' },
      });
    }

    const payload = {
      title: validated.value.title,
      sortOrder: validated.value.sortOrder,
      active: validated.value.active,
    };

    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('assessment/course-not-found');
      }
      const existingChapter = await tx.getChapter(normalizedCourseId, chapterId);
      if (existingChapter) {
        throw createDomainError('assessment/duplicate-chapter-id');
      }

      const nextCourse = buildNextCoursePayload(existingCourse);
      tx.setChapter(normalizedCourseId, chapterId, payload);
      tx.setCourse(normalizedCourseId, nextCourse);
      const audit = buildAuditPayload('create_chapter', chapterId, {
        title: payload.title,
        sortOrder: payload.sortOrder,
        active: payload.active,
        structureVersion: nextCourse.structureVersion,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
    });

    return { id: chapterId, ...payload };
  }

  async function updateChapter(chapterId, input = {}) {
    const cleanId = typeof chapterId === 'string' ? chapterId.trim() : '';
    if (!isSafeDocId(cleanId, 60)) {
      throw createDomainError('assessment/chapter-not-found');
    }

    const validated = validateChapterInput({
      title: input.title,
      sortOrder: input.sortOrder,
      active: input.active === undefined ? true : input.active,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, {
        fieldErrors: validated.errors,
      });
    }

    const existingChapters = await storeClient.listChapters(normalizedCourseId);
    const targetKey = normalizeChapterTitleKey(validated.value.title);
    const duplicate = existingChapters.some(
      (chapter) => chapter.id !== cleanId && normalizeChapterTitleKey(chapter.title) === targetKey
    );
    if (duplicate) {
      throw createDomainError('assessment/duplicate-chapter-title', null, {
        fieldErrors: { title: 'มีบทเรียนชื่อนี้อยู่แล้วในรายวิชานี้' },
      });
    }

    let updated = null;
    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('assessment/course-not-found');
      }
      const existing = await tx.getChapter(normalizedCourseId, cleanId);
      if (!existing) {
        throw createDomainError('assessment/chapter-not-found');
      }

      const payload = {
        title: validated.value.title,
        sortOrder: validated.value.sortOrder,
        active: input.active === undefined ? Boolean(existing.active) : validated.value.active,
      };
      const nextCourse = buildNextCoursePayload(existingCourse);

      tx.setChapter(normalizedCourseId, cleanId, payload);
      tx.setCourse(normalizedCourseId, nextCourse);
      const audit = buildAuditPayload('update_chapter', cleanId, {
        title: payload.title,
        sortOrder: payload.sortOrder,
        active: payload.active,
        structureVersion: nextCourse.structureVersion,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
      updated = { id: cleanId, ...payload };
    });

    return updated;
  }

  async function setChapterActive(chapterId, active) {
    const cleanId = typeof chapterId === 'string' ? chapterId.trim() : '';
    if (!isSafeDocId(cleanId, 60)) {
      throw createDomainError('assessment/chapter-not-found');
    }
    if (typeof active !== 'boolean') {
      throw createDomainError('validation/invalid-input', 'สถานะบทเรียนต้องเป็นค่าจริงหรือเท็จ');
    }

    let updated = null;
    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('assessment/course-not-found');
      }
      const existing = await tx.getChapter(normalizedCourseId, cleanId);
      if (!existing) {
        throw createDomainError('assessment/chapter-not-found');
      }

      const payload = {
        title: existing.title,
        sortOrder: existing.sortOrder,
        active,
      };
      const nextCourse = buildNextCoursePayload(existingCourse);

      tx.setChapter(normalizedCourseId, cleanId, payload);
      tx.setCourse(normalizedCourseId, nextCourse);
      const action = active ? 'reactivate_chapter' : 'archive_chapter';
      const audit = buildAuditPayload(action, cleanId, {
        title: payload.title,
        active,
        structureVersion: nextCourse.structureVersion,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
      updated = { id: cleanId, ...payload };
    });

    return updated;
  }

  async function createAssessment(input = {}) {
    const validated = validateAssessmentInput({
      chapterId: input.chapterId,
      title: input.title,
      category: input.category,
      rawMax: input.rawMax,
      weightedMax: input.weightedMax,
      sortOrder: input.sortOrder,
      active: input.active === undefined ? true : input.active,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, {
        fieldErrors: validated.errors,
      });
    }

    const assessmentId =
      input.assessmentId !== undefined ? String(input.assessmentId).trim() : generateAssessmentId();
    if (!isSafeDocId(assessmentId, 60)) {
      throw createDomainError('validation/invalid-input', 'รหัสรายการประเมินไม่ถูกต้อง', {
        fieldErrors: { assessmentId: 'รหัสรายการประเมินไม่ถูกต้อง' },
      });
    }

    const allAssessments = await storeClient.listAssessments(normalizedCourseId);
    const payload = {
      chapterId: validated.value.chapterId,
      title: validated.value.title,
      category: validated.value.category,
      rawMax: validated.value.rawMax,
      weightedMax: validated.value.weightedMax,
      sortOrder: validated.value.sortOrder,
      active: validated.value.active,
      version: 1,
    };
    const nextPlanTotals = sumActiveAssessments(allAssessments, { addItem: payload });

    let policyAutoUnconfirmed = false;
    let updatedStructureVersion = null;

    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('assessment/course-not-found');
      }
      if (payload.chapterId !== null) {
        const chapter = await tx.getChapter(normalizedCourseId, payload.chapterId);
        if (!chapter) {
          throw createDomainError('assessment/chapter-not-found', null, {
            fieldErrors: { chapterId: 'ไม่พบบทเรียนที่เลือกในรายวิชานี้' },
          });
        }
        if (!chapter.active) {
          throw createDomainError('assessment/chapter-inactive', null, {
            fieldErrors: { chapterId: 'บทเรียนที่เลือกถูกปิดใช้งานแล้ว กรุณาเลือกบทเรียนอื่น' },
          });
        }
      }

      const existing = await tx.getAssessment(normalizedCourseId, assessmentId);
      if (existing) {
        throw createDomainError('assessment/duplicate-assessment-id');
      }
      const existingPolicy = await tx.getGradingPolicy(normalizedCourseId);

      const nextCourse = buildNextCoursePayload(existingCourse);
      const unconfirmedPolicy = buildUnconfirmedPolicyIfDrifted(existingPolicy, {
        plannedTotal: nextPlanTotals.plannedTotal,
        semesterMax: nextCourse.semesterMax,
        activeCount: nextPlanTotals.activeCount,
      });

      tx.setAssessment(normalizedCourseId, assessmentId, payload);
      tx.setCourse(normalizedCourseId, nextCourse);
      if (unconfirmedPolicy) {
        tx.setGradingPolicy(normalizedCourseId, unconfirmedPolicy);
        policyAutoUnconfirmed = true;
      }

      const audit = buildAuditPayload('create_assessment', assessmentId, {
        chapterId: payload.chapterId,
        category: payload.category,
        rawMax: payload.rawMax,
        weightedMax: payload.weightedMax,
        active: payload.active,
        version: payload.version,
        structureVersion: nextCourse.structureVersion,
        policyAutoUnconfirmed,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);
      updatedStructureVersion = nextCourse.structureVersion;
    });

    return {
      assessment: { id: assessmentId, ...payload },
      structureVersion: updatedStructureVersion,
      policyAutoUnconfirmed,
    };
  }

  async function inspectAssessmentScaleImpact(assessmentId, { rawMax, weightedMax, onProgress = null } = {}) {
    const cleanId = typeof assessmentId === 'string' ? assessmentId.trim() : '';
    if (!isSafeDocId(cleanId, 60)) {
      throw createDomainError('assessment/not-found');
    }

    const totalReads = 4;
    const emitProgress = (completed, finalized = false) => {
      if (typeof onProgress !== 'function') return;
      safeInvokeProgress(
        onProgress,
        Object.freeze({
          mode: PROGRESS_MODE.TASK_BASED,
          phase: finalized ? 'inspect_impact_complete' : 'inspect_impact',
          label: finalized
            ? 'ตรวจสอบผลกระทบการปรับสัดส่วนคะแนนเสร็จสมบูรณ์'
            : 'กำลังตรวจสอบผลกระทบต่อคะแนนที่บันทึกไว้...',
          detail: formatBatchProgress({
            mode: PROGRESS_MODE.TASK_BASED,
            actionLabel: 'ตรวจสอบแล้ว',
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

    emitProgress(0, false);
    const allAssessments = await storeClient.listAssessments(normalizedCourseId);
    const existing = allAssessments.find((item) => item.id === cleanId);
    if (!existing) {
      throw createDomainError('assessment/not-found');
    }

    const validated = validateAssessmentInput({
      chapterId: existing.chapterId,
      title: existing.title,
      category: existing.category,
      rawMax: rawMax !== undefined ? rawMax : existing.rawMax,
      weightedMax: weightedMax !== undefined ? weightedMax : existing.weightedMax,
      sortOrder: existing.sortOrder,
      active: existing.active,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, {
        fieldErrors: validated.errors,
      });
    }

    emitProgress(1, false);
    const [scoreDrafts, publishedScores, publishedStructure] = await runTrackedParallel(
      [
        () => storeClient.listScoreDrafts(normalizedCourseId),
        () => storeClient.listPublishedScores(normalizedCourseId),
        () => storeClient.getPublishedStructure(normalizedCourseId),
      ],
      {
        onProgress(p) {
          if (p.failed === 0 && p.completed < 3) {
            emitProgress(1 + p.completed, false);
          }
        },
      }
    );

    const impact = computeScaleImpact({
      assessmentId: cleanId,
      existingAssessment: existing,
      newRawMax: validated.value.rawMax,
      newWeightedMax: validated.value.weightedMax,
      scoreDrafts,
      publishedScores,
      publishedStructure,
    });
    emitProgress(totalReads, true);
    return impact;
  }

  async function updateAssessment(
    assessmentId,
    input = {},
    { expectedVersion = null, confirmScaleMigration = false } = {}
  ) {
    const cleanId = typeof assessmentId === 'string' ? assessmentId.trim() : '';
    if (!isSafeDocId(cleanId, 60)) {
      throw createDomainError('assessment/not-found');
    }

    const validated = validateAssessmentInput({
      chapterId: input.chapterId,
      title: input.title,
      category: input.category,
      rawMax: input.rawMax,
      weightedMax: input.weightedMax,
      sortOrder: input.sortOrder,
      active: input.active === undefined ? true : input.active,
    });
    if (!validated.valid) {
      throw createDomainError('validation/invalid-input', null, {
        fieldErrors: validated.errors,
      });
    }

    const allAssessments = await storeClient.listAssessments(normalizedCourseId);
    const preflightExisting = allAssessments.find((item) => item.id === cleanId);
    if (!preflightExisting) {
      throw createDomainError('assessment/not-found');
    }

    const scaleChanged =
      Math.abs(preflightExisting.rawMax - validated.value.rawMax) > PLAN_TOLERANCE ||
      Math.abs(preflightExisting.weightedMax - validated.value.weightedMax) > PLAN_TOLERANCE;

    let impact = null;
    if (scaleChanged) {
      const [scoreDrafts, publishedScores, publishedStructure] = await Promise.all([
        storeClient.listScoreDrafts(normalizedCourseId),
        storeClient.listPublishedScores(normalizedCourseId),
        storeClient.getPublishedStructure(normalizedCourseId),
      ]);
      impact = computeScaleImpact({
        assessmentId: cleanId,
        existingAssessment: preflightExisting,
        newRawMax: validated.value.rawMax,
        newWeightedMax: validated.value.weightedMax,
        scoreDrafts,
        publishedScores,
        publishedStructure,
      });

      if (!impact.canMigrate) {
        throw createDomainError('assessment/incompatible-raw-max', null, {
          fieldErrors: {
            rawMax: `คะแนนดิบเต็มใหม่ (${impact.newRawMax}) ต่ำกว่าคะแนนสูงสุดที่บันทึกไว้แล้ว (${impact.maxRecordedRawScore})`,
          },
          impact,
        });
      }
      if (impact.requiresMigration && confirmScaleMigration !== true) {
        throw createDomainError('assessment/migration-required', null, { impact });
      }
    }

    let updatedAssessment = null;
    let updatedStructureVersion = null;
    let policyAutoUnconfirmed = false;

    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('assessment/course-not-found');
      }
      const existing = await tx.getAssessment(normalizedCourseId, cleanId);
      if (!existing) {
        throw createDomainError('assessment/not-found');
      }
      if (expectedVersion !== null && existing.version !== expectedVersion) {
        throw createDomainError('assessment/version-conflict');
      }

      const chapterChanged = existing.chapterId !== validated.value.chapterId;
      if (validated.value.chapterId !== null) {
        const chapter = await tx.getChapter(normalizedCourseId, validated.value.chapterId);
        if (!chapter) {
          throw createDomainError('assessment/chapter-not-found', null, {
            fieldErrors: { chapterId: 'ไม่พบบทเรียนที่เลือกในรายวิชานี้' },
          });
        }
        if (chapterChanged && !chapter.active) {
          throw createDomainError('assessment/chapter-inactive', null, {
            fieldErrors: { chapterId: 'บทเรียนที่เลือกถูกปิดใช้งานแล้ว กรุณาเลือกบทเรียนอื่น' },
          });
        }
      }

      const existingPolicy = await tx.getGradingPolicy(normalizedCourseId);

      const nextActive = input.active === undefined ? Boolean(existing.active) : validated.value.active;
      const nextPayload = {
        chapterId: validated.value.chapterId,
        title: validated.value.title,
        category: validated.value.category,
        rawMax: validated.value.rawMax,
        weightedMax: validated.value.weightedMax,
        sortOrder: validated.value.sortOrder,
        active: nextActive,
        version: existing.version + 1,
      };

      const nextPlanTotals = sumActiveAssessments(allAssessments, {
        excludeId: cleanId,
        addItem: nextPayload,
      });

      const nextCourse = buildNextCoursePayload(existingCourse);
      const unconfirmedPolicy = buildUnconfirmedPolicyIfDrifted(existingPolicy, {
        plannedTotal: nextPlanTotals.plannedTotal,
        semesterMax: nextCourse.semesterMax,
        activeCount: nextPlanTotals.activeCount,
      });

      tx.setAssessment(normalizedCourseId, cleanId, nextPayload);
      tx.setCourse(normalizedCourseId, nextCourse);
      if (unconfirmedPolicy) {
        tx.setGradingPolicy(normalizedCourseId, unconfirmedPolicy);
        policyAutoUnconfirmed = true;
      }

      const action = impact?.requiresMigration ? 'migrate_assessment_scale' : 'update_assessment';
      const changes = {
        chapterId: nextPayload.chapterId,
        category: nextPayload.category,
        rawMax: nextPayload.rawMax,
        weightedMax: nextPayload.weightedMax,
        active: nextPayload.active,
        version: nextPayload.version,
        structureVersion: nextCourse.structureVersion,
        policyAutoUnconfirmed,
      };
      if (impact?.requiresMigration) {
        changes.oldRawMax = impact.oldRawMax;
        changes.newRawMax = impact.newRawMax;
        changes.oldWeightedMax = impact.oldWeightedMax;
        changes.newWeightedMax = impact.newWeightedMax;
        changes.affectedDraftCount = impact.affectedDraftCount;
        changes.affectedPublishedCount = impact.affectedPublishedCount;
        changes.wasPublishedInStructure = impact.isPublishedInStructure;
      }
      const audit = buildAuditPayload(action, cleanId, changes);
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);

      updatedAssessment = { id: cleanId, ...nextPayload };
      updatedStructureVersion = nextCourse.structureVersion;
    });

    return {
      assessment: updatedAssessment,
      structureVersion: updatedStructureVersion,
      policyAutoUnconfirmed,
      impact,
    };
  }

  async function setAssessmentActive(assessmentId, active, { expectedVersion = null } = {}) {
    const cleanId = typeof assessmentId === 'string' ? assessmentId.trim() : '';
    if (!isSafeDocId(cleanId, 60)) {
      throw createDomainError('assessment/not-found');
    }
    if (typeof active !== 'boolean') {
      throw createDomainError('validation/invalid-input', 'สถานะรายการประเมินต้องเป็นค่าจริงหรือเท็จ');
    }

    const allAssessments = await storeClient.listAssessments(normalizedCourseId);

    let updatedAssessment = null;
    let updatedStructureVersion = null;
    let policyAutoUnconfirmed = false;

    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('assessment/course-not-found');
      }
      const existing = await tx.getAssessment(normalizedCourseId, cleanId);
      if (!existing) {
        throw createDomainError('assessment/not-found');
      }
      if (expectedVersion !== null && existing.version !== expectedVersion) {
        throw createDomainError('assessment/version-conflict');
      }
      const existingPolicy = await tx.getGradingPolicy(normalizedCourseId);

      const nextPayload = {
        chapterId: existing.chapterId ?? null,
        title: existing.title,
        category: existing.category,
        rawMax: existing.rawMax,
        weightedMax: existing.weightedMax,
        sortOrder: existing.sortOrder,
        active,
        version: existing.version + 1,
      };

      const nextPlanTotals = sumActiveAssessments(allAssessments, {
        excludeId: cleanId,
        addItem: nextPayload,
      });

      const nextCourse = buildNextCoursePayload(existingCourse);
      const unconfirmedPolicy = buildUnconfirmedPolicyIfDrifted(existingPolicy, {
        plannedTotal: nextPlanTotals.plannedTotal,
        semesterMax: nextCourse.semesterMax,
        activeCount: nextPlanTotals.activeCount,
      });

      tx.setAssessment(normalizedCourseId, cleanId, nextPayload);
      tx.setCourse(normalizedCourseId, nextCourse);
      if (unconfirmedPolicy) {
        tx.setGradingPolicy(normalizedCourseId, unconfirmedPolicy);
        policyAutoUnconfirmed = true;
      }

      const action = active ? 'reactivate_assessment' : 'archive_assessment';
      const audit = buildAuditPayload(action, cleanId, {
        active,
        version: nextPayload.version,
        structureVersion: nextCourse.structureVersion,
        policyAutoUnconfirmed,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);

      updatedAssessment = { id: cleanId, ...nextPayload };
      updatedStructureVersion = nextCourse.structureVersion;
    });

    return {
      assessment: updatedAssessment,
      structureVersion: updatedStructureVersion,
      policyAutoUnconfirmed,
    };
  }

  async function saveGradingPolicy(input = {}, { expectedPolicyVersion = null } = {}) {
    const allAssessments = await storeClient.listAssessments(normalizedCourseId);
    const { plannedTotal, activeCount } = sumActiveAssessments(allAssessments);

    let savedPolicy = null;

    await storeClient.runTransaction(async (tx) => {
      const existingCourse = await tx.getCourse(normalizedCourseId);
      if (!existingCourse) {
        throw createDomainError('assessment/course-not-found');
      }
      const existingPolicy = await tx.getGradingPolicy(normalizedCourseId);

      const currentVersion = existingPolicy ? existingPolicy.policyVersion : 0;
      if (expectedPolicyVersion !== null && currentVersion !== expectedPolicyVersion) {
        throw createDomainError('assessment/policy-version-conflict');
      }

      const validation = validateGradingPolicy(input, {
        semesterMax: existingCourse.semesterMax,
        plannedTotal,
        activeAssessmentCount: activeCount,
      });
      if (!validation.valid) {
        if (input?.confirmed === true && validation.confirmationBlockers.length > 0 && !validation.errors.bands && !validation.errors.rounding && !validation.errors.missingPolicy && !validation.errors.exemptPolicy) {
          throw createDomainError(
            'assessment/policy-not-confirmable',
            validation.confirmationBlockers[0],
            {
              fieldErrors: validation.errors,
              blockers: validation.confirmationBlockers,
            }
          );
        }
        throw createDomainError('validation/invalid-input', null, {
          fieldErrors: validation.errors,
          blockers: validation.confirmationBlockers,
        });
      }

      const nextPolicy = {
        policyVersion: existingPolicy ? existingPolicy.policyVersion + 1 : 1,
        bands: validation.value.bands,
        rounding: validation.value.rounding,
        missingPolicy: validation.value.missingPolicy,
        exemptPolicy: validation.value.exemptPolicy,
        confirmed: validation.value.confirmed,
      };

      tx.setGradingPolicy(normalizedCourseId, nextPolicy);
      const action = nextPolicy.confirmed ? 'confirm_grading_policy' : 'save_grading_policy';
      const audit = buildAuditPayload(action, 'grading', {
        policyVersion: nextPolicy.policyVersion,
        bandCount: nextPolicy.bands.length,
        rounding: nextPolicy.rounding,
        missingPolicy: nextPolicy.missingPolicy,
        exemptPolicy: nextPolicy.exemptPolicy,
        confirmed: nextPolicy.confirmed,
      });
      tx.createAuditLog(normalizedCourseId, audit.logId, audit.data);

      savedPolicy = nextPolicy;
    });

    return {
      policy: savedPolicy,
    };
  }

  return {
    getCourseStructureAndPolicy,
    updateCourseSemesterMax,
    createChapter,
    updateChapter,
    setChapterActive,
    createAssessment,
    inspectAssessmentScaleImpact,
    updateAssessment,
    setAssessmentActive,
    saveGradingPolicy,
  };
}

export function createDefaultAssessmentService({ courseId, teacherUid }) {
  return createAssessmentService({ storeClient: getGasStoreClient(), courseId, teacherUid });
}
