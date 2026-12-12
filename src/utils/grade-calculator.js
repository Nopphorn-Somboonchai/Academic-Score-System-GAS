import {
  ROUNDING_MODES,
  normalizeDecimalNoise,
  roundScore,
} from './score-calculator.js';

export { ROUNDING_MODES };

export const MISSING_POLICIES = Object.freeze({
  PENDING_REVIEW: 'pending_review',
  BLOCK_FINAL_GRADE: 'block_final_grade',
  ZERO_AT_FINAL: 'zero_at_final',
});

export const EXEMPT_POLICIES = Object.freeze({
  EXCLUDE_MAX: 'exclude_max',
  SCALE_TO_SEMESTER_MAX: 'scale_to_semester_max',
});

const VALID_ROUNDING_SET = new Set(Object.values(ROUNDING_MODES));
const VALID_MISSING_SET = new Set(Object.values(MISSING_POLICIES));
const VALID_EXEMPT_SET = new Set(Object.values(EXEMPT_POLICIES));
const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const MAX_GRADE_LABEL_LENGTH = 16;
const MAX_GRADE_BANDS = 30;
const PLAN_TOLERANCE = 1e-9;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function validateGradingPolicy(policy = {}, context = {}) {
  const errors = {};
  const confirmationBlockers = [];

  if (!policy || typeof policy !== 'object') {
    return {
      valid: false,
      value: null,
      errors: { form: 'ข้อมูลเกณฑ์การให้เกรดไม่ถูกต้อง' },
      canConfirm: false,
      confirmationBlockers: ['ข้อมูลเกณฑ์การให้เกรดไม่ถูกต้อง'],
    };
  }

  const rounding = policy.rounding;
  if (typeof rounding !== 'string' || !VALID_ROUNDING_SET.has(rounding)) {
    errors.rounding = 'โหมดการปัดเศษไม่อยู่ในตัวเลือกที่รองรับ';
  }

  const missingPolicy = policy.missingPolicy;
  if (typeof missingPolicy !== 'string' || !VALID_MISSING_SET.has(missingPolicy)) {
    errors.missingPolicy = 'นโยบายงานค้าง/ขาดสอบไม่อยู่ในตัวเลือกที่รองรับ';
  }

  const exemptPolicy = policy.exemptPolicy;
  if (typeof exemptPolicy !== 'string' || !VALID_EXEMPT_SET.has(exemptPolicy)) {
    errors.exemptPolicy = 'นโยบายรายการยกเว้นไม่อยู่ในตัวเลือกที่รองรับ';
  }

  const confirmed = policy.confirmed === undefined ? false : policy.confirmed;
  if (typeof confirmed !== 'boolean') {
    errors.confirmed = 'สถานะยืนยันเกณฑ์ต้องเป็นค่าจริงหรือเท็จ';
  }

  const hasSemesterMax = isFiniteNumber(context?.semesterMax) && context.semesterMax > 0;
  const normalizedBands = [];

  if (!Array.isArray(policy.bands)) {
    errors.bands = 'รายการช่วงคะแนนเกรดต้องเป็นอาเรย์';
  } else if (policy.bands.length > MAX_GRADE_BANDS) {
    errors.bands = `กำหนดช่วงคะแนนเกรดได้ไม่เกิน ${MAX_GRADE_BANDS} ระดับ`;
  } else {
    const seenGrades = new Set();
    const seenMinScores = new Set();

    for (let i = 0; i < policy.bands.length; i += 1) {
      const band = policy.bands[i];
      if (!band || typeof band !== 'object') {
        errors.bands = `ช่วงคะแนนแถวที่ ${i + 1} ไม่ถูกต้อง`;
        break;
      }

      const rawGrade = typeof band.grade === 'string' ? band.grade.trim() : '';
      if (
        rawGrade.length === 0 ||
        rawGrade.length > MAX_GRADE_LABEL_LENGTH ||
        CONTROL_CHAR_PATTERN.test(rawGrade)
      ) {
        errors.bands = `ชื่อเกรดแถวที่ ${i + 1} ต้องเป็นข้อความยาว 1–${MAX_GRADE_LABEL_LENGTH} ตัวอักษร`;
        break;
      }

      const gradeKey = rawGrade.toLowerCase();
      if (seenGrades.has(gradeKey)) {
        errors.bands = `ชื่อเกรด "${rawGrade}" ซ้ำกัน กรุณาตรวจสอบ`;
        break;
      }
      seenGrades.add(gradeKey);

      if (!isFiniteNumber(band.minScore) || band.minScore < 0) {
        errors.bands = `คะแนนขั้นต่ำของเกรด "${rawGrade}" ต้องเป็นตัวเลขที่ไม่ติดลบ`;
        break;
      }
      if (hasSemesterMax && band.minScore > context.semesterMax + PLAN_TOLERANCE) {
        errors.bands = `คะแนนขั้นต่ำของเกรด "${rawGrade}" ต้องไม่เกินคะแนนเต็มตลอดภาคเรียน (${context.semesterMax})`;
        break;
      }

      const cleanMin = normalizeDecimalNoise(band.minScore);
      if (seenMinScores.has(cleanMin)) {
        errors.bands = `คะแนนขั้นต่ำ ${cleanMin} ซ้ำกัน กรุณากำหนดช่วงคะแนนให้ไม่ซ้ำ`;
        break;
      }
      seenMinScores.add(cleanMin);

      normalizedBands.push({ grade: rawGrade, minScore: cleanMin });
    }
  }

  normalizedBands.sort((a, b) => b.minScore - a.minScore);

  if (!errors.bands) {
    if (normalizedBands.length === 0) {
      confirmationBlockers.push('กรุณากำหนดช่วงคะแนนเกรดอย่างน้อย 1 ระดับก่อนยืนยันเกณฑ์');
    } else if (!normalizedBands.some((band) => band.minScore === 0)) {
      confirmationBlockers.push('ต้องมีระดับเกรดฐานที่เริ่มต้นจากคะแนน 0 ก่อนยืนยันเกณฑ์');
    }
  }

  if (
    context?.activeAssessmentCount !== undefined &&
    (!Number.isInteger(context.activeAssessmentCount) || context.activeAssessmentCount <= 0)
  ) {
    confirmationBlockers.push('ต้องมีรายการประเมินที่เปิดใช้งานอย่างน้อย 1 รายการก่อนยืนยันเกณฑ์');
  }

  if (hasSemesterMax && isFiniteNumber(context?.plannedTotal)) {
    const diff = Math.abs(context.plannedTotal - context.semesterMax);
    if (diff > PLAN_TOLERANCE) {
      confirmationBlockers.push(
        `ผลรวมคะแนนเต็มตามแผน (${normalizeDecimalNoise(context.plannedTotal)}) ต้องตรงกับคะแนนเต็มตลอดภาคเรียน (${normalizeDecimalNoise(context.semesterMax)}) ก่อนยืนยันเกณฑ์`
      );
    }
  }

  if (confirmed === true && confirmationBlockers.length > 0 && !errors.confirmed) {
    errors.confirmed = confirmationBlockers[0];
  }

  const valid = Object.keys(errors).length === 0;
  return {
    valid,
    value: valid
      ? {
          bands: normalizedBands,
          rounding,
          missingPolicy,
          exemptPolicy,
          confirmed,
        }
      : null,
    errors,
    canConfirm: valid && confirmationBlockers.length === 0,
    confirmationBlockers,
  };
}

