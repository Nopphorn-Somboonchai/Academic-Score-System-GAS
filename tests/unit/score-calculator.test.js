import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSESSMENT_CATEGORIES,
  NULL_SCORE_STATUSES,
  SCORE_STATUS,
  calculateStudentScores,
  calculateWeightedScore,
  formatScoreDisplay,
  roundScore,
  summarizeStructurePlan,
  validateScoreEntry,
} from '../../src/utils/score-calculator.js';

describe('Seam 6A — score-calculator: Cycle 1 (T07 validation & status separation)', () => {
  const sampleAssessment = {
    id: 'ch01_quiz01',
    rawMax: 20,
    weightedMax: 5,
    category: 'quiz',
    active: true,
  };

  test('exposes canonical assessment categories and score status enums', () => {
    assert.deepEqual(ASSESSMENT_CATEGORIES, ['work', 'quiz', 'midterm', 'final']);
    assert.deepEqual(SCORE_STATUS, {
      GRADED: 'graded',
      PENDING: 'pending',
      MISSING: 'missing',
      ABSENT: 'absent',
      EXEMPT: 'exempt',
      RESUBMITTED: 'resubmitted',
    });
    assert.deepEqual(NULL_SCORE_STATUSES, [
      'pending',
      'missing',
      'absent',
      'exempt',
      'resubmitted',
    ]);
  });

  test('T07: accepts graded zero (0), decimal scores, and exact rawMax as distinct graded entries', () => {
    const zeroResult = validateScoreEntry({ rawScore: 0, status: 'graded' }, sampleAssessment);
    assert.equal(zeroResult.valid, true);
    assert.deepEqual(zeroResult.value, { rawScore: 0, status: 'graded' });

    const decimalResult = validateScoreEntry(
      { rawScore: 18.5, status: 'graded' },
      sampleAssessment
    );
    assert.equal(decimalResult.valid, true);
    assert.deepEqual(decimalResult.value, { rawScore: 18.5, status: 'graded' });

    const maxResult = validateScoreEntry({ rawScore: 20, status: 'graded' }, sampleAssessment);
    assert.equal(maxResult.valid, true);
    assert.deepEqual(maxResult.value, { rawScore: 20, status: 'graded' });
  });

  test('T07: treats blank/null entry as pending and allows rawScore=null for all non-graded statuses', () => {
    const blankResult = validateScoreEntry(null, sampleAssessment);
    assert.equal(blankResult.valid, true);
    assert.deepEqual(blankResult.value, { rawScore: null, status: 'pending' });

    const undefResult = validateScoreEntry(undefined, sampleAssessment);
    assert.equal(undefResult.valid, true);
    assert.deepEqual(undefResult.value, { rawScore: null, status: 'pending' });

    for (const status of ['pending', 'missing', 'absent', 'exempt', 'resubmitted']) {
      const res = validateScoreEntry({ rawScore: null, status }, sampleAssessment);
      assert.equal(res.valid, true, `status ${status} with rawScore=null should be valid`);
      assert.deepEqual(res.value, { rawScore: null, status });
    }
  });

  test('T07: rejects NaN, Infinity, negative scores, overflow, wrong types, and numeric rawScore on non-graded statuses', () => {
    const invalidInputs = [
      { rawScore: Number.NaN, status: 'graded' },
      { rawScore: Number.POSITIVE_INFINITY, status: 'graded' },
      { rawScore: Number.NEGATIVE_INFINITY, status: 'graded' },
      { rawScore: -0.01, status: 'graded' },
      { rawScore: -5, status: 'graded' },
      { rawScore: 20.01, status: 'graded' },
      { rawScore: null, status: 'graded' },
      { rawScore: '18', status: 'graded' },
      { rawScore: 0, status: 'missing' },
      { rawScore: 0, status: 'absent' },
      { rawScore: 5, status: 'exempt' },
      { rawScore: 10, status: 'pending' },
      { rawScore: 12, status: 'resubmitted' },
      { rawScore: null, status: 'unknown_status' },
      { rawScore: 10, status: '' },
    ];

    for (const badEntry of invalidInputs) {
      const res = validateScoreEntry(badEntry, sampleAssessment);
      assert.equal(
        res.valid,
        false,
        `expected rejection for ${JSON.stringify(badEntry)}`
      );
      assert.equal(typeof res.error, 'string');
      assert.ok(res.error.length > 0);
    }

    const badAssessment = validateScoreEntry(
      { rawScore: 5, status: 'graded' },
      { rawMax: 0, weightedMax: 5 }
    );
    assert.equal(badAssessment.valid, false);
  });
});

