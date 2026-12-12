import {
  ROUNDING_MODES,
  SCORE_STATUS,
  calculateStudentScores,
  calculateWeightedScore,
  normalizeDecimalNoise,
  roundHalfUp,
  roundScore,
  summarizeStructurePlan,
  validateScoreEntry,
} from './score-calculator.js';
import {
  evaluateFinalGrade,
  evaluateGradeConfirmationStatus,
  validateGradingPolicy,
} from './grade-calculator.js';

function computeNumericStats(values = []) {
  const nums = values.filter((v) => typeof v === 'number' && Number.isFinite(v));
  const count = nums.length;
  if (count === 0) {
    return { count: 0, mean: null, median: null, min: null, max: null, sd: null };
  }

  const sorted = [...nums].sort((a, b) => a - b);
  let sum = 0;
  for (const n of sorted) {
    sum += n;
  }
  const meanRaw = sum / count;
  const mid = Math.floor(count / 2);
  const medianRaw = count % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;

  let sqDiffSum = 0;
  for (const n of sorted) {
    const diff = n - meanRaw;
    sqDiffSum += diff * diff;
  }
  const sdRaw = Math.sqrt(sqDiffSum / count);

  return {
    count,
    mean: roundHalfUp(meanRaw, 2),
    median: roundHalfUp(medianRaw, 2),
    min: roundHalfUp(sorted[0], 2),
    max: roundHalfUp(sorted[count - 1], 2),
    sd: roundHalfUp(sdRaw, 2),
  };
}

function resolveSchemaForReport({ chapters = [], assessments = [], source, publishedStructure = null }) {
  const allChaptersMap = new Map((chapters || []).filter((c) => c?.id).map((c) => [c.id, c]));
  const allAssessmentsMap = new Map((assessments || []).filter((a) => a?.id).map((a) => [a.id, a]));

  if (source === 'published') {
    const pubChapters = Object.entries(publishedStructure?.chapters || {})
      .map(([id, meta]) => ({
        id,
        title: meta?.title || allChaptersMap.get(id)?.title || id,
        sortOrder: meta?.sortOrder ?? allChaptersMap.get(id)?.sortOrder ?? 0,
        active: true,
      }))
      .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));

    const chOrder = new Map(pubChapters.map((c, idx) => [c.id, idx]));
    const pubAssessments = Object.entries(publishedStructure?.assessments || {})
      .filter(([, meta]) => meta && typeof meta === 'object')
      .map(([id, meta]) => ({
        id,
        chapterId: meta.chapterId ?? null,
        title: meta.title || allAssessmentsMap.get(id)?.title || id,
        category: meta.category || allAssessmentsMap.get(id)?.category || 'work',
        rawMax: meta.rawMax,
        weightedMax: meta.weightedMax,
        sortOrder: meta.sortOrder ?? allAssessmentsMap.get(id)?.sortOrder ?? 0,
        active: true,
      }))
      .sort((a, b) => {
        const idxA = a.chapterId ? (chOrder.get(a.chapterId) ?? Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER;
        const idxB = b.chapterId ? (chOrder.get(b.chapterId) ?? Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER;
        if (idxA !== idxB) return idxA - idxB;
        const diff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
        return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id), 'en');
      });

    return { chapters: pubChapters, assessments: pubAssessments };
  }

  const activeChapters = [...(chapters || [])]
    .filter((c) => c && c.active !== false)
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const chOrder = new Map(activeChapters.map((c, idx) => [c.id, idx]));
  const activeAssessments = [...(assessments || [])]
    .filter((a) => a && a.active !== false)
    .sort((a, b) => {
      const idxA = a.chapterId ? (chOrder.get(a.chapterId) ?? Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER;
      const idxB = b.chapterId ? (chOrder.get(b.chapterId) ?? Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER;
      if (idxA !== idxB) return idxA - idxB;
      const diff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id), 'en');
    });

  return { chapters: activeChapters, assessments: activeAssessments };
}

