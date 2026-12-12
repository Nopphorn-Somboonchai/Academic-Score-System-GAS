import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXEMPT_POLICIES,
  MISSING_POLICIES,
  ROUNDING_MODES,
  buildGradeConfirmationSnapshot,
  evaluateFinalGrade,
  evaluateGradeConfirmationStatus,
  validateGradingPolicy,
} from '../../src/utils/grade-calculator.js';
import { calculateStudentScores } from '../../src/utils/score-calculator.js';

describe('Seam 6B — grade-calculator: Cycle 4 (D009 & SRS policy validation)', () => {
  test('exposes canonical rounding, missing, and exempt policy enums', () => {
    assert.deepEqual(ROUNDING_MODES, {
      DISPLAY_2DP: 'display_2dp',
      ROUND_HALF_UP_2DP: 'round_half_up_2dp',
      ROUND_HALF_UP_INT: 'round_half_up_int',
      NONE: 'none',
    });
    assert.deepEqual(MISSING_POLICIES, {
      PENDING_REVIEW: 'pending_review',
      BLOCK_FINAL_GRADE: 'block_final_grade',
      ZERO_AT_FINAL: 'zero_at_final',
    });
    assert.deepEqual(EXEMPT_POLICIES, {
      EXCLUDE_MAX: 'exclude_max',
      SCALE_TO_SEMESTER_MAX: 'scale_to_semester_max',
    });
  });

  test('allows saving unconfirmed draft policy with empty bands or incomplete plannedTotal, while listing confirmation blockers', () => {
    const res = validateGradingPolicy(
      {
        bands: [],
        rounding: 'display_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'exclude_max',
        confirmed: false,
      },
      { semesterMax: 100, plannedTotal: 60, activeAssessmentCount: 3 }
    );

    assert.equal(res.valid, true);
    assert.equal(res.canConfirm, false);
    assert.equal(res.value.confirmed, false);
    assert.deepEqual(res.value.bands, []);
    assert.ok(res.confirmationBlockers.length >= 2);
  });

  test('normalizes band order descending and accepts confirmed custom-max policy when plannedTotal matches semesterMax', () => {
    const res = validateGradingPolicy(
      {
        bands: [
          { grade: '0', minScore: 0 },
          { grade: '4', minScore: 64 },
          { grade: '2', minScore: 48 },
        ],
        rounding: 'round_half_up_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'exclude_max',
        confirmed: true,
      },
      { semesterMax: 80, plannedTotal: 80, activeAssessmentCount: 4 }
    );

    assert.equal(res.valid, true);
    assert.equal(res.canConfirm, true);
    assert.deepEqual(res.confirmationBlockers, []);
    assert.deepEqual(res.value.bands, [
      { grade: '4', minScore: 64 },
      { grade: '2', minScore: 48 },
      { grade: '0', minScore: 0 },
    ]);
  });

  test('blocks confirmation when base band (minScore=0) is missing or plannedTotal mismatches semesterMax', () => {
    const missingBase = validateGradingPolicy(
      {
        bands: [
          { grade: '4', minScore: 80 },
          { grade: '1', minScore: 50 },
        ],
        rounding: 'display_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'exclude_max',
        confirmed: true,
      },
      { semesterMax: 100, plannedTotal: 100, activeAssessmentCount: 5 }
    );
    assert.equal(missingBase.valid, false);
    assert.ok(missingBase.errors.bands || missingBase.errors.confirmed);

    const mismatchPlan = validateGradingPolicy(
      {
        bands: [
          { grade: '4', minScore: 80 },
          { grade: '0', minScore: 0 },
        ],
        rounding: 'display_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'exclude_max',
        confirmed: true,
      },
      { semesterMax: 100, plannedTotal: 90, activeAssessmentCount: 5 }
    );
    assert.equal(mismatchPlan.valid, false);
    assert.ok(mismatchPlan.errors.confirmed);
  });

  test('rejects duplicate grades, duplicate thresholds, out-of-range thresholds, and invalid enums even in draft mode', () => {
    const baseValid = {
      bands: [
        { grade: '4', minScore: 80 },
        { grade: '0', minScore: 0 },
      ],
      rounding: 'display_2dp',
      missingPolicy: 'pending_review',
      exemptPolicy: 'exclude_max',
      confirmed: false,
    };

    const dupGrade = validateGradingPolicy(
      { ...baseValid, bands: [{ grade: '4', minScore: 80 }, { grade: '4', minScore: 0 }] },
      { semesterMax: 100 }
    );
    assert.equal(dupGrade.valid, false);

    const dupMin = validateGradingPolicy(
      { ...baseValid, bands: [{ grade: '4', minScore: 80 }, { grade: '3.5', minScore: 80 }] },
      { semesterMax: 100 }
    );
    assert.equal(dupMin.valid, false);

    const overMax = validateGradingPolicy(
      { ...baseValid, bands: [{ grade: '4', minScore: 101 }, { grade: '0', minScore: 0 }] },
      { semesterMax: 100 }
    );
    assert.equal(overMax.valid, false);

    const negMin = validateGradingPolicy(
      { ...baseValid, bands: [{ grade: '0', minScore: -1 }] },
      { semesterMax: 100 }
    );
    assert.equal(negMin.valid, false);

    const badEnum = validateGradingPolicy(
      { ...baseValid, rounding: 'floor_weird', missingPolicy: 'bad', exemptPolicy: 'bad' },
      { semesterMax: 100 }
    );
    assert.equal(badEnum.valid, false);
    assert.ok(badEnum.errors.rounding);
    assert.ok(badEnum.errors.missingPolicy);
    assert.ok(badEnum.errors.exemptPolicy);
  });
});