export function evaluateFinalGrade({ scoreSummary, policy, semesterMax } = {}) {
  const policyVersion =
    Number.isInteger(policy?.policyVersion) && policy.policyVersion >= 1
      ? policy.policyVersion
      : null;

  if (!policy || policy.confirmed !== true) {
    return {
      status: 'unconfirmed_policy',
      grade: null,
      effectiveScore: null,
      rawUnroundedScore: null,
      effectiveMax: null,
      policyVersion,
      reason: 'เกณฑ์การให้เกรดยังไม่ได้รับการยืนยันจากครู',
    };
  }

  const effectiveSemesterMax =
    isFiniteNumber(semesterMax) && semesterMax > 0
      ? semesterMax
      : scoreSummary?.totals?.semesterMax;

  const validatedPolicy = validateGradingPolicy(policy, {
    semesterMax: effectiveSemesterMax,
  });
  if (!validatedPolicy.valid || !validatedPolicy.value || validatedPolicy.value.bands.length === 0) {
    return {
      status: 'invalid_policy',
      grade: null,
      effectiveScore: null,
      rawUnroundedScore: null,
      effectiveMax: null,
      policyVersion,
      reason: 'เกณฑ์การให้เกรดไม่สมบูรณ์ กรุณาตรวจสอบก่อนประมวลผล',
    };
  }

  const totals = scoreSummary?.totals;
  if (!totals || typeof totals !== 'object') {
    return {
      status: 'no_gradable_items',
      grade: null,
      effectiveScore: null,
      rawUnroundedScore: null,
      effectiveMax: null,
      policyVersion,
      reason: 'ไม่พบข้อมูลสรุปคะแนนสำหรับการประมวลผลเกรด',
    };
  }

  // GAS port: the server grades only when the planned total still equals the semester maximum
  // (structure edits can happen after the policy was confirmed). Mirror it so the preview never
  // offers a grade the server would refuse (gas/domain.js calculateGrade).
  if (
    isFiniteNumber(effectiveSemesterMax) &&
    isFiniteNumber(totals.plannedMax) &&
    Math.abs(totals.plannedMax - effectiveSemesterMax) > PLAN_TOLERANCE
  ) {
    return {
      status: 'plan_mismatch',
      grade: null,
      effectiveScore: null,
      rawUnroundedScore: null,
      effectiveMax: null,
      policyVersion,
      reason: 'ผลรวมคะแนนเต็มของรายการประเมินไม่เท่ากับคะแนนเต็มตลอดภาคเรียน กรุณาตรวจสอบโครงสร้างคะแนน',
    };
  }

  const counts = totals.statusCounts || {};
  const pendingCount = (counts.pending || 0) + (counts.resubmitted || 0);
  if (pendingCount > 0) {
    return {
      status: 'incomplete',
      grade: null,
      effectiveScore: null,
      rawUnroundedScore: null,
      effectiveMax: null,
      policyVersion,
      reason: 'ยังมีรายการรอประเมินหรือส่งแก้ที่ยังไม่ได้ให้คะแนน',
    };
  }

  const missingCount = (counts.missing || 0) + (counts.absent || 0);
  const activePolicy = validatedPolicy.value;

  if (missingCount > 0) {
    if (activePolicy.missingPolicy === MISSING_POLICIES.PENDING_REVIEW) {
      return {
        status: 'pending_review',
        grade: null,
        effectiveScore: null,
        rawUnroundedScore: null,
        effectiveMax: null,
        policyVersion,
        reason: 'มีรายการค้างส่งหรือขาดสอบที่รอครูตรวจสอบตามนโยบาย',
      };
    }
    if (activePolicy.missingPolicy === MISSING_POLICIES.BLOCK_FINAL_GRADE) {
      return {
        status: 'blocked_missing',
        grade: null,
        effectiveScore: null,
        rawUnroundedScore: null,
        effectiveMax: null,
        policyVersion,
        reason: 'ไม่สามารถสรุปเกรดสุดท้ายได้เนื่องจากมีรายการค้างส่งหรือขาดสอบ',
      };
    }
  }

  const assessedMax = isFiniteNumber(totals.assessedMax) ? totals.assessedMax : 0;
  const missingWeightedMax =
    missingCount > 0 &&
    activePolicy.missingPolicy === MISSING_POLICIES.ZERO_AT_FINAL &&
    isFiniteNumber(totals.missingWeightedMax)
      ? totals.missingWeightedMax
      : 0;
  const nonExemptMax = normalizeDecimalNoise(assessedMax + missingWeightedMax);

  if (nonExemptMax <= 0) {
    return {
      status: 'no_gradable_items',
      grade: null,
      effectiveScore: null,
      rawUnroundedScore: null,
      effectiveMax: null,
      policyVersion,
      reason: 'ไม่มีรายการประเมินที่นำมาคำนวณเกรดได้',
    };
  }

  const rawEarned = isFiniteNumber(totals.earnedUnrounded)
    ? totals.earnedUnrounded
    : isFiniteNumber(totals.earned)
      ? totals.earned
      : 0;

  const hasExempt =
    (counts.exempt || 0) > 0 &&
    isFiniteNumber(totals.exemptWeightedMax) &&
    totals.exemptWeightedMax > 0;

  let rawForGrade = rawEarned;
  let effectiveMax = nonExemptMax;

  if (
    hasExempt &&
    activePolicy.exemptPolicy === EXEMPT_POLICIES.SCALE_TO_SEMESTER_MAX &&
    isFiniteNumber(effectiveSemesterMax) &&
    effectiveSemesterMax > 0
  ) {
    rawForGrade = (rawEarned / nonExemptMax) * effectiveSemesterMax;
    effectiveMax = normalizeDecimalNoise(effectiveSemesterMax);
  }

  const rawUnroundedScore = normalizeDecimalNoise(rawForGrade);
  const effectiveScore = roundScore(rawForGrade, activePolicy.rounding);

  const matchedBand =
    activePolicy.bands.find((band) => effectiveScore >= band.minScore) || null;

  if (!matchedBand) {
    return {
      status: 'out_of_bands',
      grade: null,
      effectiveScore,
      rawUnroundedScore,
      effectiveMax,
      policyVersion,
      reason: 'คะแนนไม่อยู่ในช่วงเกณฑ์เกรดที่กำหนด',
    };
  }

  return {
    status: 'computed',
    grade: matchedBand.grade,
    effectiveScore,
    rawUnroundedScore,
    effectiveMax,
    policyVersion,
    reason: null,
  };
}