function checkGradeReportEligibility({ course, assessments = [], gradingPolicy = null }) {
  if (!course || typeof course.semesterMax !== 'number' || course.semesterMax <= 0) {
    return { allowed: false, reason: 'ข้อมูลคะแนนเต็มตลอดภาคเรียนไม่ถูกต้อง', bands: [] };
  }
  const plan = summarizeStructurePlan(assessments, course.semesterMax);
  if (!plan.matchesSemesterMax) {
    return {
      allowed: false,
      reason: `ผลรวมคะแนนตามแผน (${plan.plannedTotal}) ยังไม่ตรงกับคะแนนเต็มภาคเรียน (${plan.semesterMax})`,
      bands: [],
    };
  }
  if (!gradingPolicy || gradingPolicy.confirmed !== true) {
    return {
      allowed: false,
      reason: 'เกณฑ์การให้เกรดยังไม่ได้รับการยืนยันจากครู จึงยังไม่แสดงการกระจายเกรดสุดท้าย',
      bands: [],
    };
  }
  const check = validateGradingPolicy(gradingPolicy, {
    semesterMax: course.semesterMax,
    plannedTotal: plan.plannedTotal,
    activeAssessmentCount: plan.activeCount,
  });
  if (!check.valid || !check.canConfirm || !check.value) {
    return {
      allowed: false,
      reason: check.confirmationBlockers[0] || 'เกณฑ์การให้เกรดยังไม่สมบูรณ์',
      bands: [],
    };
  }
  return {
    allowed: true,
    reason: null,
    bands: check.value.bands,
  };
}

