import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEightBandDraftTemplate,
  buildMigrationDialogViewModel,
  formatWeightedConversionPreview,
  getPlanStatusBadge,
  getPolicyEditorState,
  groupAssessmentsForDisplay,
  simulateGradePreview,
} from '../../src/pages/assessments.js';

describe('Seam 6D — assessments page view-models', () => {
  test('getPlanStatusBadge returns distinct non-color-only Thai badges for empty, under, exact, and over plans', () => {
    const empty = getPlanStatusBadge({ status: 'empty', plannedTotal: 0, semesterMax: 100, difference: -100 });
    assert.equal(empty.variant, 'info');
    assert.ok(empty.label.includes('ยังไม่มีรายการประเมิน'));

    const under = getPlanStatusBadge({ status: 'under', plannedTotal: 80, semesterMax: 100, difference: -20 });
    assert.equal(under.variant, 'warning');
    assert.ok(under.label.includes('20'));

    const exact = getPlanStatusBadge({ status: 'exact', plannedTotal: 80, semesterMax: 80, difference: 0 });
    assert.equal(exact.variant, 'success');
    assert.ok(exact.label.includes('ครบ'));

    const over = getPlanStatusBadge({ status: 'over', plannedTotal: 105, semesterMax: 100, difference: 5 });
    assert.equal(over.variant, 'error');
    assert.ok(over.label.includes('5'));
  });

  test('groupAssessmentsForDisplay groups dynamic chapters by sortOrder, separates course-level exams, and filters archived items', () => {
    const chapters = [
      { id: 'ch_2', title: 'บทที่ 2 แสง', sortOrder: 2, active: true },
      { id: 'ch_1', title: 'บทที่ 1 คลื่น', sortOrder: 1, active: true },
      { id: 'ch_old', title: 'บทเก่า', sortOrder: 3, active: false },
    ];
    const assessments = [
      { id: 'a1', chapterId: 'ch_1', title: 'งาน 1', category: 'work', rawMax: 10, weightedMax: 15, sortOrder: 1, active: true, version: 1 },
      { id: 'a2', chapterId: 'ch_1', title: 'งานเก่า', category: 'work', rawMax: 10, weightedMax: 5, sortOrder: 2, active: false, version: 2 },
      { id: 'a3', chapterId: 'ch_2', title: 'สอบย่อย 2', category: 'quiz', rawMax: 20, weightedMax: 10, sortOrder: 1, active: true, version: 1 },
      { id: 'mid', chapterId: null, title: 'กลางภาค', category: 'midterm', rawMax: 40, weightedMax: 20, sortOrder: 1, active: true, version: 1 },
    ];

    const activeOnly = groupAssessmentsForDisplay({ chapters, assessments, showArchived: false });
    assert.deepEqual(
      activeOnly.map((g) => g.groupKey),
      ['ch_1', 'ch_2', '__course_exam__']
    );
    assert.equal(activeOnly[0].assessments.length, 1);
    assert.equal(activeOnly[0].activeWeightedTotal, 15);
    assert.equal(activeOnly[2].assessments.length, 1);
    assert.equal(activeOnly[2].activeWeightedTotal, 20);

    const withArchived = groupAssessmentsForDisplay({ chapters, assessments, showArchived: true });
    assert.deepEqual(
      withArchived.map((g) => g.groupKey),
      ['ch_1', 'ch_2', 'ch_old', '__course_exam__']
    );
    assert.equal(withArchived[0].assessments.length, 2);
    assert.equal(withArchived[0].activeWeightedTotal, 15);
  });

  test('formatWeightedConversionPreview computes live weighted example including 18/20 -> 4.5/5 and handles invalid inputs safely', () => {
    const sample = formatWeightedConversionPreview('20', '5');
    assert.equal(sample.valid, true);
    assert.equal(sample.sampleRaw, 18);
    assert.equal(sample.sampleWeighted, 4.5);
    assert.ok(sample.text.includes('18'));
    assert.ok(sample.text.includes('4.5'));

    const zeroWeight = formatWeightedConversionPreview('10', '0');
    assert.equal(zeroWeight.valid, true);
    assert.equal(zeroWeight.sampleWeighted, 0);

    const invalid = formatWeightedConversionPreview('0', '5');
    assert.equal(invalid.valid, false);
    assert.equal(invalid.text, '—');
  });

  test('buildEightBandDraftTemplate scales 8-band draft to custom semesterMax without auto-confirming (D014)', () => {
    const std100 = buildEightBandDraftTemplate(100);
    assert.equal(std100.length, 8);
    assert.deepEqual(std100[0], { grade: '4', minScore: 80 });
    assert.deepEqual(std100[7], { grade: '0', minScore: 0 });

    const custom80 = buildEightBandDraftTemplate(80);
    assert.equal(custom80.length, 8);
    assert.deepEqual(custom80[0], { grade: '4', minScore: 64 });
    assert.deepEqual(custom80[1], { grade: '3.5', minScore: 60 });
    assert.deepEqual(custom80[7], { grade: '0', minScore: 0 });
  });

  test('getPolicyEditorState gates confirmation button on exact plannedTotal and valid base band, and tracks unsaved changes', () => {
    const planUnder = { semesterMax: 100, plannedTotal: 80, activeCount: 4, matchesSemesterMax: false };
    const planExact = { semesterMax: 100, plannedTotal: 100, activeCount: 5, matchesSemesterMax: true };
    const draft = {
      bands: [
        { grade: '4', minScore: 80 },
        { grade: '0', minScore: 0 },
      ],
      rounding: 'display_2dp',
      missingPolicy: 'pending_review',
      exemptPolicy: 'exclude_max',
    };

    const blockedState = getPolicyEditorState({
      draftPolicy: draft,
      savedPolicy: null,
      planSummary: planUnder,
    });
    assert.equal(blockedState.canConfirm, false);
    assert.ok(blockedState.confirmationBlockers.length >= 1);
    assert.equal(blockedState.hasUnsavedChanges, true);

    const readyState = getPolicyEditorState({
      draftPolicy: draft,
      savedPolicy: { ...draft, policyVersion: 2, confirmed: true },
      planSummary: planExact,
    });
    assert.equal(readyState.canConfirm, true);
    assert.deepEqual(readyState.confirmationBlockers, []);
    assert.equal(readyState.hasUnsavedChanges, false);
    assert.equal(readyState.statusBadge.variant, 'success');
  });

  test('simulateGradePreview evaluates rounding boundaries (79.5, 79.995, 0) against draft bands safely', () => {
    const bands = buildEightBandDraftTemplate(100);

    const exactMode = simulateGradePreview({
      scoreInput: '79.5',
      draftPolicy: { bands, rounding: 'display_2dp', missingPolicy: 'pending_review', exemptPolicy: 'exclude_max' },
      semesterMax: 100,
    });
    assert.equal(exactMode.valid, true);
    assert.equal(exactMode.effectiveScore, 79.5);
    assert.equal(exactMode.grade, '3.5');

    const intMode = simulateGradePreview({
      scoreInput: '79.5',
      draftPolicy: { bands, rounding: 'round_half_up_int', missingPolicy: 'pending_review', exemptPolicy: 'exclude_max' },
      semesterMax: 100,
    });
    assert.equal(intMode.valid, true);
    assert.equal(intMode.effectiveScore, 80);
    assert.equal(intMode.grade, '4');

    const twoDpMode = simulateGradePreview({
      scoreInput: '79.995',
      draftPolicy: { bands, rounding: 'round_half_up_2dp', missingPolicy: 'pending_review', exemptPolicy: 'exclude_max' },
      semesterMax: 100,
    });
    assert.equal(twoDpMode.valid, true);
    assert.equal(twoDpMode.effectiveScore, 80);
    assert.equal(twoDpMode.grade, '4');

    const zeroSim = simulateGradePreview({
      scoreInput: '0',
      draftPolicy: { bands, rounding: 'display_2dp', missingPolicy: 'pending_review', exemptPolicy: 'exclude_max' },
      semesterMax: 100,
    });
    assert.equal(zeroSim.valid, true);
    assert.equal(zeroSim.grade, '0');

    const overflow = simulateGradePreview({
      scoreInput: '105',
      draftPolicy: { bands, rounding: 'display_2dp', missingPolicy: 'pending_review', exemptPolicy: 'exclude_max' },
      semesterMax: 100,
    });
    assert.equal(overflow.valid, false);
  });

  test('buildMigrationDialogViewModel blocks incompatible rawMax shrink and requires checkbox confirmation when safe', () => {
    const blocked = buildMigrationDialogViewModel({
      assessmentId: 'ch01_quiz01',
      canMigrate: false,
      affectedDraftCount: 2,
      affectedPublishedCount: 1,
      isPublishedInStructure: true,
      maxRecordedRawScore: 18,
      incompatibleScoreCount: 1,
      oldRawMax: 20,
      newRawMax: 15,
      oldWeightedMax: 5,
      newWeightedMax: 10,
      sampleConversions: [],
    });
    assert.equal(blocked.canProceed, false);
    assert.equal(blocked.severity, 'error');
    assert.ok(blocked.summary.includes('18'));

    const safe = buildMigrationDialogViewModel({
      assessmentId: 'ch01_quiz01',
      canMigrate: true,
      affectedDraftCount: 2,
      affectedPublishedCount: 1,
      isPublishedInStructure: true,
      maxRecordedRawScore: 18,
      incompatibleScoreCount: 0,
      oldRawMax: 20,
      newRawMax: 20,
      oldWeightedMax: 5,
      newWeightedMax: 10,
      sampleConversions: [{ sampleRaw: 18, oldWeighted: 4.5, newWeighted: 9 }],
    });
    assert.equal(safe.canProceed, true);
    assert.equal(safe.severity, 'warning');
    assert.equal(safe.sampleConversions.length, 1);
  });
});
