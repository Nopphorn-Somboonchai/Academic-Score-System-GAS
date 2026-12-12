export const ASSESSMENT_CATEGORIES = Object.freeze(['work', 'quiz', 'midterm', 'final']);

export const ROUNDING_MODES = Object.freeze({
  DISPLAY_2DP: 'display_2dp',
  ROUND_HALF_UP_2DP: 'round_half_up_2dp',
  ROUND_HALF_UP_INT: 'round_half_up_int',
  NONE: 'none',
});

export const COURSE_EXAM_CHAPTER_KEY = '__course_exam__';

export const SCORE_STATUS = Object.freeze({
  GRADED: 'graded',
  PENDING: 'pending',
  MISSING: 'missing',
  ABSENT: 'absent',
  EXEMPT: 'exempt',
  RESUBMITTED: 'resubmitted',
});

export const NULL_SCORE_STATUSES = Object.freeze([
  SCORE_STATUS.PENDING,
  SCORE_STATUS.MISSING,
  SCORE_STATUS.ABSENT,
  SCORE_STATUS.EXEMPT,
  SCORE_STATUS.RESUBMITTED,
]);

const VALID_STATUS_SET = new Set([SCORE_STATUS.GRADED, ...NULL_SCORE_STATUSES]);
const VALID_ROUNDING_SET = new Set(Object.values(ROUNDING_MODES));
const PLAN_TOLERANCE = 1e-9;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

export function normalizeDecimalNoise(value) {
  if (!isFiniteNumber(value)) {
    throw new RangeError('Value must be a finite number');
  }
  if (value === 0) {
    return 0;
  }
  const normalized = Number(value.toPrecision(12));
  return Object.is(normalized, -0) ? 0 : normalized;
}