describe('Seam 6B — grade-calculator: Cycle 5 (T08 final grade evaluation, rounding & policies)', () => {
  const sampleBands = [
    { grade: '4', minScore: 80 },
    { grade: '3.5', minScore: 75 },
    { grade: '3', minScore: 70 },
    { grade: '2.5', minScore: 65 },
    { grade: '2', minScore: 60 },
    { grade: '1.5', minScore: 55 },
    { grade: '1', minScore: 50 },
    { grade: '0', minScore: 0 },
  ];

  function makeSummary({
    earnedUnrounded,
    assessedMax = 100,
    plannedMax = 100,
    semesterMax = 100,
    statusCounts = { graded: 4, pending: 0, missing: 0, absent: 0, exempt: 0, resubmitted: 0 },
    exemptWeightedMax = 0,
    missingWeightedMax = 0,
  }) {
    return {
      totals: {
        earned: earnedUnrounded,
        earnedUnrounded,
        assessedMax,
        plannedMax,
        semesterMax,
        statusCounts,
        exemptWeightedMax,
        missingWeightedMax,
      },
    };
  }

  test('never outputs a final grade before policy is confirmed (SRS FR-08)', () => {
    const res = evaluateFinalGrade({
      scoreSummary: makeSummary({ earnedUnrounded: 95 }),
      policy: {
        policyVersion: 1,
        bands: sampleBands,
        rounding: 'display_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'exclude_max',
        confirmed: false,
      },
      semesterMax: 100,
    });
    assert.equal(res.status, 'unconfirmed_policy');
    assert.equal(res.grade, null);
    assert.equal(res.effectiveScore, null);
  });

  test('blocks incomplete pending/resubmitted items and enforces all 3 missingPolicy modes', () => {
    const confirmedBase = {
      policyVersion: 2,
      bands: sampleBands,
      rounding: 'display_2dp',
      exemptPolicy: 'exclude_max',
      confirmed: true,
    };

    const withPending = evaluateFinalGrade({
      scoreSummary: makeSummary({
        earnedUnrounded: 85,
        assessedMax: 90,
        statusCounts: { graded: 3, pending: 1, missing: 0, absent: 0, exempt: 0, resubmitted: 0 },
      }),
      policy: { ...confirmedBase, missingPolicy: 'zero_at_final' },
      semesterMax: 100,
    });
    assert.equal(withPending.status, 'incomplete');
    assert.equal(withPending.grade, null);

    const withResubmitted = evaluateFinalGrade({
      scoreSummary: makeSummary({
        earnedUnrounded: 85,
        assessedMax: 90,
        statusCounts: { graded: 3, pending: 0, missing: 0, absent: 0, exempt: 0, resubmitted: 1 },
      }),
      policy: { ...confirmedBase, missingPolicy: 'zero_at_final' },
      semesterMax: 100,
    });
    assert.equal(withResubmitted.status, 'incomplete');
    assert.equal(withResubmitted.grade, null);

    const missingSummary = makeSummary({
      earnedUnrounded: 75,
      assessedMax: 80,
      statusCounts: { graded: 3, pending: 0, missing: 0, absent: 1, exempt: 0, resubmitted: 0 },
      missingWeightedMax: 20,
    });

    const reviewRes = evaluateFinalGrade({
      scoreSummary: missingSummary,
      policy: { ...confirmedBase, missingPolicy: 'pending_review' },
      semesterMax: 100,
    });
    assert.equal(reviewRes.status, 'pending_review');
    assert.equal(reviewRes.grade, null);

    const blockRes = evaluateFinalGrade({
      scoreSummary: missingSummary,
      policy: { ...confirmedBase, missingPolicy: 'block_final_grade' },
      semesterMax: 100,
    });
    assert.equal(blockRes.status, 'blocked_missing');
    assert.equal(blockRes.grade, null);

    const zeroRes = evaluateFinalGrade({
      scoreSummary: missingSummary,
      policy: { ...confirmedBase, missingPolicy: 'zero_at_final' },
      semesterMax: 100,
    });
    assert.equal(zeroRes.status, 'computed');
    assert.equal(zeroRes.grade, '3.5');
    assert.equal(zeroRes.effectiveScore, 75);
    assert.equal(zeroRes.effectiveMax, 100);
  });

  test('applies both exemptPolicy modes and guards against all-exempt zero denominator', () => {
    const exemptSummary = makeSummary({
      earnedUnrounded: 72,
      assessedMax: 90,
      statusCounts: { graded: 3, pending: 0, missing: 0, absent: 0, exempt: 1, resubmitted: 0 },
      exemptWeightedMax: 10,
    });

    const excludeMax = evaluateFinalGrade({
      scoreSummary: exemptSummary,
      policy: {
        policyVersion: 2,
        bands: sampleBands,
        rounding: 'display_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'exclude_max',
        confirmed: true,
      },
      semesterMax: 100,
    });
    assert.equal(excludeMax.status, 'computed');
    assert.equal(excludeMax.effectiveScore, 72);
    assert.equal(excludeMax.effectiveMax, 90);
    assert.equal(excludeMax.grade, '3');

    const scaled = evaluateFinalGrade({
      scoreSummary: exemptSummary,
      policy: {
        policyVersion: 2,
        bands: sampleBands,
        rounding: 'display_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'scale_to_semester_max',
        confirmed: true,
      },
      semesterMax: 100,
    });
    assert.equal(scaled.status, 'computed');
    assert.equal(scaled.effectiveScore, 80);
    assert.equal(scaled.effectiveMax, 100);
    assert.equal(scaled.grade, '4');

    const allExempt = evaluateFinalGrade({
      scoreSummary: makeSummary({
        earnedUnrounded: 0,
        assessedMax: 0,
        statusCounts: { graded: 0, pending: 0, missing: 0, absent: 0, exempt: 2, resubmitted: 0 },
        exemptWeightedMax: 100,
      }),
      policy: {
        policyVersion: 2,
        bands: sampleBands,
        rounding: 'display_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'scale_to_semester_max',
        confirmed: true,
      },
      semesterMax: 100,
    });
    assert.equal(allExempt.status, 'no_gradable_items');
    assert.equal(allExempt.grade, null);
  });

  test('T08: evaluates rounding boundaries deterministically across all 4 rounding modes and preserves unrounded sums', () => {
    const policyFor = (rounding) => ({
      policyVersion: 3,
      bands: sampleBands,
      rounding,
      missingPolicy: 'pending_review',
      exemptPolicy: 'exclude_max',
      confirmed: true,
    });

    // 79.995 boundary
    assert.equal(evaluateFinalGrade({ scoreSummary: makeSummary({ earnedUnrounded: 79.995 }), policy: policyFor('display_2dp'), semesterMax: 100 }).grade, '3.5');
    assert.equal(evaluateFinalGrade({ scoreSummary: makeSummary({ earnedUnrounded: 79.995 }), policy: policyFor('none'), semesterMax: 100 }).grade, '3.5');
    assert.equal(evaluateFinalGrade({ scoreSummary: makeSummary({ earnedUnrounded: 79.995 }), policy: policyFor('round_half_up_2dp'), semesterMax: 100 }).grade, '4');
    assert.equal(evaluateFinalGrade({ scoreSummary: makeSummary({ earnedUnrounded: 79.995 }), policy: policyFor('round_half_up_int'), semesterMax: 100 }).grade, '4');

    // 79.5 and 79.49 boundaries
    assert.equal(evaluateFinalGrade({ scoreSummary: makeSummary({ earnedUnrounded: 79.5 }), policy: policyFor('display_2dp'), semesterMax: 100 }).grade, '3.5');
    assert.equal(evaluateFinalGrade({ scoreSummary: makeSummary({ earnedUnrounded: 79.5 }), policy: policyFor('round_half_up_2dp'), semesterMax: 100 }).grade, '3.5');
    assert.equal(evaluateFinalGrade({ scoreSummary: makeSummary({ earnedUnrounded: 79.5 }), policy: policyFor('round_half_up_int'), semesterMax: 100 }).grade, '4');
    assert.equal(evaluateFinalGrade({ scoreSummary: makeSummary({ earnedUnrounded: 79.49 }), policy: policyFor('round_half_up_int'), semesterMax: 100 }).grade, '3.5');

    // Graded zero yields grade '0', not null
    const zeroGrade = evaluateFinalGrade({
      scoreSummary: makeSummary({ earnedUnrounded: 0 }),
      policy: policyFor('display_2dp'),
      semesterMax: 100,
    });
    assert.equal(zeroGrade.status, 'computed');
    assert.equal(zeroGrade.grade, '0');
    assert.equal(zeroGrade.effectiveScore, 0);

    // Unrounded sum integration: (2/3)*20 x 3 + 40 = 80 exact -> '4' (not 13.33*3 + 40 = 79.99 -> '3.5')
    const scoreSummary = calculateStudentScores({
      chapters: [{ id: 'ch1', title: 'บท 1', sortOrder: 1, active: true }],
      assessments: [
        { id: 'a1', chapterId: 'ch1', title: 'งาน 1', category: 'work', rawMax: 3, weightedMax: 20, sortOrder: 1, active: true },
        { id: 'a2', chapterId: 'ch1', title: 'งาน 2', category: 'work', rawMax: 3, weightedMax: 20, sortOrder: 2, active: true },
        { id: 'a3', chapterId: 'ch1', title: 'งาน 3', category: 'work', rawMax: 3, weightedMax: 20, sortOrder: 3, active: true },
        { id: 'fin', chapterId: null, title: 'ปลายภาค', category: 'final', rawMax: 40, weightedMax: 40, sortOrder: 1, active: true },
      ],
      scoresMap: {
        a1: { rawScore: 2, status: 'graded' },
        a2: { rawScore: 2, status: 'graded' },
        a3: { rawScore: 2, status: 'graded' },
        fin: { rawScore: 40, status: 'graded' },
      },
      semesterMax: 100,
    });
    const exactSumGrade = evaluateFinalGrade({
      scoreSummary,
      policy: policyFor('display_2dp'),
      semesterMax: 100,
    });
    assert.equal(exactSumGrade.status, 'computed');
    assert.equal(exactSumGrade.effectiveScore, 80);
    assert.equal(exactSumGrade.grade, '4');
  });
});