describe('Seam 6A — score-calculator: Cycle 2 (T08 weighted conversion, rounding & dynamic plan)', () => {
  test('T08: converts raw scores to exact weighted scores including 18/20 -> 4.5/5, 0/20 -> 0, and weightedMax=0', () => {
    assert.equal(calculateWeightedScore(18, 20, 5), 4.5);
    assert.equal(calculateWeightedScore(0, 20, 5), 0);
    assert.equal(calculateWeightedScore(20, 20, 5), 5);
    assert.equal(calculateWeightedScore(10, 10, 0), 0);
    assert.equal(calculateWeightedScore(15, 20, 10), 7.5);

    assert.throws(() => calculateWeightedScore(-1, 20, 5));
    assert.throws(() => calculateWeightedScore(21, 20, 5));
    assert.throws(() => calculateWeightedScore(10, 0, 5));
    assert.throws(() => calculateWeightedScore(10, 20, -1));
    assert.throws(() => calculateWeightedScore(Number.NaN, 20, 5));
  });

  test('T08: applies deterministic half-up rounding across IEEE-754 tricky boundaries and display modes', () => {
    // Classic JS IEEE-754 failure cases: 1.005 * 100 === 100.49999999999999
    assert.equal(roundScore(1.005, 'round_half_up_2dp'), 1.01);
    assert.equal(roundScore(79.995, 'round_half_up_2dp'), 80);
    assert.equal(roundScore(79.994, 'round_half_up_2dp'), 79.99);
    assert.equal(roundScore(79.5, 'round_half_up_int'), 80);
    assert.equal(roundScore(79.49, 'round_half_up_int'), 79);
    assert.equal(roundScore(79.4999, 'round_half_up_int'), 79);
    assert.equal(roundScore(0.1 + 0.2, 'none'), 0.3);
    assert.equal(roundScore(79.995, 'display_2dp'), 79.995);
    assert.equal(roundScore(null, 'round_half_up_2dp'), null);

    // Display formatting
    assert.equal(formatScoreDisplay(4.5), '4.5');
    assert.equal(formatScoreDisplay(0), '0');
    assert.equal(formatScoreDisplay(1.005, { decimals: 2 }), '1.01');
    assert.equal(formatScoreDisplay(79.995, { decimals: 2 }), '80');
    assert.equal(formatScoreDisplay(null), '—');
    assert.equal(formatScoreDisplay(Number.NaN), '—');
  });

  test('summarizes dynamic structure plans without hardcoded chapters, excluding archived items', () => {
    const emptyPlan = summarizeStructurePlan([], 100);
    assert.equal(emptyPlan.status, 'empty');
    assert.equal(emptyPlan.plannedTotal, 0);
    assert.equal(emptyPlan.difference, -100);
    assert.equal(emptyPlan.matchesSemesterMax, false);
    assert.equal(emptyPlan.activeCount, 0);

    // Non-standard 2-chapter + course-level exam plan summing to 80 (target 100 -> under)
    const assessments = [
      { id: 'a1', chapterId: 'unit_alpha', category: 'work', rawMax: 10, weightedMax: 15, active: true },
      { id: 'a2', chapterId: 'unit_alpha', category: 'quiz', rawMax: 20, weightedMax: 10, active: true },
      { id: 'a3', chapterId: 'unit_beta', category: 'work', rawMax: 10, weightedMax: 15, active: true },
      { id: 'a4', chapterId: null, category: 'midterm', rawMax: 40, weightedMax: 20, active: true },
      { id: 'a5', chapterId: null, category: 'final', rawMax: 40, weightedMax: 20, active: true },
      { id: 'old_1', chapterId: 'unit_alpha', category: 'work', rawMax: 10, weightedMax: 30, active: false },
    ];

    const underPlan = summarizeStructurePlan(assessments, 100);
    assert.equal(underPlan.status, 'under');
    assert.equal(underPlan.plannedTotal, 80);
    assert.equal(underPlan.difference, -20);
    assert.equal(underPlan.matchesSemesterMax, false);
    assert.equal(underPlan.activeCount, 5);
    assert.equal(underPlan.archivedCount, 1);
    assert.equal(underPlan.archivedWeightedTotal, 30);
    assert.equal(underPlan.byCategory.work, 30);
    assert.equal(underPlan.byCategory.quiz, 10);
    assert.equal(underPlan.byCategory.midterm, 20);
    assert.equal(underPlan.byCategory.final, 20);
    assert.equal(underPlan.byChapter.unit_alpha, 25);
    assert.equal(underPlan.byChapter.unit_beta, 15);
    assert.equal(underPlan.byChapter.__course_exam__, 40);

    // Exact match against non-100 custom semesterMax (80)
    const exactPlan = summarizeStructurePlan(assessments, 80);
    assert.equal(exactPlan.status, 'exact');
    assert.equal(exactPlan.plannedTotal, 80);
    assert.equal(exactPlan.difference, 0);
    assert.equal(exactPlan.matchesSemesterMax, true);

    // Over plan against custom semesterMax (75)
    const overPlan = summarizeStructurePlan(assessments, 75);
    assert.equal(overPlan.status, 'over');
    assert.equal(overPlan.difference, 5);
    assert.equal(overPlan.matchesSemesterMax, false);
  });
});