export function roundHalfUp(value, decimals = 2) {
  if (!isFiniteNumber(value)) {
    throw new RangeError('Value must be a finite number');
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 6) {
    throw new RangeError('Decimals must be an integer between 0 and 6');
  }
  if (value === 0) {
    return 0;
  }
  const sign = value < 0 ? -1 : 1;
  const factor = 10 ** decimals;
  const scaled = normalizeDecimalNoise(Math.abs(value) * factor);
  const rounded = (sign * Math.floor(scaled + 0.5)) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function validateScoreEntry(entry, assessment) {
  if (!assessment || !isFiniteNumber(assessment.rawMax) || assessment.rawMax <= 0) {
    return {
      valid: false,
      value: null,
      error: 'คะแนนดิบเต็มของรายการประเมินไม่ถูกต้อง (ต้องมากกว่า 0)',
    };
  }

  if (entry === null || entry === undefined) {
    return {
      valid: true,
      value: { rawScore: null, status: SCORE_STATUS.PENDING },
      error: null,
    };
  }

  if (typeof entry !== 'object') {
    return {
      valid: false,
      value: null,
      error: 'รูปแบบข้อมูลคะแนนไม่ถูกต้อง',
    };
  }

  const status = entry.status;
  if (typeof status !== 'string' || !VALID_STATUS_SET.has(status)) {
    return {
      valid: false,
      value: null,
      error: 'สถานะคะแนนไม่อยู่ในรายการที่ระบบรองรับ',
    };
  }

  if (status === SCORE_STATUS.GRADED) {
    const rawScore = entry.rawScore;
    if (!isFiniteNumber(rawScore)) {
      return {
        valid: false,
        value: null,
        error: 'สถานะประเมินแล้วต้องระบุคะแนนเป็นตัวเลขที่ถูกต้อง (รวมถึง 0)',
      };
    }
    if (rawScore < 0) {
      return {
        valid: false,
        value: null,
        error: 'คะแนนต้องไม่ติดลบ',
      };
    }
    if (rawScore > assessment.rawMax) {
      return {
        valid: false,
        value: null,
        error: `คะแนนต้องไม่เกินคะแนนดิบเต็ม (${assessment.rawMax})`,
      };
    }
    return {
      valid: true,
      value: {
        rawScore: Object.is(rawScore, -0) ? 0 : rawScore,
        status: SCORE_STATUS.GRADED,
      },
      error: null,
    };
  }

  if (entry.rawScore !== null && entry.rawScore !== undefined) {
    return {
      valid: false,
      value: null,
      error: 'สถานะที่ยังไม่ประเมินต้องมีค่าคะแนนเป็นว่าง (null) ห้ามระบุตัวเลข',
    };
  }

  return {
    valid: true,
    value: {
      rawScore: null,
      status,
    },
    error: null,
  };
}

export function calculateWeightedScore(rawScore, rawMax, weightedMax) {
  if (!isFiniteNumber(rawMax) || rawMax <= 0) {
    throw new RangeError('rawMax must be a finite number greater than 0');
  }
  if (!isFiniteNumber(weightedMax) || weightedMax < 0) {
    throw new RangeError('weightedMax must be a finite number >= 0');
  }
  if (!isFiniteNumber(rawScore) || rawScore < 0 || rawScore > rawMax) {
    throw new RangeError('rawScore must be a finite number within [0, rawMax]');
  }
  if (rawScore === 0 || weightedMax === 0) {
    return 0;
  }
  const weighted = (rawScore / rawMax) * weightedMax;
  return Object.is(weighted, -0) ? 0 : weighted;
}

export function roundScore(value, mode = ROUNDING_MODES.DISPLAY_2DP) {
  if (value === null || value === undefined) {
    return null;
  }
  if (!isFiniteNumber(value)) {
    throw new RangeError('Score value must be a finite number');
  }
  if (typeof mode !== 'string' || !VALID_ROUNDING_SET.has(mode)) {
    throw new RangeError(`Unsupported rounding mode: ${String(mode)}`);
  }

  if (mode === ROUNDING_MODES.ROUND_HALF_UP_2DP) {
    return roundHalfUp(value, 2);
  }
  if (mode === ROUNDING_MODES.ROUND_HALF_UP_INT) {
    return roundHalfUp(value, 0);
  }
  return normalizeDecimalNoise(value);
}

export function formatScoreDisplay(value, { decimals = 2, fixed = false, fallback = '—' } = {}) {
  if (!isFiniteNumber(value)) {
    return fallback;
  }
  const rounded = roundHalfUp(value, decimals);
  if (fixed) {
    return rounded.toFixed(decimals);
  }
  return String(rounded);
}

export function summarizeStructurePlan(assessments = [], semesterMax = 0) {
  if (!isFiniteNumber(semesterMax) || semesterMax <= 0) {
    throw new RangeError('semesterMax must be a finite number greater than 0');
  }

  const byCategory = {
    work: 0,
    quiz: 0,
    midterm: 0,
    final: 0,
  };
  const byChapter = {};

  let plannedTotalRaw = 0;
  let archivedWeightedRaw = 0;
  let activeCount = 0;
  let archivedCount = 0;

  for (const item of assessments || []) {
    if (!item || !isFiniteNumber(item.weightedMax) || item.weightedMax < 0) {
      continue;
    }

    if (item.active === false) {
      archivedCount += 1;
      archivedWeightedRaw += item.weightedMax;
      continue;
    }

    activeCount += 1;
    plannedTotalRaw += item.weightedMax;

    if (Object.prototype.hasOwnProperty.call(byCategory, item.category)) {
      byCategory[item.category] = normalizeDecimalNoise(
        byCategory[item.category] + item.weightedMax
      );
    }

    const chapterKey =
      typeof item.chapterId === 'string' && item.chapterId.trim() !== ''
        ? item.chapterId.trim()
        : COURSE_EXAM_CHAPTER_KEY;
    byChapter[chapterKey] = normalizeDecimalNoise(
      (byChapter[chapterKey] || 0) + item.weightedMax
    );
  }

  const plannedTotal = normalizeDecimalNoise(plannedTotalRaw);
  const archivedWeightedTotal = normalizeDecimalNoise(archivedWeightedRaw);
  const difference = normalizeDecimalNoise(plannedTotal - semesterMax);
  const matchesSemesterMax = activeCount > 0 && Math.abs(difference) <= PLAN_TOLERANCE;

  let status = 'exact';
  if (activeCount === 0) {
    status = 'empty';
  } else if (matchesSemesterMax) {
    status = 'exact';
  } else if (difference < 0) {
    status = 'under';
  } else {
    status = 'over';
  }

  return {
    semesterMax: normalizeDecimalNoise(semesterMax),
    plannedTotal,
    difference: matchesSemesterMax ? 0 : difference,
    status,
    matchesSemesterMax,
    activeCount,
    archivedCount,
    archivedWeightedTotal,
    byCategory,
    byChapter,
  };
}

function createEmptyStatusCounts() {
  return {
    graded: 0,
    pending: 0,
    missing: 0,
    absent: 0,
    exempt: 0,
    resubmitted: 0,
  };
}

function computeDeterministicFingerprint(canonicalEntries) {
  const payload = canonicalEntries.join('|');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i += 1) {
    const code = payload.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b) >>> 0;
    h2 ^= h2 >>> 13;
  }
  const hex1 = h1.toString(16).padStart(8, '0');
  const hex2 = h2.toString(16).padStart(8, '0');
  return `fp1_${hex1}${hex2}_${canonicalEntries.length}`;
}