function isPositiveInt(value) {
  return Number.isInteger(value) && value >= 1;
}

export function buildGradeConfirmationSnapshot({
  evaluation,
  policyVersion,
  structureVersion,
  sourceDraftVersion,
  scoreFingerprint,
  confirmedAt,
} = {}) {
  if (!evaluation || evaluation.status !== 'computed' || typeof evaluation.grade !== 'string' || evaluation.grade.trim() === '') {
    throw new RangeError('Cannot build grade confirmation snapshot without a computed final grade');
  }
  if (!isFiniteNumber(evaluation.effectiveScore) || !isFiniteNumber(evaluation.effectiveMax)) {
    throw new RangeError('Evaluation must include finite effectiveScore and effectiveMax');
  }
  if (!isPositiveInt(policyVersion)) {
    throw new RangeError('policyVersion must be a positive integer');
  }
  if (!isPositiveInt(structureVersion)) {
    throw new RangeError('structureVersion must be a positive integer');
  }
  if (!isPositiveInt(sourceDraftVersion)) {
    throw new RangeError('sourceDraftVersion must be a positive integer');
  }
  if (typeof scoreFingerprint !== 'string' || scoreFingerprint.trim() === '') {
    throw new RangeError('scoreFingerprint must be a non-empty string');
  }
  if (confirmedAt === null || confirmedAt === undefined || confirmedAt === '') {
    throw new RangeError('confirmedAt is required for grade confirmation snapshot');
  }

  return {
    grade: evaluation.grade.trim(),
    effectiveScore: evaluation.effectiveScore,
    rawUnroundedScore: isFiniteNumber(evaluation.rawUnroundedScore)
      ? evaluation.rawUnroundedScore
      : evaluation.effectiveScore,
    effectiveMax: evaluation.effectiveMax,
    policyVersion,
    structureVersion,
    sourceDraftVersion,
    scoreFingerprint: scoreFingerprint.trim(),
    confirmedAt,
  };
}