describe('Seam 6A — score-calculator: Cycle 3 (T07/T08/T18 aggregation, 0 vs null & zero-denominator)', () => {
  const chapters = [
    { id: 'ch_wave', title: 'บทที่ 1 คลื่น (สมมติ)', sortOrder: 1, active: true },
    { id: 'ch_light', title: 'บทที่ 2 แสง (สมมติ)', sortOrder: 2, active: true },
  ];

  const assessments = [
    { id: 'w1', chapterId: 'ch_wave', title: 'งาน 1', category: 'work', rawMax: 10, weightedMax: 5, sortOrder: 1, active: true },
    { id: 'q1', chapterId: 'ch_wave', title: 'สอบย่อย 1', category: 'quiz', rawMax: 20, weightedMax: 5, sortOrder: 2, active: true },
    { id: 'w2', chapterId: 'ch_light', title: 'งาน 2', category: 'work', rawMax: 10, weightedMax: 10, sortOrder: 1, active: true },
    { id: 'q2', chapterId: 'ch_light', title: 'สอบย่อย 2', category: 'quiz', rawMax: 10, weightedMax: 10, sortOrder: 2, active: true },
    { id: 'w3', chapterId: 'ch_light', title: 'งานแก้ 3', category: 'work', rawMax: 10, weightedMax: 10, sortOrder: 3, active: true },
    { id: 'mid', chapterId: null, title: 'กลางภาค', category: 'midterm', rawMax: 40, weightedMax: 20, sortOrder: 1, active: true },
    { id: 'fin', chapterId: null, title: 'ปลายภาค', category: 'final', rawMax: 40, weightedMax: 20, sortOrder: 2, active: true },
    { id: 'arch_w', chapterId: 'ch_wave', title: 'งานที่ปิดใช้งาน', category: 'work', rawMax: 10, weightedMax: 10, sortOrder: 9, active: false },
  ];

  test('T07/T08: distinguishes graded zero from all 5 non-graded statuses and computes chapter/category/total rollups', () => {
    const result = calculateStudentScores({
      chapters,
      assessments,
      semesterMax: 80,
      scoresMap: {
        w1: { rawScore: 0, status: 'graded' },
        q1: { rawScore: 18, status: 'graded' },
        w2: { rawScore: null, status: 'missing' },
        q2: { rawScore: null, status: 'exempt' },
        w3: { rawScore: null, status: 'resubmitted' },
        mid: { rawScore: null, status: 'absent' },
        // fin omitted -> pending
        arch_w: { rawScore: 10, status: 'graded' }, // archived assessment must not inflate active totals
      },
    });

    assert.equal(result.totals.earned, 4.5);
    assert.equal(result.totals.assessedMax, 10);
    assert.equal(result.totals.plannedMax, 80);
    assert.equal(result.totals.semesterMax, 80);
    assert.equal(result.totals.percent, 45);
    assert.equal(result.totals.ratioDisplay, '4.5 / 10');
    assert.equal(result.totals.percentDisplay, '45%');
    assert.deepEqual(result.totals.statusCounts, {
      graded: 2,
      pending: 1,
      missing: 1,
      absent: 1,
      exempt: 1,
      resubmitted: 1,
    });
    assert.equal(result.totals.exemptWeightedMax, 10);
    assert.equal(result.totals.missingWeightedMax, 30);

    // Chapter rollup (dynamic)
    const chWave = result.byChapter.find((c) => c.chapterId === 'ch_wave');
    assert.equal(chWave.earned, 4.5);
    assert.equal(chWave.assessedMax, 10);
    assert.equal(chWave.plannedMax, 10);
    assert.equal(chWave.ratioDisplay, '4.5 / 10');

    const chLight = result.byChapter.find((c) => c.chapterId === 'ch_light');
    assert.equal(chLight.earned, 0);
    assert.equal(chLight.assessedMax, 0);
    assert.equal(chLight.plannedMax, 30);
    assert.equal(chLight.ratioDisplay, '—');

    // Category rollup
    assert.equal(result.byCategory.work.earned, 0);
    assert.equal(result.byCategory.work.assessedMax, 5);
    assert.equal(result.byCategory.quiz.earned, 4.5);
    assert.equal(result.byCategory.quiz.assessedMax, 5);
    assert.equal(result.byCategory.midterm.assessedMax, 0);
  });

  test('T07: graded zero alone yields 0 / 5 (0%) whereas zero assessedMax yields — without divide-by-zero', () => {
    const zeroOnly = calculateStudentScores({
      chapters,
      assessments,
      semesterMax: 80,
      scoresMap: {
        w1: { rawScore: 0, status: 'graded' },
      },
    });
    assert.equal(zeroOnly.totals.earned, 0);
    assert.equal(zeroOnly.totals.assessedMax, 5);
    assert.equal(zeroOnly.totals.percent, 0);
    assert.equal(zeroOnly.totals.ratioDisplay, '0 / 5');
    assert.equal(zeroOnly.totals.percentDisplay, '0%');

    const pendingOnly = calculateStudentScores({
      chapters,
      assessments,
      semesterMax: 80,
      scoresMap: {
        w2: { rawScore: null, status: 'missing' },
        q2: { rawScore: null, status: 'exempt' },
      },
    });
    assert.equal(pendingOnly.totals.earned, 0);
    assert.equal(pendingOnly.totals.assessedMax, 0);
    assert.equal(pendingOnly.totals.percent, null);
    assert.equal(pendingOnly.totals.ratioDisplay, '—');
    assert.equal(pendingOnly.totals.percentDisplay, '—');

    // Graded item with weightedMax === 0 still has assessedMax === 0 -> no NaN percent
    const zeroWeight = calculateStudentScores({
      chapters: [{ id: 'c1', title: 'บทสมมติ', sortOrder: 1, active: true }],
      assessments: [
        { id: 'bonus0', chapterId: 'c1', title: 'สำรวจ', category: 'work', rawMax: 10, weightedMax: 0, sortOrder: 1, active: true },
      ],
      semesterMax: 100,
      scoresMap: {
        bonus0: { rawScore: 10, status: 'graded' },
      },
    });
    assert.equal(zeroWeight.totals.assessedMax, 0);
    assert.equal(zeroWeight.totals.percent, null);
    assert.equal(zeroWeight.totals.ratioDisplay, '—');
  });

  test('T08: sums exact unrounded weighted values before rounding (1/3 + 1/3 + 1/3 = 1, not 0.99)', () => {
    const thirdItems = [
      { id: 't1', chapterId: 'c1', title: 'ข้อ 1', category: 'quiz', rawMax: 3, weightedMax: 1, sortOrder: 1, active: true },
      { id: 't2', chapterId: 'c1', title: 'ข้อ 2', category: 'quiz', rawMax: 3, weightedMax: 1, sortOrder: 2, active: true },
      { id: 't3', chapterId: 'c1', title: 'ข้อ 3', category: 'quiz', rawMax: 3, weightedMax: 1, sortOrder: 3, active: true },
    ];
    const result = calculateStudentScores({
      chapters: [{ id: 'c1', title: 'บท 1', sortOrder: 1, active: true }],
      assessments: thirdItems,
      semesterMax: 3,
      scoresMap: {
        t1: { rawScore: 1, status: 'graded' },
        t2: { rawScore: 1, status: 'graded' },
        t3: { rawScore: 1, status: 'graded' },
      },
    });
    assert.equal(result.totals.earned, 1);
    assert.equal(result.totals.assessedMax, 3);
    assert.equal(result.totals.ratioDisplay, '1 / 3');
    assert.equal(result.totals.percentDisplay, '33.33%');
  });

  test('T18: produces order-independent scoreFingerprint that changes whenever any score, status, or scale changes', () => {
    const base = calculateStudentScores({
      chapters,
      assessments,
      semesterMax: 80,
      scoresMap: {
        q1: { rawScore: 18, status: 'graded' },
        w1: { rawScore: 0, status: 'graded' },
      },
    });
    const reordered = calculateStudentScores({
      chapters,
      assessments: [...assessments].reverse(),
      semesterMax: 80,
      scoresMap: {
        w1: { rawScore: 0, status: 'graded' },
        q1: { rawScore: 18, status: 'graded' },
      },
    });
    assert.equal(base.scoreFingerprint, reordered.scoreFingerprint);
    assert.ok(base.scoreFingerprint.length > 0);

    const scoreEdited = calculateStudentScores({
      chapters,
      assessments,
      semesterMax: 80,
      scoresMap: {
        w1: { rawScore: 0, status: 'graded' },
        q1: { rawScore: 19, status: 'graded' },
      },
    });
    assert.notEqual(base.scoreFingerprint, scoreEdited.scoreFingerprint);

    const scaleEdited = calculateStudentScores({
      chapters,
      assessments: assessments.map((a) => (a.id === 'q1' ? { ...a, weightedMax: 10 } : a)),
      semesterMax: 85,
      scoresMap: {
        w1: { rawScore: 0, status: 'graded' },
        q1: { rawScore: 18, status: 'graded' },
      },
    });
    assert.notEqual(base.scoreFingerprint, scaleEdited.scoreFingerprint);
  });
});