export function buildCourseReport({
  course = null,
  classrooms = [],
  chapters = [],
  assessments = [],
  gradingPolicy = null,
  publishedStructure = null,
  students = [],
  scoresByStudentId = {},
  source = 'published',
  selectedClassroomIds = [],
} = {}) {
  const normalizedSource = source === 'draft' ? 'draft' : 'published';
  const roomSet = new Set((selectedClassroomIds || []).map((id) => String(id).trim()).filter(Boolean));

  const sortedRooms = [...(classrooms || [])]
    .filter((r) => r && r.active !== false && roomSet.has(r.id))
    .sort((a, b) => {
      const diff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      return diff !== 0 ? diff : String(a.name || '').localeCompare(String(b.name || ''), 'th');
    });

  const { chapters: scopeChapters, assessments: scopeAssessments } = resolveSchemaForReport({
    chapters,
    assessments,
    source: normalizedSource,
    publishedStructure,
  });
  const chapterById = new Map(scopeChapters.map((c) => [c.id, c]));

  const activeAssessments = (assessments || []).filter((a) => a && a.active !== false);
  const roundingMode = gradingPolicy?.rounding || ROUNDING_MODES.DISPLAY_2DP;
  const semesterMax =
    normalizedSource === 'published'
      ? (publishedStructure?.semesterMax || course?.semesterMax || null)
      : (course?.semesterMax || null);

  const gradeEligibility = checkGradeReportEligibility({
    course,
    assessments,
    gradingPolicy,
  });

  const gradeBandCounts = new Map(
    gradeEligibility.bands.map((b) => [b.grade, { grade: b.grade, minScore: b.minScore, count: 0 }])
  );

  const targetStudents = (students || []).filter(
    (s) => s && s.active === true && roomSet.has(s.classroomId)
  );

  const overallEarnedScores = [];
  const overallStatusTotals = {
    graded: 0,
    pending: 0,
    missing: 0,
    absent: 0,
    exempt: 0,
    resubmitted: 0,
    notPublished: 0,
  };

  const roomAccumulators = new Map(
    sortedRooms.map((r) => [
      r.id,
      {
        classroomId: r.id,
        classroomName: r.name || r.id,
        totalStudents: 0,
        earnedScores: [],
        missingCells: 0,
        absentCells: 0,
        exemptCells: 0,
        pendingCells: 0,
        resubmittedCells: 0,
        notPublishedCells: 0,
      },
    ])
  );

  const asmtAccumulators = new Map(
    scopeAssessments.map((a) => [
      a.id,
      {
        assessmentId: a.id,
        title: a.title || a.id,
        chapterId: a.chapterId ?? null,
        chapterTitle: a.chapterId ? (chapterById.get(a.chapterId)?.title || a.chapterId) : 'สอบกลางภาค / ปลายภาค',
        category: a.category,
        rawMax: a.rawMax,
        weightedMax: a.weightedMax,
        totalStudents: 0,
        gradedCount: 0,
        pendingCount: 0,
        missingCount: 0,
        absentCount: 0,
        exemptCount: 0,
        resubmittedCount: 0,
        notPublishedCount: 0,
        rawValues: [],
        weightedValues: [],
      },
    ])
  );

  let evaluatedGradeCount = 0;
  let pendingOrBlockedGradeCount = 0;

  for (const student of targetStudents) {
    const roomAcc = roomAccumulators.get(student.classroomId);
    if (roomAcc) {
      roomAcc.totalStudents += 1;
    }

    const sourceDoc = scoresByStudentId?.[student.studentId] || null;
    const scoresMap = sourceDoc?.scores && typeof sourceDoc.scores === 'object' ? sourceDoc.scores : {};

    const summary = calculateStudentScores({
      assessments: scopeAssessments,
      chapters: scopeChapters,
      scoresMap,
      semesterMax,
      includeArchived: false,
    });

    if (summary.totals.statusCounts.graded > 0) {
      const earned = roundScore(summary.totals.earnedUnrounded, roundingMode);
      overallEarnedScores.push(earned);
      if (roomAcc) {
        roomAcc.earnedScores.push(earned);
      }
    }

    // Per-assessment status & numeric collection
    for (const asmt of scopeAssessments) {
      const acc = asmtAccumulators.get(asmt.id);
      if (!acc) continue;
      acc.totalStudents += 1;

      const hasEntry = Object.prototype.hasOwnProperty.call(scoresMap, asmt.id);
      if (normalizedSource === 'published' && !hasEntry) {
        acc.notPublishedCount += 1;
        overallStatusTotals.notPublished += 1;
        if (roomAcc) roomAcc.notPublishedCells += 1;
        continue;
      }

      const check = validateScoreEntry(hasEntry ? scoresMap[asmt.id] : null, asmt);
      const entry = check.valid ? check.value : { rawScore: null, status: SCORE_STATUS.PENDING };
      if (entry.status === SCORE_STATUS.GRADED) {
        acc.gradedCount += 1;
        overallStatusTotals.graded += 1;
        acc.rawValues.push(entry.rawScore);
        acc.weightedValues.push(
          normalizeDecimalNoise(calculateWeightedScore(entry.rawScore, asmt.rawMax, asmt.weightedMax))
        );
      } else if (entry.status === SCORE_STATUS.MISSING) {
        acc.missingCount += 1;
        overallStatusTotals.missing += 1;
        if (roomAcc) roomAcc.missingCells += 1;
      } else if (entry.status === SCORE_STATUS.ABSENT) {
        acc.absentCount += 1;
        overallStatusTotals.absent += 1;
        if (roomAcc) roomAcc.absentCells += 1;
      } else if (entry.status === SCORE_STATUS.EXEMPT) {
        acc.exemptCount += 1;
        overallStatusTotals.exempt += 1;
        if (roomAcc) roomAcc.exemptCells += 1;
      } else if (entry.status === SCORE_STATUS.RESUBMITTED) {
        acc.resubmittedCount += 1;
        overallStatusTotals.resubmitted += 1;
        if (roomAcc) roomAcc.resubmittedCells += 1;
      } else {
        acc.pendingCount += 1;
        overallStatusTotals.pending += 1;
        if (roomAcc) roomAcc.pendingCells += 1;
      }
    }

    // T18-safe grade distribution evaluation
    if (gradeEligibility.allowed) {
      let validGrade = null;
      if (normalizedSource === 'published') {
        const fg = sourceDoc?.finalGrade || null;
        if (fg) {
          const fpSummary = calculateStudentScores({
            assessments: activeAssessments,
            chapters,
            scoresMap,
            semesterMax: course?.semesterMax || publishedStructure?.semesterMax || null,
            includeArchived: false,
          });
          const status = evaluateGradeConfirmationStatus(fg, {
            policyConfirmed: gradingPolicy?.confirmed === true,
            policyVersion: gradingPolicy?.policyVersion,
            structureVersion: publishedStructure?.version ?? course?.structureVersion ?? 1,
            sourceDraftVersion: sourceDoc.sourceDraftVersion,
            scoreFingerprint: fpSummary.scoreFingerprint,
          });
          if (status.valid) {
            validGrade = status.displayGrade;
          }
        }
      } else {
        const evalRes = evaluateFinalGrade({
          scoreSummary: summary,
          policy: gradingPolicy,
          semesterMax: course?.semesterMax,
        });
        if (evalRes.status === 'computed') {
          validGrade = evalRes.grade;
        }
      }

      if (validGrade && gradeBandCounts.has(validGrade)) {
        gradeBandCounts.get(validGrade).count += 1;
        evaluatedGradeCount += 1;
      } else {
        pendingOrBlockedGradeCount += 1;
      }
    }
  }

  const overallStats = computeNumericStats(overallEarnedScores);
  const totalStudents = targetStudents.length;
  const assessedStudents = overallStats.count;
  const unassessedStudents = totalStudents - assessedStudents;

  const classroomRows = [...roomAccumulators.values()].map((acc) => {
    const stats = computeNumericStats(acc.earnedScores);
    return {
      classroomId: acc.classroomId,
      classroomName: acc.classroomName,
      totalStudents: acc.totalStudents,
      assessedStudents: stats.count,
      unassessedStudents: acc.totalStudents - stats.count,
      mean: stats.mean,
      median: stats.median,
      min: stats.min,
      max: stats.max,
      sd: stats.sd,
      missingCells: acc.missingCells,
      absentCells: acc.absentCells,
      exemptCells: acc.exemptCells,
      pendingCells: acc.pendingCells,
      resubmittedCells: acc.resubmittedCells,
      notPublishedCells: acc.notPublishedCells,
      denominatorLabel: `${stats.count} / ${acc.totalStudents} คน`,
    };
  });

  const assessmentRows = [...asmtAccumulators.values()].map((acc) => {
    const rawStats = computeNumericStats(acc.rawValues);
    const weightedStats = computeNumericStats(acc.weightedValues);
    return {
      assessmentId: acc.assessmentId,
      title: acc.title,
      chapterId: acc.chapterId,
      chapterTitle: acc.chapterTitle,
      category: acc.category,
      rawMax: acc.rawMax,
      weightedMax: acc.weightedMax,
      totalStudents: acc.totalStudents,
      gradedCount: acc.gradedCount,
      pendingCount: acc.pendingCount,
      missingCount: acc.missingCount,
      absentCount: acc.absentCount,
      exemptCount: acc.exemptCount,
      resubmittedCount: acc.resubmittedCount,
      notPublishedCount: acc.notPublishedCount,
      meanRaw: rawStats.mean,
      minRaw: rawStats.min,
      maxRaw: rawStats.max,
      meanWeighted: weightedStats.mean,
      denominatorLabel: `${acc.gradedCount} / ${acc.totalStudents} คน`,
    };
  });

  const gradeBands = gradeEligibility.allowed
    ? [...gradeBandCounts.values()].map((b) => ({
        ...b,
        percentOfEvaluated:
          evaluatedGradeCount > 0 ? roundHalfUp((b.count / evaluatedGradeCount) * 100, 1) : null,
      }))
    : [];

  return {
    source: normalizedSource,
    selectedClassroomCount: sortedRooms.length,
    assessmentCount: scopeAssessments.length,
    overall: {
      totalStudents,
      assessedStudents,
      unassessedStudents,
      mean: overallStats.mean,
      median: overallStats.median,
      min: overallStats.min,
      max: overallStats.max,
      sd: overallStats.sd,
      denominatorNote: `คำนวณค่าสถิติจากผู้ที่ประเมินแล้ว ${assessedStudents} / ${totalStudents} คน (นับรวมคะแนน 0 ที่ตรวจแล้ว และไม่นับรอประเมิน/ค้างส่ง/ขาดสอบ/ยกเว้นเป็น 0)`,
      statusTotals: overallStatusTotals,
    },
    classroomRows,
    assessmentRows,
    gradeSummary: {
      allowed: gradeEligibility.allowed,
      reason: gradeEligibility.reason,
      evaluatedCount: evaluatedGradeCount,
      pendingOrBlockedCount: gradeEligibility.allowed ? pendingOrBlockedGradeCount : totalStudents,
      denominatorNote: gradeEligibility.allowed
        ? `ประมวลผลเกรดได้ ${evaluatedGradeCount} / ${totalStudents} คน (รอตรวจ/ค้างส่ง/หมดอายุ ${pendingOrBlockedGradeCount} คน)`
        : gradeEligibility.reason,
      bands: gradeBands,
    },
    charts: {
      classroomMean: {
        labels: classroomRows.map((r) => r.classroomName),
        values: classroomRows.map((r) => r.mean),
        denominators: classroomRows.map((r) => r.denominatorLabel),
      },
      statusBreakdown: {
        labels: ['ประเมินแล้ว', 'รอประเมิน', 'ค้างส่ง', 'ขาดสอบ', 'ยกเว้น', 'ส่งแก้', 'ยังไม่เผยแพร่'],
        values: [
          overallStatusTotals.graded,
          overallStatusTotals.pending,
          overallStatusTotals.missing,
          overallStatusTotals.absent,
          overallStatusTotals.exempt,
          overallStatusTotals.resubmitted,
          overallStatusTotals.notPublished,
        ],
      },
      gradeDistribution: {
        labels: gradeBands.map((b) => b.grade),
        values: gradeBands.map((b) => b.count),
      },
    },
  };
}