function finalizeBucket(bucket) {
  const earned = normalizeDecimalNoise(bucket.earnedRaw);
  const assessedMax = normalizeDecimalNoise(bucket.assessedMaxRaw);
  const plannedMax = normalizeDecimalNoise(bucket.plannedMaxRaw);
  const percent =
    bucket.assessedMaxRaw > 0
      ? normalizeDecimalNoise((bucket.earnedRaw / bucket.assessedMaxRaw) * 100)
      : null;

  return {
    earned,
    earnedUnrounded: bucket.earnedRaw,
    assessedMax,
    plannedMax,
    percent,
    ratioDisplay:
      assessedMax > 0
        ? `${formatScoreDisplay(earned)} / ${formatScoreDisplay(assessedMax)}`
        : '—',
    percentDisplay: percent !== null ? `${formatScoreDisplay(percent)}%` : '—',
    statusCounts: { ...bucket.statusCounts },
  };
}

export function calculateStudentScores({
  assessments = [],
  chapters = [],
  scoresMap = {},
  semesterMax = null,
  includeArchived = false,
} = {}) {
  const sortedChapters = [...(chapters || [])].sort((a, b) => {
    const orderDiff = (a?.sortOrder ?? 0) - (b?.sortOrder ?? 0);
    if (orderDiff !== 0) {
      return orderDiff;
    }
    return String(a?.id || '').localeCompare(String(b?.id || ''), 'en');
  });

  const chapterById = new Map();
  const chapterOrder = new Map();
  sortedChapters.forEach((chapter, index) => {
    if (chapter && typeof chapter.id === 'string' && chapter.id.trim() !== '') {
      const id = chapter.id.trim();
      chapterById.set(id, chapter);
      chapterOrder.set(id, index);
    }
  });

  const includedAssessments = [...(assessments || [])]
    .filter((item) => item && (includeArchived || item.active !== false))
    .sort((a, b) => {
      const chKeyA =
        typeof a.chapterId === 'string' && a.chapterId.trim() !== '' ? a.chapterId.trim() : null;
      const chKeyB =
        typeof b.chapterId === 'string' && b.chapterId.trim() !== '' ? b.chapterId.trim() : null;
      const chIdxA = chKeyA === null ? Number.MAX_SAFE_INTEGER : (chapterOrder.get(chKeyA) ?? Number.MAX_SAFE_INTEGER - 1);
      const chIdxB = chKeyB === null ? Number.MAX_SAFE_INTEGER : (chapterOrder.get(chKeyB) ?? Number.MAX_SAFE_INTEGER - 1);
      if (chIdxA !== chIdxB) {
        return chIdxA - chIdxB;
      }
      const sortDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (sortDiff !== 0) {
        return sortDiff;
      }
      return String(a.id || '').localeCompare(String(b.id || ''), 'en');
    });

  const totalBucket = {
    earnedRaw: 0,
    assessedMaxRaw: 0,
    plannedMaxRaw: 0,
    statusCounts: createEmptyStatusCounts(),
  };

  const categoryBuckets = {
    work: { earnedRaw: 0, assessedMaxRaw: 0, plannedMaxRaw: 0, statusCounts: createEmptyStatusCounts() },
    quiz: { earnedRaw: 0, assessedMaxRaw: 0, plannedMaxRaw: 0, statusCounts: createEmptyStatusCounts() },
    midterm: { earnedRaw: 0, assessedMaxRaw: 0, plannedMaxRaw: 0, statusCounts: createEmptyStatusCounts() },
    final: { earnedRaw: 0, assessedMaxRaw: 0, plannedMaxRaw: 0, statusCounts: createEmptyStatusCounts() },
  };

  const chapterBuckets = new Map();
  for (const chapter of sortedChapters) {
    if (chapter && (includeArchived || chapter.active !== false) && typeof chapter.id === 'string') {
      const id = chapter.id.trim();
      chapterBuckets.set(id, {
        chapterId: id,
        title: chapter.title || id,
        sortOrder: chapter.sortOrder ?? 0,
        earnedRaw: 0,
        assessedMaxRaw: 0,
        plannedMaxRaw: 0,
        statusCounts: createEmptyStatusCounts(),
      });
    }
  }

  let exemptWeightedMaxRaw = 0;
  let missingWeightedMaxRaw = 0;
  const items = [];
  const fingerprintParts = [];

  for (const assessment of includedAssessments) {
    if (!assessment.id || typeof assessment.id !== 'string') {
      throw new RangeError('Assessment must have a valid string id');
    }
    if (!isFiniteNumber(assessment.rawMax) || assessment.rawMax <= 0) {
      throw new RangeError(`Assessment ${assessment.id} has invalid rawMax`);
    }
    if (!isFiniteNumber(assessment.weightedMax) || assessment.weightedMax < 0) {
      throw new RangeError(`Assessment ${assessment.id} has invalid weightedMax`);
    }

    const rawEntry =
      scoresMap && Object.prototype.hasOwnProperty.call(scoresMap, assessment.id)
        ? scoresMap[assessment.id]
        : null;
    const validation = validateScoreEntry(rawEntry, assessment);
    if (!validation.valid) {
      throw new RangeError(`Invalid score entry for ${assessment.id}: ${validation.error}`);
    }

    const { rawScore, status } = validation.value;
    const isGraded = status === SCORE_STATUS.GRADED;
    const weightedUnrounded = isGraded
      ? calculateWeightedScore(rawScore, assessment.rawMax, assessment.weightedMax)
      : null;
    const weightedScore = weightedUnrounded !== null ? normalizeDecimalNoise(weightedUnrounded) : null;

    const chapterKey =
      typeof assessment.chapterId === 'string' && assessment.chapterId.trim() !== ''
        ? assessment.chapterId.trim()
        : COURSE_EXAM_CHAPTER_KEY;

    if (!chapterBuckets.has(chapterKey)) {
      const chapterInfo = chapterById.get(chapterKey);
      chapterBuckets.set(chapterKey, {
        chapterId: chapterKey === COURSE_EXAM_CHAPTER_KEY ? null : chapterKey,
        title:
          chapterKey === COURSE_EXAM_CHAPTER_KEY
            ? 'สอบกลางภาค / ปลายภาค'
            : chapterInfo?.title || chapterKey,
        sortOrder:
          chapterKey === COURSE_EXAM_CHAPTER_KEY
            ? Number.MAX_SAFE_INTEGER
            : (chapterInfo?.sortOrder ?? Number.MAX_SAFE_INTEGER - 1),
        earnedRaw: 0,
        assessedMaxRaw: 0,
        plannedMaxRaw: 0,
        statusCounts: createEmptyStatusCounts(),
      });
    }

    const chapterBucket = chapterBuckets.get(chapterKey);
    const categoryBucket = Object.prototype.hasOwnProperty.call(categoryBuckets, assessment.category)
      ? categoryBuckets[assessment.category]
      : null;

    const targets = [totalBucket, chapterBucket];
    if (categoryBucket) {
      targets.push(categoryBucket);
    }

    for (const bucket of targets) {
      bucket.plannedMaxRaw += assessment.weightedMax;
      bucket.statusCounts[status] += 1;
      if (isGraded) {
        bucket.earnedRaw += weightedUnrounded;
        bucket.assessedMaxRaw += assessment.weightedMax;
      }
    }

    if (status === SCORE_STATUS.EXEMPT) {
      exemptWeightedMaxRaw += assessment.weightedMax;
    } else if (status === SCORE_STATUS.MISSING || status === SCORE_STATUS.ABSENT) {
      missingWeightedMaxRaw += assessment.weightedMax;
    }

    items.push({
      assessmentId: assessment.id,
      chapterId: chapterKey === COURSE_EXAM_CHAPTER_KEY ? null : chapterKey,
      title: assessment.title || assessment.id,
      category: assessment.category,
      rawMax: assessment.rawMax,
      weightedMax: assessment.weightedMax,
      rawScore,
      weightedScore,
      weightedUnrounded,
      status,
      countedInAssessedMax: isGraded,
    });

    const canonicalRaw = rawScore === null ? 'null' : String(normalizeDecimalNoise(rawScore));
    fingerprintParts.push({
      id: assessment.id,
      entry: `${assessment.id}:${status}:${canonicalRaw}/${normalizeDecimalNoise(assessment.rawMax)}->${normalizeDecimalNoise(assessment.weightedMax)}`,
    });
  }

  fingerprintParts.sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const scoreFingerprint = computeDeterministicFingerprint(
    fingerprintParts.map((part) => part.entry)
  );

  const finalizedTotal = finalizeBucket(totalBucket);
  const byCategory = {};
  for (const cat of ASSESSMENT_CATEGORIES) {
    byCategory[cat] = finalizeBucket(categoryBuckets[cat]);
  }

  const byChapter = [...chapterBuckets.values()].map((bucket) => ({
    chapterId: bucket.chapterId,
    title: bucket.title,
    sortOrder: bucket.sortOrder,
    ...finalizeBucket(bucket),
  }));

  return {
    items,
    byChapter,
    byCategory,
    totals: {
      ...finalizedTotal,
      semesterMax: isFiniteNumber(semesterMax) && semesterMax > 0
        ? normalizeDecimalNoise(semesterMax)
        : finalizedTotal.plannedMax,
      exemptWeightedMax: normalizeDecimalNoise(exemptWeightedMaxRaw),
      missingWeightedMax: normalizeDecimalNoise(missingWeightedMaxRaw),
    },
    scoreFingerprint,
  };
}