export function evaluateGradeConfirmationStatus(confirmation, currentContext = {}) {
  if (confirmation === null || confirmation === undefined) {
    return {
      valid: false,
      status: 'unconfirmed',
      displayGrade: null,
      reasons: [],
    };
  }

  if (
    typeof confirmation !== 'object' ||
    typeof confirmation.grade !== 'string' ||
    confirmation.grade.trim() === '' ||
    !isPositiveInt(confirmation.policyVersion) ||
    !isPositiveInt(confirmation.structureVersion) ||
    !isPositiveInt(confirmation.sourceDraftVersion) ||
    typeof confirmation.scoreFingerprint !== 'string' ||
    confirmation.scoreFingerprint.trim() === '' ||
    confirmation.confirmedAt === null ||
    confirmation.confirmedAt === undefined ||
    confirmation.confirmedAt === ''
  ) {
    return {
      valid: false,
      status: 'stale',
      displayGrade: null,
      reasons: ['invalid_snapshot'],
    };
  }

  const reasons = [];

  if (currentContext?.policyConfirmed !== true) {
    reasons.push('policy_unconfirmed');
  }
  if (confirmation.policyVersion !== currentContext?.policyVersion) {
    reasons.push('policy_changed');
  }
  if (confirmation.structureVersion !== currentContext?.structureVersion) {
    reasons.push('structure_changed');
  }
  if (confirmation.sourceDraftVersion !== currentContext?.sourceDraftVersion) {
    reasons.push('draft_version_changed');
  }
  if (confirmation.scoreFingerprint !== currentContext?.scoreFingerprint) {
    reasons.push('score_changed');
  }

  if (reasons.length > 0) {
    return {
      valid: false,
      status: 'stale',
      displayGrade: null,
      reasons,
    };
  }

  return {
    valid: true,
    status: 'confirmed',
    displayGrade: confirmation.grade.trim(),
    reasons: [],
  };
}
