import {
  createDefaultAssessmentService,
  mapAssessmentServiceError,
} from '../services/assessment-service.js';
import {
  COURSE_EXAM_CHAPTER_KEY,
  ROUNDING_MODES,
  calculateWeightedScore,
  formatScoreDisplay,
  normalizeDecimalNoise,
  roundScore,
} from '../utils/score-calculator.js';
import {
  EXEMPT_POLICIES,
  MISSING_POLICIES,
  evaluateFinalGrade,
  validateGradingPolicy,
} from '../utils/grade-calculator.js';
import {
  validateAssessmentInput,
  validateChapterInput,
  validateSemesterMaxInput,
} from '../utils/validation.js';
import { createIcon } from '../components/icons.js';
import { createPageProgress } from '../components/teacher-progress.js';

const LOAD_SCOPE = 'assessments:load';
const LOAD_LABEL = 'กำลังโหลดบทเรียน รายการประเมิน และเกณฑ์เกรด...';
const MIGRATION_SCOPE = 'assessments:scale-migration';
const MIGRATION_LABEL = 'กำลังปรับสัดส่วนคะแนนตามผลกระทบที่ตรวจสอบแล้ว...';

const CATEGORY_META = Object.freeze({
  work: Object.freeze({ label: 'งานเก็บ', badgeClass: 'status-badge--info' }),
  quiz: Object.freeze({ label: 'สอบย่อย', badgeClass: 'status-badge--info' }),
  midterm: Object.freeze({ label: 'สอบกลางภาค', badgeClass: 'status-badge--warning' }),
  final: Object.freeze({ label: 'สอบปลายภาค', badgeClass: 'status-badge--warning' }),
});

const ROUNDING_OPTIONS = Object.freeze([
  Object.freeze({
    value: ROUNDING_MODES.DISPLAY_2DP,
    label: 'แสดงผล 2 ตำแหน่ง / ตัดเกรดด้วยค่าจริง (แนะนำตาม SRS)',
  }),
  Object.freeze({
    value: ROUNDING_MODES.ROUND_HALF_UP_2DP,
    label: 'ปัดเศษทศนิยม 2 ตำแหน่ง (Half-Up) ก่อนตัดเกรด',
  }),
  Object.freeze({
    value: ROUNDING_MODES.ROUND_HALF_UP_INT,
    label: 'ปัดเศษเป็นจำนวนเต็ม (Half-Up) ก่อนตัดเกรด',
  }),
  Object.freeze({
    value: ROUNDING_MODES.NONE,
    label: 'ไม่ปัดเศษ (ใช้ค่าจริงเต็มรูป)',
  }),
]);

const MISSING_POLICY_OPTIONS = Object.freeze([
  Object.freeze({
    value: MISSING_POLICIES.PENDING_REVIEW,
    label: 'รอครูตรวจสอบก่อนสรุปเกรด (ห้ามตีความเป็น 0 อัตโนมัติ)',
  }),
  Object.freeze({
    value: MISSING_POLICIES.BLOCK_FINAL_GRADE,
    label: 'บล็อกการออกเกรดสุดท้ายจนกว่าจะกรอกคะแนนหรือยกเว้นครบ',
  }),
  Object.freeze({
    value: MISSING_POLICIES.ZERO_AT_FINAL,
    label: 'นับรายการค้างส่ง/ขาดสอบเป็น 0 เฉพาะตอนสรุปเกรดสุดท้าย',
  }),
]);

const EXEMPT_POLICY_OPTIONS = Object.freeze([
  Object.freeze({
    value: EXEMPT_POLICIES.EXCLUDE_MAX,
    label: 'ตัดออกจากคะแนนเต็มที่ประเมิน (ไม่ปรับสเกลคะแนน)',
  }),
  Object.freeze({
    value: EXEMPT_POLICIES.SCALE_TO_SEMESTER_MAX,
    label: 'ปรับสัดส่วนคะแนนจากรายการที่ไม่ยกเว้นเทียบกับคะแนนเต็มภาคเรียน',
  }),
]);

const EIGHT_BAND_RATIOS = Object.freeze([
  Object.freeze({ grade: '4', ratio: 0.8 }),
  Object.freeze({ grade: '3.5', ratio: 0.75 }),
  Object.freeze({ grade: '3', ratio: 0.7 }),
  Object.freeze({ grade: '2.5', ratio: 0.65 }),
  Object.freeze({ grade: '2', ratio: 0.6 }),
  Object.freeze({ grade: '1.5', ratio: 0.55 }),
  Object.freeze({ grade: '1', ratio: 0.5 }),
  Object.freeze({ grade: '0', ratio: 0 }),
]);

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

export function getPlanStatusBadge(planSummary = {}) {
  const status = planSummary?.status || 'empty';
  const diff = typeof planSummary?.difference === 'number' ? Math.abs(planSummary.difference) : 0;

  if (status === 'exact') {
    return {
      variant: 'success',
      label: 'ครบตามคะแนนเต็มตลอดภาคเรียน',
      detail: 'พร้อมสำหรับการยืนยันเกณฑ์การให้เกรด',
    };
  }
  if (status === 'under') {
    return {
      variant: 'warning',
      label: `ยังไม่ครบตามแผน (ขาดอีก ${formatScoreDisplay(diff)} คะแนน)`,
      detail: 'ขณะร่างแผนสามารถบันทึกต่อได้ แต่ต้องปรับให้ครบก่อนยืนยันเกณฑ์เกรด',
    };
  }
  if (status === 'over') {
    return {
      variant: 'error',
      label: `เกินคะแนนเต็มภาคเรียน (เกิน ${formatScoreDisplay(diff)} คะแนน)`,
      detail: 'กรุณาปรับลดคะแนนถ่วงน้ำหนักหรือปรับคะแนนเต็มภาคเรียนให้ตรงกันก่อนยืนยันเกณฑ์',
    };
  }
  return {
    variant: 'info',
    label: 'ยังไม่มีรายการประเมินที่เปิดใช้งาน',
    detail: 'เริ่มต้นด้วยการเพิ่มบทเรียนและรายการประเมินตามแผนการสอนจริงของรายวิชา',
  };
}

export function groupAssessmentsForDisplay({
  chapters = [],
  assessments = [],
  showArchived = false,
} = {}) {
  const sortedChapters = [...(chapters || [])].sort((a, b) => {
    const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    if (orderDiff !== 0) {
      return orderDiff;
    }
    return String(a.title || '').localeCompare(String(b.title || ''), 'th');
  });

  const visibleChapters = showArchived
    ? sortedChapters
    : sortedChapters.filter((chapter) => chapter.active !== false);

  const visibleAssessments = showArchived
    ? [...(assessments || [])]
    : (assessments || []).filter((item) => item.active !== false);

  const byGroup = new Map();
  for (const chapter of visibleChapters) {
    byGroup.set(chapter.id, {
      groupKey: chapter.id,
      chapterId: chapter.id,
      title: chapter.title,
      sortOrder: chapter.sortOrder ?? 0,
      active: chapter.active !== false,
      isCourseExam: false,
      assessments: [],
      activeWeightedTotal: 0,
    });
  }

  const courseExams = [];

  for (const item of visibleAssessments) {
    const chapterId =
      typeof item.chapterId === 'string' && item.chapterId.trim() !== ''
        ? item.chapterId.trim()
        : null;

    if (chapterId === null) {
      courseExams.push(item);
      continue;
    }

    if (!byGroup.has(chapterId)) {
      const matchedChapter = sortedChapters.find((c) => c.id === chapterId);
      byGroup.set(chapterId, {
        groupKey: chapterId,
        chapterId,
        title: matchedChapter ? matchedChapter.title : chapterId,
        sortOrder: matchedChapter ? matchedChapter.sortOrder ?? 0 : Number.MAX_SAFE_INTEGER - 1,
        active: matchedChapter ? matchedChapter.active !== false : false,
        isCourseExam: false,
        assessments: [],
        activeWeightedTotal: 0,
      });
    }

    const group = byGroup.get(chapterId);
    group.assessments.push(item);
    if (item.active !== false && typeof item.weightedMax === 'number' && Number.isFinite(item.weightedMax)) {
      group.activeWeightedTotal = normalizeDecimalNoise(group.activeWeightedTotal + item.weightedMax);
    }
  }

  for (const group of byGroup.values()) {
    group.assessments.sort((a, b) => {
      const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (orderDiff !== 0) {
        return orderDiff;
      }
      return String(a.title || '').localeCompare(String(b.title || ''), 'th');
    });
  }

  const groups = [...byGroup.values()];

  if (courseExams.length > 0) {
    courseExams.sort((a, b) => {
      const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (orderDiff !== 0) {
        return orderDiff;
      }
      return String(a.title || '').localeCompare(String(b.title || ''), 'th');
    });

    const examActiveTotal = courseExams.reduce((sum, item) => {
      if (item.active !== false && typeof item.weightedMax === 'number' && Number.isFinite(item.weightedMax)) {
        return normalizeDecimalNoise(sum + item.weightedMax);
      }
      return sum;
    }, 0);

    groups.push({
      groupKey: COURSE_EXAM_CHAPTER_KEY,
      chapterId: null,
      title: 'สอบกลางภาค / ปลายภาค (ระดับรายวิชา)',
      sortOrder: Number.MAX_SAFE_INTEGER,
      active: true,
      isCourseExam: true,
      assessments: courseExams,
      activeWeightedTotal: examActiveTotal,
    });
  }

  return groups;
}

export function formatWeightedConversionPreview(rawMaxInput, weightedMaxInput) {
  const rawMaxNum = Number(String(rawMaxInput ?? '').trim());
  const weightedMaxNum = Number(String(weightedMaxInput ?? '').trim());

  if (
    String(rawMaxInput ?? '').trim() === '' ||
    String(weightedMaxInput ?? '').trim() === '' ||
    !Number.isFinite(rawMaxNum) ||
    rawMaxNum <= 0 ||
    !Number.isFinite(weightedMaxNum) ||
    weightedMaxNum < 0
  ) {
    return {
      valid: false,
      sampleRaw: null,
      sampleWeighted: null,
      text: '—',
    };
  }

  const sampleRaw = normalizeDecimalNoise(rawMaxNum * 0.9);
  const sampleWeighted = normalizeDecimalNoise(
    calculateWeightedScore(sampleRaw, rawMaxNum, weightedMaxNum)
  );

  return {
    valid: true,
    sampleRaw,
    sampleWeighted,
    text: `ตัวอย่าง: ได้ ${formatScoreDisplay(sampleRaw)} / ${formatScoreDisplay(rawMaxNum)} คะแนนดิบ = ${formatScoreDisplay(sampleWeighted)} / ${formatScoreDisplay(weightedMaxNum)} คะแนนถ่วงน้ำหนัก`,
  };
}

export function buildEightBandDraftTemplate(semesterMax = 100) {
  const safeMax =
    typeof semesterMax === 'number' && Number.isFinite(semesterMax) && semesterMax > 0
      ? semesterMax
      : 100;
  return EIGHT_BAND_RATIOS.map((row) => ({
    grade: row.grade,
    minScore: row.ratio === 0 ? 0 : normalizeDecimalNoise(safeMax * row.ratio),
  }));
}

function normalizeDraftPolicyForComparison(policy) {
  if (!policy) {
    return null;
  }
  const bands = Array.isArray(policy.bands)
    ? policy.bands
        .map((b) => ({
          grade: String(b?.grade ?? '').trim(),
          minScore: Number(b?.minScore),
        }))
        .sort((a, b) => (Number.isFinite(b.minScore) ? b.minScore : -1) - (Number.isFinite(a.minScore) ? a.minScore : -1))
    : [];
  return JSON.stringify({
    bands,
    rounding: policy.rounding || ROUNDING_MODES.DISPLAY_2DP,
    missingPolicy: policy.missingPolicy || MISSING_POLICIES.PENDING_REVIEW,
    exemptPolicy: policy.exemptPolicy || EXEMPT_POLICIES.EXCLUDE_MAX,
  });
}