describe('Seam 6B — grade-calculator: Cycle 6 (T18 confirmation snapshot & stale grade invalidation)', () => {
  const sampleBands = [
    { grade: '4', minScore: 80 },
    { grade: '3', minScore: 70 },
    { grade: '0', minScore: 0 },
  ];
  const confirmedPolicy = {
    policyVersion: 2,
    bands: sampleBands,
    rounding: 'display_2dp',
    missingPolicy: 'pending_review',
    exemptPolicy: 'exclude_max',
    confirmed: true,
  };
  const chapters = [{ id: 'ch1', title: 'บท 1', sortOrder: 1, active: true }];
  const assessments = [
    { id: 'w1', chapterId: 'ch1', title: 'งาน 1', category: 'work', rawMax: 20, weightedMax: 50, sortOrder: 1, active: true },
    { id: 'fin', chapterId: null, title: 'ปลายภาค', category: 'final', rawMax: 50, weightedMax: 50, sortOrder: 1, active: true },
  ];

  test('T18: builds confirmation snapshot only for computed grades and validates matching context', () => {
    const summary = calculateStudentScores({
      chapters,
      assessments,
      scoresMap: {
        w1: { rawScore: 16, status: 'graded' },
        fin: { rawScore: 40, status: 'graded' },
      },
      semesterMax: 100,
    });
    const evaluation = evaluateFinalGrade({
      scoreSummary: summary,
      policy: confirmedPolicy,
      semesterMax: 100,
    });

    const snapshot = buildGradeConfirmationSnapshot({
      evaluation,
      policyVersion: 2,
      structureVersion: 5,
      sourceDraftVersion: 3,
      scoreFingerprint: summary.scoreFingerprint,
      confirmedAt: '2026-11-27T14:00:00.000Z',
    });

    assert.equal(snapshot.grade, '4');
    assert.equal(snapshot.effectiveScore, 80);
    assert.equal(snapshot.policyVersion, 2);
    assert.equal(snapshot.structureVersion, 5);
    assert.equal(snapshot.sourceDraftVersion, 3);
    assert.equal(snapshot.scoreFingerprint, summary.scoreFingerprint);
    assert.equal(snapshot.confirmedAt, '2026-11-27T14:00:00.000Z');

    const validCheck = evaluateGradeConfirmationStatus(snapshot, {
      policyConfirmed: true,
      policyVersion: 2,
      structureVersion: 5,
      sourceDraftVersion: 3,
      scoreFingerprint: summary.scoreFingerprint,
    });
    assert.equal(validCheck.valid, true);
    assert.equal(validCheck.status, 'confirmed');
    assert.equal(validCheck.displayGrade, '4');
    assert.deepEqual(validCheck.reasons, []);

    const noneCheck = evaluateGradeConfirmationStatus(null, {
      policyConfirmed: true,
      policyVersion: 2,
      structureVersion: 5,
      sourceDraftVersion: 3,
      scoreFingerprint: summary.scoreFingerprint,
    });
    assert.equal(noneCheck.valid, false);
    assert.equal(noneCheck.status, 'unconfirmed');
    assert.equal(noneCheck.displayGrade, null);

    // Reject building snapshot from non-computed evaluation
    assert.throws(() =>
      buildGradeConfirmationSnapshot({
        evaluation: { status: 'unconfirmed_policy', grade: null },
        policyVersion: 2,
        structureVersion: 5,
        sourceDraftVersion: 3,
        scoreFingerprint: summary.scoreFingerprint,
        confirmedAt: '2026-11-27T14:00:00.000Z',
      })
    );
  });

  test('T18: invalidates confirmed final grade whenever score, draft version, structure, policy version, or policy confirmation changes', () => {
    const initialSummary = calculateStudentScores({
      chapters,
      assessments,
      scoresMap: {
        w1: { rawScore: 16, status: 'graded' },
        fin: { rawScore: 40, status: 'graded' },
      },
      semesterMax: 100,
    });
    const evaluation = evaluateFinalGrade({
      scoreSummary: initialSummary,
      policy: confirmedPolicy,
      semesterMax: 100,
    });
    const snapshot = buildGradeConfirmationSnapshot({
      evaluation,
      policyVersion: 2,
      structureVersion: 5,
      sourceDraftVersion: 3,
      scoreFingerprint: initialSummary.scoreFingerprint,
      confirmedAt: '2026-11-27T14:00:00.000Z',
    });

    const baseCtx = {
      policyConfirmed: true,
      policyVersion: 2,
      structureVersion: 5,
      sourceDraftVersion: 3,
      scoreFingerprint: initialSummary.scoreFingerprint,
    };

    // 1. Score edited after confirmation
    const editedScoreSummary = calculateStudentScores({
      chapters,
      assessments,
      scoresMap: {
        w1: { rawScore: 15, status: 'graded' },
        fin: { rawScore: 40, status: 'graded' },
      },
      semesterMax: 100,
    });
    const afterScoreEdit = evaluateGradeConfirmationStatus(snapshot, {
      ...baseCtx,
      sourceDraftVersion: 4,
      scoreFingerprint: editedScoreSummary.scoreFingerprint,
    });
    assert.equal(afterScoreEdit.valid, false);
    assert.equal(afterScoreEdit.status, 'stale');
    assert.equal(afterScoreEdit.displayGrade, null);
    assert.ok(afterScoreEdit.reasons.includes('draft_version_changed'));
    assert.ok(afterScoreEdit.reasons.includes('score_changed'));

    // 2. Structure changed after confirmation
    const afterStructureChange = evaluateGradeConfirmationStatus(snapshot, {
      ...baseCtx,
      structureVersion: 6,
    });
    assert.equal(afterStructureChange.valid, false);
    assert.equal(afterStructureChange.status, 'stale');
    assert.equal(afterStructureChange.displayGrade, null);
    assert.ok(afterStructureChange.reasons.includes('structure_changed'));

    // 3. Policy updated after confirmation
    const afterPolicyChange = evaluateGradeConfirmationStatus(snapshot, {
      ...baseCtx,
      policyVersion: 3,
    });
    assert.equal(afterPolicyChange.valid, false);
    assert.equal(afterPolicyChange.status, 'stale');
    assert.equal(afterPolicyChange.displayGrade, null);
    assert.ok(afterPolicyChange.reasons.includes('policy_changed'));

    // 4. Policy auto-unconfirmed (D014)
    const afterUnconfirm = evaluateGradeConfirmationStatus(snapshot, {
      ...baseCtx,
      policyConfirmed: false,
    });
    assert.equal(afterUnconfirm.valid, false);
    assert.equal(afterUnconfirm.status, 'stale');
    assert.equal(afterUnconfirm.displayGrade, null);
    assert.ok(afterUnconfirm.reasons.includes('policy_unconfirmed'));
  });
});