function parseBandRowsFromDraft(bands = []) {
  return (bands || []).map((row) => {
    const minStr =
      row?.minScore === null || row?.minScore === undefined ? '' : String(row.minScore).trim();
    const minNum = minStr === '' ? Number.NaN : Number(minStr);
    return {
      grade: typeof row?.grade === 'string' ? row.grade : String(row?.grade ?? ''),
      minScore: minNum,
    };
  });
}

export function getPolicyEditorState({ draftPolicy, savedPolicy, planSummary } = {}) {
  const parsedDraft = {
    bands: parseBandRowsFromDraft(draftPolicy?.bands || []),
    rounding: draftPolicy?.rounding || ROUNDING_MODES.DISPLAY_2DP,
    missingPolicy: draftPolicy?.missingPolicy || MISSING_POLICIES.PENDING_REVIEW,
    exemptPolicy: draftPolicy?.exemptPolicy || EXEMPT_POLICIES.EXCLUDE_MAX,
    confirmed: false,
  };

  const validation = validateGradingPolicy(parsedDraft, {
    semesterMax: planSummary?.semesterMax,
    plannedTotal: planSummary?.plannedTotal,
    activeAssessmentCount: planSummary?.activeCount,
  });

  const hasUnsavedChanges =
    savedPolicy === null ||
    savedPolicy === undefined ||
    normalizeDraftPolicyForComparison(parsedDraft) !==
      normalizeDraftPolicyForComparison(savedPolicy);

  let statusBadge;
  if (!savedPolicy) {
    statusBadge = {
      variant: 'info',
      label: 'ยังไม่เคยบันทึกเกณฑ์เกรด',
    };
  } else if (savedPolicy.confirmed === true) {
    statusBadge = {
      variant: 'success',
      label: `ยืนยันเกณฑ์แล้ว (v${savedPolicy.policyVersion})`,
    };
  } else {
    statusBadge = {
      variant: 'warning',
      label: `ร่างเกณฑ์ (ยังไม่ยืนยัน · v${savedPolicy.policyVersion})`,
    };
  }

  return {
    validDraft: validation.valid,
    canConfirm: validation.canConfirm,
    errors: validation.errors,
    confirmationBlockers: validation.confirmationBlockers,
    normalizedPolicy: validation.value,
    hasUnsavedChanges,
    statusBadge,
  };
}

export function simulateGradePreview({ scoreInput, draftPolicy, semesterMax = 100 } = {}) {
  const trimmed = String(scoreInput ?? '').trim();
  if (trimmed === '') {
    return {
      valid: false,
      effectiveScore: null,
      grade: null,
      message: 'กรอกคะแนนสมมติเพื่อทดสอบการปัดเศษและเกรดตามเกณฑ์ด้านบน',
    };
  }

  const parsedScore = Number(trimmed);
  if (!Number.isFinite(parsedScore) || parsedScore < 0) {
    return {
      valid: false,
      effectiveScore: null,
      grade: null,
      message: 'กรุณากรอกคะแนนสมมติเป็นตัวเลขที่ไม่ติดลบ',
    };
  }

  const safeMax =
    typeof semesterMax === 'number' && Number.isFinite(semesterMax) && semesterMax > 0
      ? semesterMax
      : 100;
  if (parsedScore > safeMax) {
    return {
      valid: false,
      effectiveScore: null,
      grade: null,
      message: `คะแนนจำลองต้องไม่เกินคะแนนเต็มภาคเรียน (${formatScoreDisplay(safeMax)})`,
    };
  }

  const parsedDraft = {
    bands: parseBandRowsFromDraft(draftPolicy?.bands || []),
    rounding: draftPolicy?.rounding || ROUNDING_MODES.DISPLAY_2DP,
    missingPolicy: draftPolicy?.missingPolicy || MISSING_POLICIES.PENDING_REVIEW,
    exemptPolicy: draftPolicy?.exemptPolicy || EXEMPT_POLICIES.EXCLUDE_MAX,
    confirmed: true,
  };

  const validation = validateGradingPolicy(parsedDraft, { semesterMax: safeMax });
  if (!validation.valid || !validation.value) {
    const firstErr =
      Object.values(validation.errors)[0] ||
      validation.confirmationBlockers[0] ||
      'กรุณากำหนดช่วงเกรดให้สมบูรณ์ (ต้องมีระดับฐาน 0) ก่อนจำลองผล';
    return {
      valid: false,
      effectiveScore: null,
      grade: null,
      message: firstErr,
    };
  }

  const simPolicy = {
    ...validation.value,
    policyVersion: 1,
    confirmed: true,
  };

  const evaluation = evaluateFinalGrade({
    scoreSummary: {
      totals: {
        earned: parsedScore,
        earnedUnrounded: parsedScore,
        assessedMax: safeMax,
        plannedMax: safeMax,
        semesterMax: safeMax,
        statusCounts: {
          graded: 1,
          pending: 0,
          missing: 0,
          absent: 0,
          exempt: 0,
          resubmitted: 0,
        },
        exemptWeightedMax: 0,
        missingWeightedMax: 0,
      },
    },
    policy: simPolicy,
    semesterMax: safeMax,
  });

  if (evaluation.status !== 'computed') {
    return {
      valid: false,
      effectiveScore: roundScore(parsedScore, simPolicy.rounding),
      grade: null,
      message: evaluation.reason || 'ไม่สามารถจำลองผลเกรดจากข้อมูลที่กรอกได้',
    };
  }

  return {
    valid: true,
    rawScore: normalizeDecimalNoise(parsedScore),
    effectiveScore: evaluation.effectiveScore,
    grade: evaluation.grade,
    message: `คะแนนสุทธิหลังใช้โหมดปัดเศษ: ${formatScoreDisplay(evaluation.effectiveScore)} / ${formatScoreDisplay(safeMax)} → เกรด ${evaluation.grade}`,
  };
}

export function buildMigrationDialogViewModel(impact) {
  if (!impact) {
    return null;
  }

  const canProceed = impact.canMigrate === true;
  const scaleDesc = `คะแนนดิบเต็ม ${formatScoreDisplay(impact.oldRawMax)} → ${formatScoreDisplay(impact.newRawMax)} · คะแนนถ่วงน้ำหนัก ${formatScoreDisplay(impact.oldWeightedMax)} → ${formatScoreDisplay(impact.newWeightedMax)}`;

  if (!canProceed) {
    return {
      canProceed: false,
      severity: 'error',
      title: 'ไม่สามารถลดคะแนนดิบเต็มต่ำกว่าคะแนนที่บันทึกไว้ได้',
      scaleDesc,
      summary: `พบนักเรียน ${impact.incompatibleScoreCount} รายการที่มีคะแนนบันทึกไว้สูงกว่า ${formatScoreDisplay(impact.newRawMax)} (คะแนนสูงสุดที่มีอยู่คือ ${formatScoreDisplay(impact.maxRecordedRawScore)}) กรุณาแก้ไขคะแนนนักเรียนก่อนปรับลดคะแนนเต็ม`,
      affectedDraftCount: impact.affectedDraftCount ?? 0,
      affectedPublishedCount: impact.affectedPublishedCount ?? 0,
      isPublishedInStructure: Boolean(impact.isPublishedInStructure),
      sampleConversions: [],
    };
  }

  return {
    canProceed: true,
    severity: 'warning',
    title: 'ยืนยันการปรับสัดส่วนคะแนนของรายการที่มีการใช้งานแล้ว',
    scaleDesc,
    summary: `รายการนี้มีคะแนนที่บันทึกแล้ว ${impact.affectedDraftCount ?? 0} รายการ คะแนนดิบเดิมจะคงอยู่และคิดสัดส่วนใหม่ตามคะแนนเต็มใหม่ทันที (นักเรียนเห็นผลทันทีหากเปิดระบบตรวจคะแนน) และเกรดที่ยืนยันไว้ของรายวิชานี้ต้องยืนยันใหม่ (T18)`,
    affectedDraftCount: impact.affectedDraftCount ?? 0,
    affectedPublishedCount: impact.affectedPublishedCount ?? 0,
    isPublishedInStructure: Boolean(impact.isPublishedInStructure),
    sampleConversions: Array.isArray(impact.sampleConversions) ? impact.sampleConversions : [],
  };
}

function createEmptyPolicyDraft() {
  return {
    bands: [],
    rounding: ROUNDING_MODES.DISPLAY_2DP,
    missingPolicy: MISSING_POLICIES.PENDING_REVIEW,
    exemptPolicy: EXEMPT_POLICIES.EXCLUDE_MAX,
    usedTemplateDraft: false,
  };
}

function createDraftFromSavedPolicy(savedPolicy) {
  if (!savedPolicy) {
    return createEmptyPolicyDraft();
  }
  return {
    bands: Array.isArray(savedPolicy.bands)
      ? savedPolicy.bands.map((b) => ({
          grade: String(b.grade),
          minScore: String(b.minScore),
        }))
      : [],
    rounding: savedPolicy.rounding || ROUNDING_MODES.DISPLAY_2DP,
    missingPolicy: savedPolicy.missingPolicy || MISSING_POLICIES.PENDING_REVIEW,
    exemptPolicy: savedPolicy.exemptPolicy || EXEMPT_POLICIES.EXCLUDE_MAX,
    usedTemplateDraft: false,
  };
}

function createInitialState() {
  return {
    courseId: null,
    teacherUid: null,
    loading: false,
    loaded: false,
    saving: false,
    loadError: null,
    banner: null,
    course: null,
    chapters: [],
    assessments: [],
    gradingPolicy: null,
    planSummary: null,
    showArchived: false,
    semesterMaxForm: null,
    chapterForm: null,
    assessmentForm: null,
    pendingArchive: null,
    pendingMigration: null,
    policyDraft: createEmptyPolicyDraft(),
    policyErrors: {},
    simulatorScore: '79.5',
  };
}

function buildSectionSkeleton(title, progressOverlay = null) {
  const card = createEl('section', {
    className: 'app-card',
    attrs: { role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' },
  });
  card.append(
    createEl('span', {
      className: 'status-badge status-badge--info mb-3',
      text: 'กำลังโหลดโครงสร้างรายวิชา',
    }),
    createEl('h2', { className: 'app-section-title', text: title }),
    createEl('p', {
      className: 'app-muted mb-0',
      text: 'กำลังดึงข้อมูลบทเรียน รายการประเมิน และเกณฑ์การให้เกรดจากฐานข้อมูล...',
    })
  );
  if (progressOverlay) card.classList.add('kt-content-loading-host');
  const skeleton = createEl('div', {
    className: 'app-skeleton-group',
    attrs: { 'aria-hidden': 'true' },
  });
  skeleton.append(
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--title' }),
    createEl('div', { className: 'app-skeleton-line' }),
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--short' }),
    createEl('div', { className: 'app-skeleton-line' })
  );
  card.append(skeleton);
  if (progressOverlay) card.append(progressOverlay);
  return card;
}

export function createAssessmentsPageController({
  authService,
  serviceFactory = createDefaultAssessmentService,
  progressController = null,
} = {}) {
  const progress = createPageProgress({ controller: progressController, zone: 'T' });
  let migrationInFlight = false;
  let state = createInitialState();
  let hostEl = null;
  let activeAuthState = null;
  let loadRequestId = 0;

  function resetState() {
    loadRequestId += 1;
    migrationInFlight = false;
    progress.detach();
    state = createInitialState();
    activeAuthState = null;
    if (hostEl) {
      hostEl.replaceChildren();
    }
  }

  if (authService && typeof authService.registerCleanup === 'function') {
    authService.registerCleanup(resetState);
  }

  function getService() {
    if (!activeAuthState?.courseId || !activeAuthState?.uid) {
      throw new Error('Missing teacher auth context');
    }
    return serviceFactory({
      courseId: activeAuthState.courseId,
      teacherUid: activeAuthState.uid,
    });
  }

  async function loadData({
    force = false,
    preservePolicyDraft = false,
    afterLoadBanner = null,
    clearSavingAfterLoad = false,
    onLoaded = null,
  } = {}) {
    if (!activeAuthState?.courseId || !activeAuthState?.uid) {
      return;
    }
    if (
      !force &&
      state.loaded &&
      state.courseId === activeAuthState.courseId &&
      state.teacherUid === activeAuthState.uid
    ) {
      return;
    }

    const requestId = ++loadRequestId;
    state.courseId = activeAuthState.courseId;
    state.teacherUid = activeAuthState.uid;
    state.loading = true;
    state.loadError = null;
    const op = progress.begin(LOAD_SCOPE, { label: LOAD_LABEL });
    if (!clearSavingAfterLoad) {
      renderCurrent();
    }

    try {
      const service = getService();
      const data = await service.getCourseStructureAndPolicy({ onProgress: op.onProgress });
      op.succeed();
      if (requestId !== loadRequestId) {
        return;
      }
      state.course = data.course;
      state.chapters = data.chapters;
      state.assessments = data.assessments;
      state.gradingPolicy = data.gradingPolicy;
      state.planSummary = data.planSummary;
      if (!preservePolicyDraft || !state.loaded) {
        state.policyDraft = createDraftFromSavedPolicy(data.gradingPolicy);
        state.policyErrors = {};
      }
      state.loaded = true;
      state.loading = false;
      if (typeof onLoaded === 'function') {
        onLoaded();
      }
      if (afterLoadBanner !== null) {
        state.banner = afterLoadBanner;
      }
      if (clearSavingAfterLoad) {
        state.saving = false;
      }
      renderCurrent();
    } catch (error) {
      op.fail(error);
      if (requestId !== loadRequestId) {
        return;
      }
      state.loading = false;
      if (clearSavingAfterLoad) {
        state.saving = false;
      }
      state.loadError = mapAssessmentServiceError(error);
      renderCurrent();
    }
  }

  async function handleSaveSemesterMax(event) {
    event.preventDefault();
    if (state.saving || !state.semesterMaxForm) {
      return;
    }
    const validated = validateSemesterMaxInput(state.semesterMaxForm.value);
    if (!validated.valid) {
      state.semesterMaxForm.error = validated.error;
      renderCurrent({ focusSelector: '#semester-max-input' });
      return;
    }

    state.saving = true;
    state.banner = null;
    renderCurrent();

    try {
      const service = getService();
      const result = await service.updateCourseSemesterMax(validated.value);
      const nextBanner = result.policyAutoUnconfirmed
        ? {
            variant: 'warning',
            title: 'บันทึกคะแนนเต็มภาคเรียนแล้ว และปลดสถานะยืนยันเกณฑ์เกรดอัตโนมัติ (D014)',
            message: `ปรับคะแนนเต็มตลอดภาคเรียนเป็น ${formatScoreDisplay(result.course.semesterMax)} แล้ว เนื่องจากผลรวมแผนไม่ตรงกับคะแนนเต็มใหม่ ระบบจึงเปลี่ยนเกณฑ์เกรดกลับเป็น "ยังไม่ยืนยัน" กรุณาตรวจสอบและยืนยันเกณฑ์ใหม่`,
          }
        : {
            variant: 'success',
            title: 'บันทึกคะแนนเต็มตลอดภาคเรียนแล้ว',
            message: `คะแนนเต็มตลอดภาคเรียนปัจจุบันคือ ${formatScoreDisplay(result.course.semesterMax)} คะแนน (structureVersion v${result.course.structureVersion})`,
          };
      await loadData({
        force: true,
        preservePolicyDraft: false,
        afterLoadBanner: nextBanner,
        clearSavingAfterLoad: true,
        onLoaded: () => {
          state.semesterMaxForm = null;
        },
      });
    } catch (error) {
      const mapped = mapAssessmentServiceError(error);
      state.saving = false;
      state.semesterMaxForm.error = mapped.fieldErrors?.semesterMax || mapped.message;
      renderCurrent({ focusSelector: '#semester-max-input' });
    }
  }

  async function handleSaveChapter(event) {
    event.preventDefault();
    if (state.saving || !state.chapterForm) {
      return;
    }

    const validated = validateChapterInput({
      title: state.chapterForm.title,
      sortOrder: state.chapterForm.sortOrder,
      active: state.chapterForm.active,
    });
    if (!validated.valid) {
      state.chapterForm.errors = validated.errors;
      renderCurrent({ focusSelector: '#chapter-title-input' });
      return;
    }

    state.saving = true;
    state.banner = null;
    renderCurrent();

    try {
      const service = getService();
      let nextBanner;
      if (state.chapterForm.mode === 'create') {
        const created = await service.createChapter(validated.value);
        nextBanner = {
          variant: 'success',
          title: 'เพิ่มบทเรียนเรียบร้อยแล้ว',
          message: `สร้างบทเรียน "${created.title}" เรียบร้อยแล้ว`,
        };
      } else {
        const updated = await service.updateChapter(state.chapterForm.chapterId, validated.value);
        nextBanner = {
          variant: 'success',
          title: 'อัปเดตบทเรียนเรียบร้อยแล้ว',
          message: `บันทึกข้อมูลบทเรียน "${updated.title}" เรียบร้อยแล้ว`,
        };
      }
      await loadData({
        force: true,
        preservePolicyDraft: true,
        afterLoadBanner: nextBanner,
        clearSavingAfterLoad: true,
        onLoaded: () => {
          state.chapterForm = null;
        },
      });
    } catch (error) {
      const mapped = mapAssessmentServiceError(error);
      state.saving = false;
      state.chapterForm.errors = mapped.fieldErrors || { form: mapped.message };
      renderCurrent({ focusSelector: '#chapter-title-input' });
    }
  }

  async function handleSaveAssessment(event, { confirmScaleMigration = false } = {}) {
    if (event) {
      event.preventDefault();
    }
    if (state.saving || !state.assessmentForm) {
      return;
    }

    const form = state.assessmentForm;
    const payload = {
      chapterId: form.chapterId === '' ? null : form.chapterId,
      title: form.title,
      category: form.category,
      rawMax: form.rawMax,
      weightedMax: form.weightedMax,
      sortOrder: form.sortOrder,
      active: form.active,
    };

    const validated = validateAssessmentInput(payload);
    if (!validated.valid) {
      form.errors = validated.errors;
      renderCurrent({ focusSelector: '#assessment-title-input' });
      return;
    }

    state.saving = true;
    state.banner = null;
    // Scale migration has no service progress hook: honest indeterminate bar only (no fake percent).
    const migrationOp = confirmScaleMigration ? progress.begin(MIGRATION_SCOPE, { label: MIGRATION_LABEL }) : null;
    migrationInFlight = Boolean(migrationOp);
    renderCurrent();

    try {
      const service = getService();
      let result;
      if (form.mode === 'create') {
        result = await service.createAssessment(validated.value);
      } else {
        result = await service.updateAssessment(form.assessmentId, validated.value, {
          expectedVersion: form.expectedVersion,
          confirmScaleMigration,
        });
      }
      migrationOp?.succeed();
      migrationInFlight = false;

      const actionTitle =
        form.mode === 'create'
          ? 'เพิ่มรายการประเมินเรียบร้อยแล้ว'
          : confirmScaleMigration
            ? 'ปรับสัดส่วนคะแนนและบันทึกข้อมูลแล้ว'
            : 'อัปเดตรายการประเมินเรียบร้อยแล้ว';

      const nextBanner = result.policyAutoUnconfirmed
        ? {
            variant: 'warning',
            title: `${actionTitle} และปลดสถานะยืนยันเกณฑ์เกรดอัตโนมัติ (D014)`,
            message: `บันทึก "${result.assessment.title}" แล้ว เนื่องจากผลรวมคะแนนตามแผนไม่ตรงกับคะแนนเต็มตลอดภาคเรียน ระบบจึงเปลี่ยนสถานะเกณฑ์เกรดเป็น "ยังไม่ยืนยัน" กรุณาตรวจสอบและยืนยันเกณฑ์ใหม่`,
          }
        : {
            variant: 'success',
            title: actionTitle,
            message: `บันทึก "${result.assessment.title}" (${formatScoreDisplay(result.assessment.rawMax)} ดิบ → ${formatScoreDisplay(result.assessment.weightedMax)} ถ่วงน้ำหนัก) เรียบร้อยแล้ว`,
          };
      await loadData({
        force: true,
        preservePolicyDraft: !result.policyAutoUnconfirmed,
        afterLoadBanner: nextBanner,
        clearSavingAfterLoad: true,
        onLoaded: () => {
          state.assessmentForm = null;
          state.pendingMigration = null;
        },
      });
    } catch (error) {
      migrationOp?.fail(error);
      migrationInFlight = false;
      const mapped = mapAssessmentServiceError(error);
      state.saving = false;
      if (
        (mapped.code === 'assessment/migration-required' ||
          mapped.code === 'assessment/incompatible-raw-max') &&
        mapped.impact
      ) {
        state.pendingMigration = {
          impact: mapped.impact,
          acknowledged: false,
        };
        renderCurrent({ focusSelector: '[data-dialog="scale-migration"]' });
        return;
      }
      form.errors = mapped.fieldErrors || { form: mapped.message };
      renderCurrent({ focusSelector: '#assessment-title-input' });
    }
  }

  async function handleConfirmArchive() {
    if (state.saving || !state.pendingArchive) {
      return;
    }
    const target = state.pendingArchive;
    state.saving = true;
    state.banner = null;
    renderCurrent();

    try {
      const service = getService();
      if (target.kind === 'chapter') {
        await service.setChapterActive(target.id, target.nextActive);
        const nextBanner = {
          variant: 'success',
          title: target.nextActive ? 'เปิดใช้งานบทเรียนกลับแล้ว' : 'ปิดใช้งานบทเรียนแล้ว',
          message: `${target.nextActive ? 'เปิดใช้งาน' : 'ปิดใช้งาน'}บทเรียน "${target.title}" เรียบร้อยแล้ว (ไม่ลบประวัติคะแนนเดิม)`,
        };
        await loadData({
          force: true,
          preservePolicyDraft: true,
          afterLoadBanner: nextBanner,
          clearSavingAfterLoad: true,
          onLoaded: () => {
            state.pendingArchive = null;
          },
        });
      } else {
        const result = await service.setAssessmentActive(target.id, target.nextActive, {
          expectedVersion: target.version,
        });
        const nextBanner = result.policyAutoUnconfirmed
          ? {
              variant: 'warning',
              title: `${target.nextActive ? 'เปิดใช้งานรายการกลับแล้ว' : 'ปิดใช้งานรายการแล้ว'} และปลดสถานะยืนยันเกณฑ์เกรดอัตโนมัติ (D014)`,
              message: `อัปเดตสถานะ "${target.title}" เรียบร้อยแล้ว (ประวัติคะแนนเดิมยังอยู่ครบ) เนื่องจากผลรวมคะแนนตามแผนเปลี่ยน ระบบจึงปลดสถานะยืนยันเกณฑ์เกรด กรุณายืนยันใหม่เมื่อแผนครบ`,
            }
          : {
              variant: 'success',
              title: target.nextActive ? 'เปิดใช้งานรายการประเมินกลับแล้ว' : 'ปิดใช้งานรายการประเมินแล้ว',
              message: `${target.nextActive ? 'เปิดใช้งาน' : 'ปิดใช้งาน'} "${target.title}" เรียบร้อยแล้ว (ประวัติคะแนนเดิมยังคงอยู่)`,
            };
        await loadData({
          force: true,
          preservePolicyDraft: !result.policyAutoUnconfirmed,
          afterLoadBanner: nextBanner,
          clearSavingAfterLoad: true,
          onLoaded: () => {
            state.pendingArchive = null;
          },
        });
      }
    } catch (error) {
      const mapped = mapAssessmentServiceError(error);
      state.saving = false;
      state.pendingArchive = null;
      state.banner = {
        variant: 'error',
        title: 'ไม่สามารถอัปเดตสถานะรายการได้',
        message: mapped.message,
      };
      renderCurrent();
    }
  }

  async function handleSavePolicy({ confirmed }) {
    if (state.saving) {
      return;
    }

    const parsedBands = parseBandRowsFromDraft(state.policyDraft.bands);
    const payload = {
      bands: parsedBands,
      rounding: state.policyDraft.rounding,
      missingPolicy: state.policyDraft.missingPolicy,
      exemptPolicy: state.policyDraft.exemptPolicy,
      confirmed: Boolean(confirmed),
    };

    const validation = validateGradingPolicy(payload, {
      semesterMax: state.planSummary?.semesterMax,
      plannedTotal: state.planSummary?.plannedTotal,
      activeAssessmentCount: state.planSummary?.activeCount,
    });

    if (!validation.valid) {
      state.policyErrors = validation.errors;
      state.banner = {
        variant: 'error',
        title: confirmed ? 'ยังไม่สามารถยืนยันเกณฑ์การให้เกรดได้' : 'ข้อมูลเกณฑ์เกรดไม่ถูกต้อง',
        message:
          Object.values(validation.errors)[0] ||
          validation.confirmationBlockers[0] ||
          'กรุณาตรวจสอบข้อมูลเกณฑ์เกรดอีกครั้ง',
      };
      renderCurrent();
      return;
    }

    state.saving = true;
    state.banner = null;
    state.policyErrors = {};
    renderCurrent();

    try {
      const service = getService();
      const expectedPolicyVersion = state.gradingPolicy ? state.gradingPolicy.policyVersion : 0;
      const result = await service.saveGradingPolicy(payload, { expectedPolicyVersion });
      const nextBanner = result.policy.confirmed
        ? {
            variant: 'success',
            title: 'ยืนยันเกณฑ์การให้เกรดเรียบร้อยแล้ว',
            message: `บันทึกและยืนยันเกณฑ์การให้เกรดเวอร์ชัน v${result.policy.policyVersion} (${result.policy.bands.length} ระดับ) เรียบร้อยแล้ว`,
          }
        : {
            variant: 'success',
            title: 'บันทึกร่างเกณฑ์การให้เกรดเรียบร้อยแล้ว',
            message: `บันทึกร่างเกณฑ์เวอร์ชัน v${result.policy.policyVersion} แล้ว (สถานะยังไม่ยืนยัน — ระบบจะยังไม่แสดงเกรดสุดท้ายจนกว่าจะกดยืนยัน)`,
          };
      await loadData({
        force: true,
        preservePolicyDraft: false,
        afterLoadBanner: nextBanner,
        clearSavingAfterLoad: true,
      });
    } catch (error) {
      const mapped = mapAssessmentServiceError(error);
      state.saving = false;
      state.policyErrors = mapped.fieldErrors || {};
      state.banner = {
        variant: 'error',
        title: 'ไม่สามารถบันทึกเกณฑ์การให้เกรดได้',
        message: mapped.message,
      };
      renderCurrent();
    }
  }

  function buildBanner() {
    if (!state.banner) {
      return null;
    }
    const alert = createEl('div', {
      className: `app-alert app-alert--${state.banner.variant} mt-0`,
      attrs: {
        role: state.banner.variant === 'error' ? 'alert' : 'status',
        'aria-live': 'polite',
        'data-banner': state.banner.variant,
      },
    });
    alert.append(
      createEl('div', { className: 'app-alert-title', text: state.banner.title }),
      createEl('p', { className: 'mb-0 mt-1', text: state.banner.message })
    );
    return alert;
  }

  function buildSummarySection() {
    const card = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'page-heading' },
    });

    const header = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    const courseTitle = state.course?.title || activeAuthState?.course?.title || 'รายวิชา';
    const subjectCode = state.course?.subjectCode || activeAuthState?.course?.subjectCode || '';
    const subtitle = subjectCode
      ? `${courseTitle} (${subjectCode}) · โครงสร้างบทเรียน รายการประเมิน และเกณฑ์เกรดแบบกำหนดเอง`
      : `${courseTitle} · โครงสร้างบทเรียน รายการประเมิน และเกณฑ์เกรดแบบกำหนดเอง`;

    const eyebrow = createEl('span', { className: 'kt-eyebrow teacher-page-eyebrow' });
    eyebrow.append(createIcon('list-check', { className: 'teacher-page-eyebrow-icon' }), document.createTextNode('ASSESSMENTS & GRADING'));
    titleWrap.append(
      eyebrow,
      createEl('h1', {
        className: 'app-page-title',
        text: 'โครงสร้างบทเรียนและเกณฑ์คะแนน',
        attrs: { id: 'page-heading' },
      }),
      createEl('p', { className: 'app-muted mb-0', text: subtitle })
    );

    const actions = createEl('div', { className: 'app-header-actions' });
    const editMaxBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'แก้ไขคะแนนเต็มภาคเรียน',
      attrs: {
        type: 'button',
        'data-action': 'open-semester-max-form',
        ...(state.loading || state.saving || !state.loaded ? { disabled: 'disabled' } : {}),
      },
    });
    editMaxBtn.addEventListener('click', () => {
      state.semesterMaxForm = {
        value: String(state.course?.semesterMax ?? 100),
        error: null,
      };
      renderCurrent({ focusSelector: '#semester-max-input' });
    });

    const refreshBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      attrs: {
        type: 'button',
        'data-action': 'refresh-assessments',
        ...(state.loading || state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    refreshBtn.append(
      createIcon('rotate-right'),
      createEl('span', { text: state.loading ? 'กำลังโหลด...' : 'รีเฟรชข้อมูล' })
    );
    refreshBtn.addEventListener('click', () => {
      state.banner = null;
      loadData({ force: true, preservePolicyDraft: false });
    });

    actions.append(editMaxBtn, refreshBtn);
    header.append(titleWrap, actions);
    card.append(header);

    if (state.loaded && state.planSummary && state.course) {
      const badge = getPlanStatusBadge(state.planSummary);
      const badgeWrap = createEl('div', { className: 'mt-3 d-flex flex-wrap gap-2 align-items-center' });
      badgeWrap.append(
        createEl('span', {
          className: `status-badge status-badge--${badge.variant}`,
          text: badge.label,
          attrs: { 'data-plan-status': state.planSummary.status },
        }),
        createEl('span', {
          className: 'status-badge status-badge--info',
          text: `โครงสร้าง v${state.course.structureVersion}`,
          attrs: { 'data-structure-version': String(state.course.structureVersion) },
        })
      );
      card.append(
        badgeWrap,
        createEl('p', { className: 'app-muted mt-2 mb-0', text: badge.detail })
      );

      const statsGrid = createEl('div', { className: 'app-stats-grid' });
      const activeChaptersCount = state.chapters.filter((c) => c.active !== false).length;
      const policyText = !state.gradingPolicy
        ? 'ยังไม่เคยบันทึก'
        : state.gradingPolicy.confirmed
          ? `ยืนยันแล้ว (v${state.gradingPolicy.policyVersion})`
          : `ร่างยังไม่ยืนยัน (v${state.gradingPolicy.policyVersion})`;

      for (const stat of [
        {
          label: 'คะแนนเต็มตามแผน / ตลอดภาคเรียน',
          value: `${formatScoreDisplay(state.planSummary.plannedTotal)} / ${formatScoreDisplay(state.planSummary.semesterMax)}`,
          detail: `เปิดใช้งาน ${state.planSummary.activeCount} รายการ · ปิดใช้งาน ${state.planSummary.archivedCount} รายการ`,
        },
        {
          label: 'สัดส่วนตามหมวด (งาน / ย่อย / กลาง / ปลาย)',
          value: `${formatScoreDisplay(state.planSummary.byCategory.work)} / ${formatScoreDisplay(state.planSummary.byCategory.quiz)} / ${formatScoreDisplay(state.planSummary.byCategory.midterm)} / ${formatScoreDisplay(state.planSummary.byCategory.final)}`,
          detail: `บทเรียนที่เปิดใช้งาน ${activeChaptersCount} บท`,
        },
        {
          label: 'สถานะเกณฑ์การให้เกรด',
          value: policyText,
          detail: state.gradingPolicy?.confirmed
            ? 'พร้อมใช้ประมวลผลเกรดเมื่อคะแนนครบ'
            : 'ยังไม่แสดงเกรดสุดท้ายจนกว่าครูจะยืนยันเกณฑ์',
        },
      ]) {
        const box = createEl('div', { className: 'app-stat-box' });
        box.append(
          createEl('span', { className: 'app-stat-label', text: stat.label }),
          createEl('strong', { className: 'app-stat-value app-num', text: stat.value }),
          createEl('span', { className: 'app-stat-detail', text: stat.detail })
        );
        statsGrid.append(box);
      }
      card.append(statsGrid);
    }

    if (state.semesterMaxForm) {
      const formPanel = createEl('form', {
        className: 'app-form-panel',
        attrs: { novalidate: 'novalidate', 'data-form': 'semester-max' },
      });
      formPanel.addEventListener('submit', handleSaveSemesterMax);
      formPanel.append(
        createEl('h2', {
          className: 'app-subsection-title',
          text: 'แก้ไขคะแนนเต็มตลอดภาคเรียน',
        })
      );

      const field = createEl('div', { className: 'app-field' });
      const label = createEl('label', {
        className: 'app-label',
        text: 'คะแนนเต็มตลอดภาคเรียน (semesterMax)',
        attrs: { for: 'semester-max-input' },
      });
      const input = createEl('input', {
        className: 'form-control app-input',
        attrs: {
          id: 'semester-max-input',
          type: 'number',
          step: 'any',
          min: '0.01',
          value: state.semesterMaxForm.value,
          ...(state.saving ? { disabled: 'disabled' } : {}),
        },
      });
      input.addEventListener('input', (e) => {
        state.semesterMaxForm.value = e.target.value;
        state.semesterMaxForm.error = null;
      });
      field.append(
        label,
        input,
        createEl('p', {
          className: 'app-field-help',
          text: 'หากปรับค่าแล้วผลรวมแผนไม่ตรงกับคะแนนเต็มใหม่ ระบบจะปลดสถานะยืนยันเกณฑ์เกรดอัตโนมัติ (D014)',
        })
      );
      if (state.semesterMaxForm.error) {
        field.append(
          createEl('p', {
            className: 'app-field-error',
            text: state.semesterMaxForm.error,
            attrs: { role: 'alert' },
          })
        );
      }
      formPanel.append(field);

      const formActions = createEl('div', { className: 'app-actions' });
      const saveBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        text: state.saving ? 'กำลังบันทึก...' : 'บันทึกคะแนนเต็มภาคเรียน',
        attrs: {
          type: 'submit',
          'data-action': 'submit-semester-max',
          ...(state.saving ? { disabled: 'disabled' } : {}),
        },
      });
      const cancelBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ยกเลิก',
        attrs: { type: 'button', ...(state.saving ? { disabled: 'disabled' } : {}) },
      });
      cancelBtn.addEventListener('click', () => {
        state.semesterMaxForm = null;
        renderCurrent();
      });
      formActions.append(saveBtn, cancelBtn);
      formPanel.append(formActions);
      card.append(formPanel);
    }

    if (state.loading && state.loaded) {
      const refreshBar = progress.bar(LOAD_SCOPE, { label: LOAD_LABEL });
      refreshBar.classList.add('mt-3');
      card.append(refreshBar);
    }

    return card;
  }

  function buildArchiveDialog() {
    if (!state.pendingArchive) {
      return null;
    }
    const target = state.pendingArchive;
    const isActivating = target.nextActive === true;
    const dialog = createEl('div', {
      className: `app-alert app-alert--${isActivating ? 'info' : 'warning'}`,
      attrs: {
        role: 'alertdialog',
        'aria-modal': 'false',
        tabindex: '-1',
        'data-dialog': 'archive-confirm',
      },
    });
    dialog.append(
      createEl('div', {
        className: 'app-alert-title',
        text: isActivating
          ? `ยืนยันการเปิดใช้งาน "${target.title}" กลับคืน`
          : `ยืนยันการปิดใช้งาน "${target.title}" (Archive)`,
      }),
      createEl('p', {
        className: 'mb-0 mt-1',
        text: isActivating
          ? 'รายการนี้จะกลับมานับรวมในคะแนนเต็มตามแผนของรายวิชาอีกครั้ง'
          : 'ระบบจะปิดใช้งานแบบไม่ลบถาวร ประวัติคะแนนที่เคยบันทึกไว้จะยังคงอยู่ครบถ้วน (และจะไม่นับรวมในคะแนนเต็มตามแผนปัจจุบัน)',
      })
    );
    const actions = createEl('div', { className: 'app-actions' });
    const confirmBtn = createEl('button', {
      className: isActivating ? 'app-btn app-btn--primary' : 'app-btn app-btn--danger',
      text: state.saving
        ? 'กำลังดำเนินการ...'
        : isActivating
          ? 'ยืนยันเปิดใช้งานกลับ'
          : 'ยืนยันปิดใช้งาน',
      attrs: {
        type: 'button',
        'data-action': 'confirm-archive',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    confirmBtn.addEventListener('click', handleConfirmArchive);

    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ยกเลิก',
      attrs: { type: 'button', ...(state.saving ? { disabled: 'disabled' } : {}) },
    });
    cancelBtn.addEventListener('click', () => {
      state.pendingArchive = null;
      renderCurrent();
    });

    actions.append(confirmBtn, cancelBtn);
    dialog.append(actions);
    return dialog;
  }

  function buildMigrationDialog() {
    if (!state.pendingMigration?.impact) {
      return null;
    }
    const vm = buildMigrationDialogViewModel(state.pendingMigration.impact);
    if (!vm) {
      return null;
    }

    const dialog = createEl('div', {
      className: `app-alert app-alert--${vm.severity}`,
      attrs: {
        role: 'alertdialog',
        'aria-modal': 'false',
        tabindex: '-1',
        'data-dialog': 'scale-migration',
      },
    });

    dialog.append(
      createEl('div', { className: 'app-alert-title', text: vm.title }),
      createEl('p', { className: 'mb-1 mt-1 fw-semibold', text: vm.scaleDesc }),
      createEl('p', { className: 'mb-2', text: vm.summary })
    );

    if (vm.sampleConversions.length > 0) {
      const tableWrap = createEl('div', { className: 'table-scroll-x mt-2' });
      const table = createEl('table', { className: 'app-table' });
      const thead = createEl('thead');
      const headRow = createEl('tr');
      for (const col of ['ตัวอย่างคะแนนดิบ', 'คะแนนถ่วงน้ำหนักเดิม', 'คะแนนถ่วงน้ำหนักใหม่']) {
        headRow.append(createEl('th', { text: col, attrs: { scope: 'col' } }));
      }
      thead.append(headRow);

      const tbody = createEl('tbody');
      for (const sample of vm.sampleConversions) {
        const tr = createEl('tr');
        tr.append(
          createEl('td', { className: 'app-num', text: formatScoreDisplay(sample.sampleRaw) }),
          createEl('td', { className: 'app-num', text: formatScoreDisplay(sample.oldWeighted) }),
          createEl('td', { className: 'app-num', text: formatScoreDisplay(sample.newWeighted) })
        );
        tbody.append(tr);
      }
      table.append(thead, tbody);
      tableWrap.append(table);
      dialog.append(tableWrap);
    }

    if (vm.canProceed) {
      const checkWrap = createEl('div', { className: 'app-checkbox-field mt-3' });
      const checkbox = createEl('input', {
        className: 'form-check-input app-checkbox',
        attrs: {
          id: 'migration-ack-checkbox',
          type: 'checkbox',
          'data-action': 'migration-ack',
          ...(state.pendingMigration.acknowledged ? { checked: 'checked' } : {}),
          ...(state.saving ? { disabled: 'disabled' } : {}),
        },
      });
      checkbox.addEventListener('change', (e) => {
        state.pendingMigration.acknowledged = e.target.checked;
        renderCurrent();
      });
      const label = createEl('label', {
        className: 'app-checkbox-label',
        text: 'ฉันได้ตรวจสอบผลกระทบการปรับสัดส่วนคะแนนและยืนยันการอัปเดตรายการนี้',
        attrs: { for: 'migration-ack-checkbox' },
      });
      checkWrap.append(checkbox, label);
      dialog.append(checkWrap);
    }

    const actions = createEl('div', { className: 'app-actions' });
    if (vm.canProceed) {
      const confirmBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        text: state.saving ? 'กำลังบันทึก...' : 'ยืนยันปรับสัดส่วนคะแนน',
        attrs: {
          type: 'button',
          'data-action': 'confirm-scale-migration',
          ...(!state.pendingMigration.acknowledged || state.saving ? { disabled: 'disabled' } : {}),
        },
      });
      confirmBtn.addEventListener('click', () => {
        handleSaveAssessment(null, { confirmScaleMigration: true });
      });
      actions.append(confirmBtn);
    } else {
      const lockedBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ไม่สามารถยืนยันได้จนกว่าจะแก้คะแนนที่เกินเต็ม',
        attrs: {
          type: 'button',
          disabled: 'disabled',
          'aria-disabled': 'true',
          'data-action': 'confirm-scale-migration-locked',
        },
      });
      actions.append(lockedBtn);
    }

    const closeBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ปิดหน้าต่างตรวจสอบ',
      attrs: { type: 'button', 'data-action': 'cancel-scale-migration' },
    });
    closeBtn.addEventListener('click', () => {
      state.pendingMigration = null;
      renderCurrent();
    });
    actions.append(closeBtn);
    if (migrationInFlight) {
      const migrationBar = progress.bar(MIGRATION_SCOPE, { label: MIGRATION_LABEL });
      migrationBar.classList.add('mt-3');
      dialog.append(migrationBar);
    }
    dialog.append(actions);
    return dialog;
  }

  function buildChapterForm() {
    if (!state.chapterForm) {
      return null;
    }
    const form = state.chapterForm;
    const panel = createEl('form', {
      className: 'app-form-panel',
      attrs: { novalidate: 'novalidate', 'data-form': 'chapter' },
    });
    panel.addEventListener('submit', handleSaveChapter);
    panel.append(
      createEl('h3', {
        className: 'app-subsection-title',
        text: form.mode === 'create' ? 'เพิ่มบทเรียนใหม่' : 'แก้ไขข้อมูลบทเรียน',
      })
    );

    if (form.errors?.form) {
      panel.append(
        createEl('div', {
          className: 'app-alert app-alert--error mt-0 mb-3',
          text: form.errors.form,
          attrs: { role: 'alert' },
        })
      );
    }

    const grid = createEl('div', { className: 'app-form-grid' });

    const titleField = createEl('div', { className: 'app-field' });
    titleField.append(
      createEl('label', {
        className: 'app-label',
        text: 'ชื่อบทเรียน',
        attrs: { for: 'chapter-title-input' },
      })
    );
    const titleInput = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id: 'chapter-title-input',
        type: 'text',
        maxlength: '120',
        placeholder: 'เช่น บทที่ 1 แม่เหล็กและไฟฟ้า (ตามหลักสูตรจริง)',
        value: form.title,
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    titleInput.addEventListener('input', (e) => {
      form.title = e.target.value;
    });
    titleField.append(titleInput);
    if (form.errors?.title) {
      titleField.append(
        createEl('p', { className: 'app-field-error', text: form.errors.title, attrs: { role: 'alert' } })
      );
    }

    const orderField = createEl('div', { className: 'app-field' });
    orderField.append(
      createEl('label', {
        className: 'app-label',
        text: 'ลำดับการแสดงผล (จำนวนเต็ม)',
        attrs: { for: 'chapter-order-input' },
      })
    );
    const orderInput = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id: 'chapter-order-input',
        type: 'number',
        step: '1',
        min: '0',
        max: '9999',
        value: String(form.sortOrder),
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    orderInput.addEventListener('input', (e) => {
      form.sortOrder = e.target.value;
    });
    orderField.append(orderInput);
    if (form.errors?.sortOrder) {
      orderField.append(
        createEl('p', {
          className: 'app-field-error',
          text: form.errors.sortOrder,
          attrs: { role: 'alert' },
        })
      );
    }

    grid.append(titleField, orderField);
    panel.append(grid);

    const actions = createEl('div', { className: 'app-actions' });
    const submitBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      text: state.saving
        ? 'กำลังบันทึก...'
        : form.mode === 'create'
          ? 'บันทึกบทเรียน'
          : 'บันทึกการแก้ไขบทเรียน',
      attrs: {
        type: 'submit',
        'data-action': 'submit-chapter',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ยกเลิก',
      attrs: { type: 'button', ...(state.saving ? { disabled: 'disabled' } : {}) },
    });
    cancelBtn.addEventListener('click', () => {
      state.chapterForm = null;
      renderCurrent();
    });
    actions.append(submitBtn, cancelBtn);
    panel.append(actions);
    return panel;
  }

  function buildAssessmentForm() {
    if (!state.assessmentForm) {
      return null;
    }
    const form = state.assessmentForm;
    const isExamCategory = form.category === 'midterm' || form.category === 'final';
    const activeChapters = state.chapters.filter(
      (c) => c.active !== false || c.id === form.chapterId
    );

    const panel = createEl('form', {
      className: 'app-form-panel',
      attrs: { novalidate: 'novalidate', 'data-form': 'assessment' },
    });
    panel.addEventListener('submit', (e) => handleSaveAssessment(e, { confirmScaleMigration: false }));
    panel.append(
      createEl('h3', {
        className: 'app-subsection-title',
        text: form.mode === 'create' ? 'เพิ่มรายการประเมินใหม่' : `แก้ไขรายการประเมิน (${form.assessmentId})`,
      })
    );

    if (form.errors?.form) {
      panel.append(
        createEl('div', {
          className: 'app-alert app-alert--error mt-0 mb-3',
          text: form.errors.form,
          attrs: { role: 'alert' },
        })
      );
    }

    const grid = createEl('div', { className: 'app-form-grid' });

    // Category select
    const catField = createEl('div', { className: 'app-field' });
    catField.append(
      createEl('label', {
        className: 'app-label',
        text: 'หมวดรายการประเมิน',
        attrs: { for: 'assessment-category-select' },
      })
    );
    const catSelect = createEl('select', {
      className: 'form-select app-input',
      attrs: {
        id: 'assessment-category-select',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    for (const [key, meta] of Object.entries(CATEGORY_META)) {
      const opt = createEl('option', { text: `${meta.label} (${key})`, attrs: { value: key } });
      if (form.category === key) {
        opt.selected = true;
      }
      catSelect.append(opt);
    }
    catSelect.addEventListener('change', (e) => {
      form.category = e.target.value;
      if (form.category === 'midterm' || form.category === 'final') {
        if (!form.chapterId) {
          form.chapterId = '';
        }
      } else if (!form.chapterId && activeChapters.length > 0) {
        form.chapterId = activeChapters[0].id;
      }
      renderCurrent({ focusSelector: '#assessment-category-select' });
    });
    catField.append(catSelect);
    if (form.errors?.category) {
      catField.append(
        createEl('p', { className: 'app-field-error', text: form.errors.category, attrs: { role: 'alert' } })
      );
    }

    // Chapter select (D014: null allowed only for midterm/final)
    const chField = createEl('div', { className: 'app-field' });
    chField.append(
      createEl('label', {
        className: 'app-label',
        text: isExamCategory ? 'บทเรียนที่เกี่ยวข้อง (ไม่บังคับสำหรับข้อสอบ)' : 'บทเรียนที่สังกัด (บังคับ)',
        attrs: { for: 'assessment-chapter-select' },
      })
    );
    const chSelect = createEl('select', {
      className: 'form-select app-input',
      attrs: {
        id: 'assessment-chapter-select',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    if (isExamCategory) {
      const noneOpt = createEl('option', {
        text: 'ไม่สังกัดบทเรียน (สอบระดับรายวิชา)',
        attrs: { value: '' },
      });
      if (!form.chapterId) {
        noneOpt.selected = true;
      }
      chSelect.append(noneOpt);
    } else if (activeChapters.length === 0) {
      chSelect.append(
        createEl('option', { text: '— กรุณาเพิ่มบทเรียนก่อน —', attrs: { value: '' } })
      );
    }
    for (const ch of activeChapters) {
      const label = ch.active === false ? `${ch.title} (ปิดใช้งาน)` : ch.title;
      const opt = createEl('option', { text: label, attrs: { value: ch.id } });
      if (form.chapterId === ch.id) {
        opt.selected = true;
      }
      chSelect.append(opt);
    }
    chSelect.addEventListener('change', (e) => {
      form.chapterId = e.target.value;
    });
    chField.append(chSelect);
    if (form.errors?.chapterId) {
      chField.append(
        createEl('p', { className: 'app-field-error', text: form.errors.chapterId, attrs: { role: 'alert' } })
      );
    }

    // Title
    const titleField = createEl('div', { className: 'app-field' });
    titleField.append(
      createEl('label', {
        className: 'app-label',
        text: 'ชื่อรายการประเมิน',
        attrs: { for: 'assessment-title-input' },
      })
    );
    const titleInput = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id: 'assessment-title-input',
        type: 'text',
        maxlength: '120',
        placeholder: 'เช่น ใบงานที่ 1 หรือ สอบย่อยบทที่ 1',
        value: form.title,
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    titleInput.addEventListener('input', (e) => {
      form.title = e.target.value;
    });
    titleField.append(titleInput);
    if (form.errors?.title) {
      titleField.append(
        createEl('p', { className: 'app-field-error', text: form.errors.title, attrs: { role: 'alert' } })
      );
    }

    // Sort order
    const orderField = createEl('div', { className: 'app-field' });
    orderField.append(
      createEl('label', {
        className: 'app-label',
        text: 'ลำดับรายการ (sortOrder)',
        attrs: { for: 'assessment-order-input' },
      })
    );
    const orderInput = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id: 'assessment-order-input',
        type: 'number',
        step: '1',
        min: '0',
        max: '9999',
        value: String(form.sortOrder),
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    orderInput.addEventListener('input', (e) => {
      form.sortOrder = e.target.value;
    });
    orderField.append(orderInput);
    if (form.errors?.sortOrder) {
      orderField.append(
        createEl('p', { className: 'app-field-error', text: form.errors.sortOrder, attrs: { role: 'alert' } })
      );
    }

    // Live weighted preview element updated without re-rendering inputs
    const previewEl = createEl('p', {
      className: 'app-notice mt-3 mb-0 app-num',
      text: formatWeightedConversionPreview(form.rawMax, form.weightedMax).text,
      attrs: { 'data-preview': 'weighted-conversion' },
    });

    const syncWeightedPreview = () => {
      const prev = formatWeightedConversionPreview(form.rawMax, form.weightedMax);
      previewEl.textContent = prev.valid
        ? prev.text
        : 'กรอกคะแนนดิบเต็ม (> 0) และคะแนนถ่วงน้ำหนัก (>= 0) เพื่อดูตัวอย่างการแปลงคะแนน';
    };

    // rawMax
    const rawMaxField = createEl('div', { className: 'app-field' });
    rawMaxField.append(
      createEl('label', {
        className: 'app-label',
        text: 'คะแนนดิบเต็ม (rawMax > 0)',
        attrs: { for: 'assessment-raw-max-input' },
      })
    );
    const rawMaxInput = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id: 'assessment-raw-max-input',
        type: 'number',
        step: 'any',
        min: '0.01',
        value: String(form.rawMax),
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    rawMaxInput.addEventListener('input', (e) => {
      form.rawMax = e.target.value;
      syncWeightedPreview();
    });
    rawMaxField.append(rawMaxInput);
    if (form.errors?.rawMax) {
      rawMaxField.append(
        createEl('p', { className: 'app-field-error', text: form.errors.rawMax, attrs: { role: 'alert' } })
      );
    }

    // weightedMax
    const weightedMaxField = createEl('div', { className: 'app-field' });
    weightedMaxField.append(
      createEl('label', {
        className: 'app-label',
        text: 'คะแนนถ่วงน้ำหนักเต็ม (weightedMax >= 0)',
        attrs: { for: 'assessment-weighted-max-input' },
      })
    );
    const weightedMaxInput = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id: 'assessment-weighted-max-input',
        type: 'number',
        step: 'any',
        min: '0',
        value: String(form.weightedMax),
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    weightedMaxInput.addEventListener('input', (e) => {
      form.weightedMax = e.target.value;
      syncWeightedPreview();
    });
    weightedMaxField.append(weightedMaxInput);
    if (form.errors?.weightedMax) {
      weightedMaxField.append(
        createEl('p', {
          className: 'app-field-error',
          text: form.errors.weightedMax,
          attrs: { role: 'alert' },
        })
      );
    }

    grid.append(catField, chField, titleField, orderField, rawMaxField, weightedMaxField);
    panel.append(grid);
    syncWeightedPreview();
    panel.append(previewEl);

    const actions = createEl('div', { className: 'app-actions' });
    const submitBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      text: state.saving
        ? 'กำลังบันทึก...'
        : form.mode === 'create'
          ? 'บันทึกรายการประเมิน'
          : 'บันทึกการแก้ไขรายการ',
      attrs: {
        type: 'submit',
        'data-action': 'submit-assessment',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ยกเลิก',
      attrs: { type: 'button', ...(state.saving ? { disabled: 'disabled' } : {}) },
    });
    cancelBtn.addEventListener('click', () => {
      state.assessmentForm = null;
      state.pendingMigration = null;
      renderCurrent();
    });
    actions.append(submitBtn, cancelBtn);
    panel.append(actions);
    return panel;
  }

  function buildStructureSection() {
    const card = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'structure-section-heading' },
    });

    const header = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    titleWrap.append(
      createEl('h2', {
        className: 'app-section-title',
        text: 'บทเรียนและรายการประเมิน',
        attrs: { id: 'structure-section-heading' },
      }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: 'เพิ่มหรือปรับโครงสร้างได้อิสระตามแผนการสอนจริง รหัสรายการคงที่แม้เปลี่ยนชื่อ และใช้การปิดใช้งานแทนการลบประวัติคะแนน',
      })
    );

    const actions = createEl('div', { className: 'app-header-actions' });
    const addChapterBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: '+ เพิ่มบทเรียน',
      attrs: {
        type: 'button',
        'data-action': 'open-create-chapter',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    addChapterBtn.addEventListener('click', () => {
      const nextOrder = state.chapters.length + 1;
      state.chapterForm = {
        mode: 'create',
        chapterId: null,
        title: '',
        sortOrder: String(nextOrder),
        active: true,
        errors: {},
      };
      state.assessmentForm = null;
      renderCurrent({ focusSelector: '#chapter-title-input' });
    });

    const addAssessmentBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      text: '+ เพิ่มรายการประเมิน',
      attrs: {
        type: 'button',
        'data-action': 'open-create-assessment',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    addAssessmentBtn.addEventListener('click', () => {
      const firstActiveChapter = state.chapters.find((c) => c.active !== false);
      state.assessmentForm = {
        mode: 'create',
        assessmentId: null,
        expectedVersion: null,
        category: firstActiveChapter ? 'work' : 'midterm',
        chapterId: firstActiveChapter ? firstActiveChapter.id : '',
        title: '',
        rawMax: '10',
        weightedMax: '5',
        sortOrder: String(state.assessments.length + 1),
        active: true,
        errors: {},
      };
      state.chapterForm = null;
      state.pendingMigration = null;
      renderCurrent({ focusSelector: '#assessment-title-input' });
    });

    actions.append(addChapterBtn, addAssessmentBtn);
    header.append(titleWrap, actions);
    card.append(header);

    // Show archived toggle
    const toggleWrap = createEl('div', { className: 'app-checkbox-field mt-3' });
    const showArchCheckbox = createEl('input', {
      className: 'form-check-input app-checkbox',
      attrs: {
        id: 'show-archived-structure-checkbox',
        type: 'checkbox',
        'data-action': 'toggle-show-archived',
        ...(state.showArchived ? { checked: 'checked' } : {}),
      },
    });
    showArchCheckbox.addEventListener('change', (e) => {
      state.showArchived = e.target.checked;
      renderCurrent();
    });
    toggleWrap.append(
      showArchCheckbox,
      createEl('label', {
        className: 'app-checkbox-label',
        text: 'แสดงบทเรียนและรายการประเมินที่ปิดใช้งาน (Archived)',
        attrs: { for: 'show-archived-structure-checkbox' },
      })
    );
    card.append(toggleWrap);

    const archiveDialog = buildArchiveDialog();
    if (archiveDialog) {
      card.append(archiveDialog);
    }

    const migrationDialog = buildMigrationDialog();
    if (migrationDialog) {
      card.append(migrationDialog);
    }

    const chapterFormEl = buildChapterForm();
    if (chapterFormEl) {
      card.append(chapterFormEl);
    }

    const assessmentFormEl = buildAssessmentForm();
    if (assessmentFormEl) {
      card.append(assessmentFormEl);
    }

    // Chapters management table
    const visibleChapters = state.showArchived
      ? state.chapters
      : state.chapters.filter((c) => c.active !== false);

    card.append(
      createEl('h3', {
        className: 'app-subsection-title mt-4',
        text: `รายการบทเรียน (${visibleChapters.length})`,
      })
    );

    if (visibleChapters.length === 0) {
      const emptyChapters = createEl('div', { className: 'app-empty-state' });
      emptyChapters.append(
        createIcon('database', { className: 'teacher-empty-icon' }),
        createEl('p', {
          className: 'fw-semibold mb-1',
          text: 'ยังไม่มีบทเรียนที่เปิดใช้งานในรายวิชานี้',
        }),
        createEl('p', {
          className: 'app-muted mb-0',
          text: 'กดปุ่ม "+ เพิ่มบทเรียน" เพื่อสร้างบทเรียนแรก หรือเพิ่มข้อสอบกลางภาค/ปลายภาคระดับรายวิชาได้ทันที',
        })
      );
      card.append(emptyChapters);
    } else {
      const tableWrap = createEl('div', { className: 'table-scroll-x' });
      const table = createEl('table', { className: 'app-table' });
      const thead = createEl('thead');
      const headRow = createEl('tr');
      for (const col of ['ลำดับ', 'ชื่อบทเรียน', 'สถานะ', 'จัดการ']) {
        headRow.append(createEl('th', { text: col, attrs: { scope: 'col' } }));
      }
      thead.append(headRow);

      const tbody = createEl('tbody');
      for (const ch of visibleChapters) {
        const isActive = ch.active !== false;
        const tr = createEl('tr', { className: isActive ? '' : 'app-row-inactive' });
        tr.append(
          createEl('td', { className: 'app-num', text: String(ch.sortOrder ?? 0) }),
          createEl('td', { className: 'app-cell-name', text: ch.title })
        );

        const statusTd = createEl('td');
        statusTd.append(
          createEl('span', {
            className: `status-badge ${isActive ? 'status-badge--success' : 'status-badge--warning'}`,
            text: isActive ? 'เปิดใช้งาน' : 'ปิดใช้งาน',
          })
        );
        tr.append(statusTd);

        const actTd = createEl('td');
        const actGroup = createEl('div', { className: 'app-table-actions' });
        const editBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'แก้ไข',
          attrs: {
            type: 'button',
            'data-action': 'edit-chapter',
            'data-chapter-id': ch.id,
            ...(state.saving ? { disabled: 'disabled' } : {}),
          },
        });
        editBtn.addEventListener('click', () => {
          state.chapterForm = {
            mode: 'edit',
            chapterId: ch.id,
            title: ch.title,
            sortOrder: String(ch.sortOrder ?? 0),
            active: isActive,
            errors: {},
          };
          state.assessmentForm = null;
          renderCurrent({ focusSelector: '#chapter-title-input' });
        });

        const toggleBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: isActive ? 'ปิดใช้งาน' : 'เปิดกลับ',
          attrs: {
            type: 'button',
            'data-action': isActive ? 'archive-chapter' : 'reactivate-chapter',
            'data-chapter-id': ch.id,
            ...(state.saving ? { disabled: 'disabled' } : {}),
          },
        });
        toggleBtn.addEventListener('click', () => {
          state.pendingArchive = {
            kind: 'chapter',
            id: ch.id,
            title: ch.title,
            nextActive: !isActive,
          };
          renderCurrent({ focusSelector: '[data-dialog="archive-confirm"]' });
        });

        actGroup.append(editBtn, toggleBtn);
        actTd.append(actGroup);
        tr.append(actTd);
        tbody.append(tr);
      }
      table.append(thead, tbody);
      tableWrap.append(table);
      card.append(tableWrap);
    }

    // Grouped assessments list
    const groups = groupAssessmentsForDisplay({
      chapters: state.chapters,
      assessments: state.assessments,
      showArchived: state.showArchived,
    });
    const totalVisibleAssessments = groups.reduce((sum, g) => sum + g.assessments.length, 0);

    card.append(
      createEl('h3', {
        className: 'app-subsection-title mt-4',
        text: `รายการประเมินทั้งหมด (${totalVisibleAssessments})`,
      })
    );

    if (totalVisibleAssessments === 0) {
      const emptyAssessments = createEl('div', { className: 'app-empty-state' });
      emptyAssessments.append(
        createIcon('database', { className: 'teacher-empty-icon' }),
        createEl('p', {
          className: 'fw-semibold mb-1',
          text: 'ยังไม่มีรายการประเมินที่แสดงอยู่',
        }),
        createEl('p', {
          className: 'app-muted mb-0',
          text: 'กดปุ่ม "+ เพิ่มรายการประเมิน" เพื่อกำหนดงานเก็บ สอบย่อย สอบกลางภาค หรือสอบปลายภาค',
        })
      );
      card.append(emptyAssessments);
    } else {
      for (const group of groups) {
        if (group.assessments.length === 0) {
          continue;
        }
        const groupBox = createEl('div', { className: 'app-structure-group mt-3' });
        const groupHead = createEl('div', { className: 'app-structure-group-head' });
        groupHead.append(
          createEl('strong', { text: group.title }),
          createEl('span', {
            className: 'status-badge status-badge--info app-num',
            text: `รวมถ่วงน้ำหนัก ${formatScoreDisplay(group.activeWeightedTotal)} คะแนน`,
          })
        );
        groupBox.append(groupHead);

        const tableWrap = createEl('div', { className: 'table-scroll-x' });
        const table = createEl('table', { className: 'app-table' });
        const thead = createEl('thead');
        const headRow = createEl('tr');
        for (const col of ['ลำดับ', 'รายการประเมิน', 'หมวด', 'ดิบเต็ม', 'ถ่วงน้ำหนัก', 'สถานะ', 'จัดการ']) {
          headRow.append(createEl('th', { text: col, attrs: { scope: 'col' } }));
        }
        thead.append(headRow);

        const tbody = createEl('tbody');
        for (const item of group.assessments) {
          const isActive = item.active !== false;
          const catMeta = CATEGORY_META[item.category] || {
            label: item.category,
            badgeClass: 'status-badge--info',
          };
          const tr = createEl('tr', {
            className: isActive ? '' : 'app-row-inactive',
            attrs: { 'data-assessment-row': item.id },
          });

          tr.append(createEl('td', { className: 'app-num', text: String(item.sortOrder ?? 0) }));

          const nameTd = createEl('td', { className: 'app-cell-name' });
          nameTd.append(
            createEl('div', { className: 'fw-semibold', text: item.title }),
            createEl('div', {
              className: 'app-stat-detail app-num',
              text: `ID: ${item.id} · v${item.version}`,
            })
          );
          tr.append(nameTd);

          const catTd = createEl('td');
          catTd.append(
            createEl('span', {
              className: `status-badge ${catMeta.badgeClass}`,
              text: catMeta.label,
            })
          );
          tr.append(catTd);

          tr.append(
            createEl('td', { className: 'app-num', text: formatScoreDisplay(item.rawMax) }),
            createEl('td', { className: 'app-num', text: formatScoreDisplay(item.weightedMax) })
          );

          const stTd = createEl('td');
          stTd.append(
            createEl('span', {
              className: `status-badge ${isActive ? 'status-badge--success' : 'status-badge--warning'}`,
              text: isActive ? 'เปิดใช้งาน' : 'ปิดใช้งาน',
            })
          );
          tr.append(stTd);

          const actTd = createEl('td');
          const actGroup = createEl('div', { className: 'app-table-actions' });
          const editBtn = createEl('button', {
            className: 'app-btn app-btn--secondary app-btn--sm',
            text: 'แก้ไข',
            attrs: {
              type: 'button',
              'data-action': 'edit-assessment',
              'data-assessment-id': item.id,
              ...(state.saving ? { disabled: 'disabled' } : {}),
            },
          });
          editBtn.addEventListener('click', () => {
            state.assessmentForm = {
              mode: 'edit',
              assessmentId: item.id,
              expectedVersion: item.version,
              category: item.category,
              chapterId: item.chapterId ?? '',
              title: item.title,
              rawMax: String(item.rawMax),
              weightedMax: String(item.weightedMax),
              sortOrder: String(item.sortOrder ?? 0),
              active: isActive,
              errors: {},
            };
            state.chapterForm = null;
            state.pendingMigration = null;
            renderCurrent({ focusSelector: '#assessment-title-input' });
          });

          const toggleBtn = createEl('button', {
            className: 'app-btn app-btn--secondary app-btn--sm',
            text: isActive ? 'ปิดใช้งาน' : 'เปิดกลับ',
            attrs: {
              type: 'button',
              'data-action': isActive ? 'archive-assessment' : 'reactivate-assessment',
              'data-assessment-id': item.id,
              ...(state.saving ? { disabled: 'disabled' } : {}),
            },
          });
          toggleBtn.addEventListener('click', () => {
            state.pendingArchive = {
              kind: 'assessment',
              id: item.id,
              title: item.title,
              version: item.version,
              nextActive: !isActive,
            };
            renderCurrent({ focusSelector: '[data-dialog="archive-confirm"]' });
          });

          actGroup.append(editBtn, toggleBtn);
          actTd.append(actGroup);
          tr.append(actTd);
          tbody.append(tr);
        }
        table.append(thead, tbody);
        tableWrap.append(table);
        groupBox.append(tableWrap);
        card.append(groupBox);
      }
    }

    return card;
  }

  function buildGradingPolicySection() {
    const card = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'grading-policy-heading', 'data-section': 'grading-policy' },
    });

    const editorState = getPolicyEditorState({
      draftPolicy: state.policyDraft,
      savedPolicy: state.gradingPolicy,
      planSummary: state.planSummary,
    });

    const header = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    titleWrap.append(
      createEl('h2', {
        className: 'app-section-title',
        text: 'เกณฑ์การให้เกรดและนโยบายการคำนวณ',
        attrs: { id: 'grading-policy-heading' },
      }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: 'กำหนดช่วงคะแนนเกรด การปัดเศษ นโยบายงานค้าง/ขาดสอบ และรายการยกเว้น ระบบจะไม่แสดงเกรดสุดท้ายจนกว่าครูจะยืนยันเกณฑ์',
      })
    );

    const badgeWrap = createEl('div', { className: 'd-flex flex-wrap gap-2' });
    badgeWrap.append(
      createEl('span', {
        className: `status-badge status-badge--${editorState.statusBadge.variant}`,
        text: editorState.statusBadge.label,
        attrs: { 'data-policy-status': state.gradingPolicy?.confirmed ? 'confirmed' : 'unconfirmed' },
      })
    );
    header.append(titleWrap, badgeWrap);
    card.append(header);

    if (state.policyDraft.usedTemplateDraft) {
      const tplBanner = createEl('div', {
        className: 'app-alert app-alert--info',
        attrs: { role: 'status', 'data-template-notice': 'true' },
      });
      tplBanner.append(
        createEl('div', {
          className: 'app-alert-title',
          text: 'โครงร่างชั่วคราว — ยังไม่ได้บันทึกและยังไม่ได้ยืนยัน',
        }),
        createEl('p', {
          className: 'mb-0 mt-1',
          text: 'ระบบเติมโครงร่าง 8 ระดับ (4–0) เพื่อช่วยลดการพิมพ์เท่านั้น กรุณาตรวจสอบและปรับแก้ช่วงคะแนนให้ตรงกับเกณฑ์จริงของรายวิชาก่อนบันทึกและยืนยัน (D009/D014)',
        })
      );
      card.append(tplBanner);
    }

    // Simulator live output & confirm-readiness live sync (updates without tearing down focused inputs)
    const simResultEl = createEl('p', {
      className: 'mb-0 mt-2 fw-semibold app-num',
      attrs: { 'data-simulator-output': 'true', 'aria-live': 'polite' },
    });
    const blockerHostEl = createEl('div');
    let confirmBtnRef = null;

    const syncPolicyLiveControls = () => {
      const sim = simulateGradePreview({
        scoreInput: state.simulatorScore,
        draftPolicy: state.policyDraft,
        semesterMax: state.course?.semesterMax ?? 100,
      });
      simResultEl.textContent = sim.message;
      simResultEl.className = sim.valid
        ? 'mb-0 mt-2 fw-semibold app-num text-success'
        : 'mb-0 mt-2 app-muted';

      const liveState = getPolicyEditorState({
        draftPolicy: state.policyDraft,
        savedPolicy: state.gradingPolicy,
        planSummary: state.planSummary,
      });

      if (liveState.confirmationBlockers.length > 0) {
        const blockerBox = createEl('div', {
          className: 'app-alert app-alert--warning',
          attrs: { role: 'status', 'data-policy-blockers': 'true' },
        });
        blockerBox.append(
          createEl('div', {
            className: 'app-alert-title',
            text: 'เงื่อนไขที่ต้องครบก่อนยืนยันเกณฑ์การให้เกรด',
          })
        );
        const list = createEl('ul', { className: 'mb-0 mt-1 ps-3' });
        for (const reason of liveState.confirmationBlockers) {
          list.append(createEl('li', { text: reason }));
        }
        blockerBox.append(list);
        blockerHostEl.replaceChildren(blockerBox);
      } else {
        blockerHostEl.replaceChildren();
      }

      if (confirmBtnRef) {
        const disabled = !liveState.canConfirm || state.saving;
        confirmBtnRef.disabled = disabled;
        if (disabled) {
          confirmBtnRef.setAttribute('aria-disabled', 'true');
        } else {
          confirmBtnRef.removeAttribute('aria-disabled');
        }
      }
    };

    const updateSimulatorDisplay = syncPolicyLiveControls;

    // Policy dropdowns
    const policyGrid = createEl('div', { className: 'app-form-grid mt-4' });

    const roundingField = createEl('div', { className: 'app-field' });
    roundingField.append(
      createEl('label', {
        className: 'app-label',
        text: 'นโยบายการปัดเศษ (rounding)',
        attrs: { for: 'policy-rounding-select' },
      })
    );
    const roundingSelect = createEl('select', {
      className: 'form-select app-input',
      attrs: {
        id: 'policy-rounding-select',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    for (const optDef of ROUNDING_OPTIONS) {
      const opt = createEl('option', { text: optDef.label, attrs: { value: optDef.value } });
      if (state.policyDraft.rounding === optDef.value) {
        opt.selected = true;
      }
      roundingSelect.append(opt);
    }
    roundingSelect.addEventListener('change', (e) => {
      state.policyDraft.rounding = e.target.value;
      updateSimulatorDisplay();
    });
    roundingField.append(roundingSelect);

    const missingField = createEl('div', { className: 'app-field' });
    missingField.append(
      createEl('label', {
        className: 'app-label',
        text: 'นโยบายงานค้าง / ขาดสอบ (missingPolicy)',
        attrs: { for: 'policy-missing-select' },
      })
    );
    const missingSelect = createEl('select', {
      className: 'form-select app-input',
      attrs: {
        id: 'policy-missing-select',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    for (const optDef of MISSING_POLICY_OPTIONS) {
      const opt = createEl('option', { text: optDef.label, attrs: { value: optDef.value } });
      if (state.policyDraft.missingPolicy === optDef.value) {
        opt.selected = true;
      }
      missingSelect.append(opt);
    }
    missingSelect.addEventListener('change', (e) => {
      state.policyDraft.missingPolicy = e.target.value;
    });
    missingField.append(missingSelect);

    const exemptField = createEl('div', { className: 'app-field' });
    exemptField.append(
      createEl('label', {
        className: 'app-label',
        text: 'นโยบายรายการที่ได้รับยกเว้น (exemptPolicy)',
        attrs: { for: 'policy-exempt-select' },
      })
    );
    const exemptSelect = createEl('select', {
      className: 'form-select app-input',
      attrs: {
        id: 'policy-exempt-select',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    for (const optDef of EXEMPT_POLICY_OPTIONS) {
      const opt = createEl('option', { text: optDef.label, attrs: { value: optDef.value } });
      if (state.policyDraft.exemptPolicy === optDef.value) {
        opt.selected = true;
      }
      exemptSelect.append(opt);
    }
    exemptSelect.addEventListener('change', (e) => {
      state.policyDraft.exemptPolicy = e.target.value;
    });
    exemptField.append(exemptSelect);

    policyGrid.append(roundingField, missingField, exemptField);
    card.append(policyGrid);

    // Grade bands editor header + D014 manual 8-band button
    const bandsHeader = createEl('div', { className: 'app-section-header mt-4' });
    bandsHeader.append(
      createEl('h3', {
        className: 'app-subsection-title mb-0',
        text: `ช่วงคะแนนเกรด (${state.policyDraft.bands.length} ระดับ)`,
      })
    );

    const bandBtnGroup = createEl('div', { className: 'app-header-actions' });
    const fillDraftBtn = createEl('button', {
      className: 'app-btn app-btn--secondary app-btn--sm',
      text: 'เติมโครงร่าง 8 ระดับ (4–0) เพื่อแก้ไขต่อ',
      attrs: {
        type: 'button',
        'data-action': 'fill-eight-band-draft',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    fillDraftBtn.addEventListener('click', () => {
      const tpl = buildEightBandDraftTemplate(state.course?.semesterMax ?? 100);
      state.policyDraft.bands = tpl.map((b) => ({
        grade: b.grade,
        minScore: String(b.minScore),
      }));
      state.policyDraft.usedTemplateDraft = true;
      state.policyErrors = {};
      renderCurrent();
    });

    const addBandBtn = createEl('button', {
      className: 'app-btn app-btn--secondary app-btn--sm',
      text: '+ เพิ่มระดับเกรด',
      attrs: {
        type: 'button',
        'data-action': 'add-grade-band',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    addBandBtn.addEventListener('click', () => {
      state.policyDraft.bands.push({ grade: '', minScore: '' });
      renderCurrent();
    });

    bandBtnGroup.append(fillDraftBtn, addBandBtn);
    bandsHeader.append(bandBtnGroup);
    card.append(bandsHeader);

    if (state.policyErrors?.bands) {
      card.append(
        createEl('p', {
          className: 'app-field-error mt-2',
          text: state.policyErrors.bands,
          attrs: { role: 'alert' },
        })
      );
    }

    if (state.policyDraft.bands.length === 0) {
      const emptyBands = createEl('div', { className: 'app-empty-state' });
      emptyBands.append(
        createIcon('database', { className: 'teacher-empty-icon' }),
        createEl('p', {
          className: 'fw-semibold mb-1',
          text: 'ยังไม่ได้กำหนดช่วงคะแนนเกรด',
        }),
        createEl('p', {
          className: 'app-muted mb-0',
          text: 'กดปุ่ม "+ เพิ่มระดับเกรด" เพื่อกรอกเองทีละแถว หรือกด "เติมโครงร่าง 8 ระดับ (4–0) เพื่อแก้ไขต่อ" แล้วปรับให้ตรงเกณฑ์จริงของรายวิชา',
        })
      );
      card.append(emptyBands);
    } else {
      const tableWrap = createEl('div', { className: 'table-scroll-x mt-3' });
      const table = createEl('table', { className: 'app-table' });
      const thead = createEl('thead');
      const headRow = createEl('tr');
      for (const col of ['ระดับเกรด (เช่น 4, 3.5, 0)', 'คะแนนขั้นต่ำ (>=)', 'ลบแถว']) {
        headRow.append(createEl('th', { text: col, attrs: { scope: 'col' } }));
      }
      thead.append(headRow);

      const tbody = createEl('tbody');
      state.policyDraft.bands.forEach((band, index) => {
        const tr = createEl('tr');

        const gradeTd = createEl('td');
        const gradeInput = createEl('input', {
          className: 'form-control app-input',
          attrs: {
            type: 'text',
            maxlength: '16',
            'aria-label': `ชื่อระดับเกรดแถวที่ ${index + 1}`,
            value: String(band.grade ?? ''),
            'data-band-grade': String(index),
            ...(state.saving ? { disabled: 'disabled' } : {}),
          },
        });
        gradeInput.addEventListener('input', (e) => {
          state.policyDraft.bands[index].grade = e.target.value;
          updateSimulatorDisplay();
        });
        gradeTd.append(gradeInput);

        const minTd = createEl('td');
        const minInput = createEl('input', {
          className: 'form-control app-input app-num',
          attrs: {
            type: 'number',
            step: 'any',
            min: '0',
            'aria-label': `คะแนนขั้นต่ำแถวที่ ${index + 1}`,
            value: String(band.minScore ?? ''),
            'data-band-min': String(index),
            ...(state.saving ? { disabled: 'disabled' } : {}),
          },
        });
        minInput.addEventListener('input', (e) => {
          state.policyDraft.bands[index].minScore = e.target.value;
          updateSimulatorDisplay();
        });
        minTd.append(minInput);

        const removeTd = createEl('td');
        const removeBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'ลบ',
          attrs: {
            type: 'button',
            'data-action': 'remove-grade-band',
            'data-band-index': String(index),
            ...(state.saving ? { disabled: 'disabled' } : {}),
          },
        });
        removeBtn.addEventListener('click', () => {
          state.policyDraft.bands.splice(index, 1);
          renderCurrent();
        });
        removeTd.append(removeBtn);

        tr.append(gradeTd, minTd, removeTd);
        tbody.append(tr);
      });
      table.append(thead, tbody);
      tableWrap.append(table);
      card.append(tableWrap);
    }

    // What-if grade simulator box
    const simBox = createEl('div', {
      className: 'app-form-panel',
      attrs: { 'data-simulator': 'grade-preview' },
    });
    simBox.append(
      createEl('h3', {
        className: 'app-subsection-title',
        text: 'ตัวจำลองตรวจสอบเกณฑ์และขอบเขตการปัดเศษ',
      }),
      createEl('p', {
        className: 'app-field-help mb-2',
        text: 'ใช้ทดสอบค่าขอบเขต เช่น 79.5 หรือ 79.995 กับเกณฑ์ที่กำลังตั้งค่าอยู่ (เป็นผลจำลองเท่านั้น ไม่ใช่เกรดนักเรียนจริง)',
      })
    );
    const simField = createEl('div', { className: 'app-field' });
    simField.append(
      createEl('label', {
        className: 'app-label',
        text: `คะแนนรวมสมมติ (0 – ${formatScoreDisplay(state.course?.semesterMax ?? 100)})`,
        attrs: { for: 'grade-simulator-input' },
      })
    );
    const simInput = createEl('input', {
      className: 'form-control app-input app-num',
      attrs: {
        id: 'grade-simulator-input',
        type: 'number',
        step: 'any',
        min: '0',
        value: state.simulatorScore,
      },
    });
    simInput.addEventListener('input', (e) => {
      state.simulatorScore = e.target.value;
      updateSimulatorDisplay();
    });
    simField.append(simInput);
    updateSimulatorDisplay();
    simBox.append(simField, simResultEl);
    card.append(simBox, blockerHostEl);

    const actions = createEl('div', { className: 'app-actions' });
    const saveDraftBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: state.saving ? 'กำลังบันทึก...' : 'บันทึกร่างเกณฑ์ (ยังไม่ยืนยัน)',
      attrs: {
        type: 'button',
        'data-action': 'save-policy-draft',
        ...(state.saving ? { disabled: 'disabled' } : {}),
      },
    });
    saveDraftBtn.addEventListener('click', () => handleSavePolicy({ confirmed: false }));

    const confirmBtn = createEl('button', {
      className: 'app-btn app-btn--luxury',
      attrs: {
        type: 'button',
        'data-action': 'confirm-policy',
        ...(!editorState.canConfirm || state.saving
          ? { disabled: 'disabled', 'aria-disabled': 'true' }
          : {}),
      },
    });
    confirmBtn.append(
      createIcon('circle-check'),
      createEl('span', { text: state.saving ? 'กำลังบันทึก...' : 'ยืนยันเกณฑ์การให้เกรด' })
    );
    confirmBtnRef = confirmBtn;
    confirmBtn.addEventListener('click', () => handleSavePolicy({ confirmed: true }));
    syncPolicyLiveControls();

    actions.append(saveDraftBtn, confirmBtn);
    card.append(actions);
    return card;
  }

  function renderCurrent({ focusSelector = null } = {}) {
    if (!hostEl) {
      return;
    }

    const stack = createEl('div', { className: 'app-page-stack' });
    stack.append(buildSummarySection());

    const bannerEl = buildBanner();
    if (bannerEl) {
      stack.append(bannerEl);
    }

    if (state.loading && !state.loaded) {
      stack.append(
        buildSectionSkeleton('กำลังโหลดบทเรียน รายการประเมิน และเกณฑ์เกรด', progress.overlay(LOAD_SCOPE, { label: LOAD_LABEL }))
      );
    } else if (state.loadError && !state.loaded) {
      const errCard = createEl('section', {
        className: 'app-card',
        attrs: { role: 'alert' },
      });
      errCard.append(
        createEl('h2', {
          className: 'app-section-title',
          text: 'ไม่สามารถโหลดข้อมูลโครงสร้างรายวิชาได้',
        }),
        createEl('p', { className: 'app-muted mb-0', text: state.loadError.message })
      );
      const actions = createEl('div', { className: 'app-actions' });
      const retryBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        text: 'ลองโหลดใหม่',
        attrs: { type: 'button', 'data-action': 'retry-load-assessments' },
      });
      retryBtn.addEventListener('click', () => loadData({ force: true }));
      actions.append(retryBtn);
      errCard.append(actions);
      stack.append(errCard);
    } else if (state.loaded) {
      stack.append(buildStructureSection(), buildGradingPolicySection());
    }

    hostEl.replaceChildren(stack);

    if (focusSelector) {
      const target = hostEl.querySelector(focusSelector);
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    }
  }

  function mount(authState) {
    activeAuthState = authState;
    progress.attach();
    hostEl = createEl('div', { className: 'app-assessments-page' });
    renderCurrent();
    loadData();
    return hostEl;
  }

  function unmount() {
    progress.detach();
    hostEl = null;
  }

  return {
    mount,
    unmount,
    resetState,
  };
}
