import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCourseReport } from '../../src/utils/report-analytics.js';

function createReportFixture() {
  const course = {
    id: 'physics6_2569_2',
    title: 'ฟิสิกส์ 6',
    subjectCode: 'ว33202',
    academicYear: 2569,
    term: 2,
    semesterMax: 100,
    structureVersion: 1,
  };

  const classrooms = [
    { id: 'm6_1', name: 'ม.6/1', sortOrder: 1, active: true },
    { id: 'm6_2', name: 'ม.6/2', sortOrder: 2, active: true },
  ];

  const chapters = [{ id: 'ch01', title: 'บทที่ 1 ไฟฟ้าสถิต', sortOrder: 1, active: true }];

  const assessments = [
    {
      id: 'ch01_work01',
      chapterId: 'ch01',
      title: 'งาน 1',
      category: 'work',
      rawMax: 10,
      weightedMax: 50,
      sortOrder: 1,
      active: true,
      version: 1,
    },
    {
      id: 'final',
      chapterId: null,
      title: 'ปลายภาค',
      category: 'final',
      rawMax: 50,
      weightedMax: 50,
      sortOrder: 1,
      active: true,
      version: 1,
    },
  ];

  const gradingPolicy = {
    policyVersion: 1,
    bands: [
      { grade: '4', minScore: 80 },
      { grade: '3', minScore: 70 },
      { grade: '2', minScore: 60 },
      { grade: '1', minScore: 50 },
      { grade: '0', minScore: 0 },
    ],
    rounding: 'round_half_up_2dp',
    missingPolicy: 'pending_review',
    exemptPolicy: 'exclude_max',
    confirmed: true,
  };

  const students = [
    { studentId: '00101', fullName: 'นักเรียน 01', classroomId: 'm6_1', number: 1, active: true },
    { studentId: '00102', fullName: 'นักเรียน 02', classroomId: 'm6_1', number: 2, active: true },
    { studentId: '00103', fullName: 'นักเรียน 03', classroomId: 'm6_1', number: 3, active: true },
    { studentId: '00201', fullName: 'นักเรียน 04', classroomId: 'm6_2', number: 1, active: true },
  ];

  // Draft scores:
  // 00101: work 10/10 (50) + final 40/50 (40) => total 90 -> grade "4"
  // 00102: work 0/10 (0, graded!) + final absent (null) => total 0 (assessed!) -> grade pending_review (null)
  // 00103: work missing (null) + final exempt (null) => 0 graded items -> unassessed (NOT counted as 0 in mean!)
  // 00201: no draft doc at all -> unassessed (m6_2 assessedStudents = 0 -> mean = null, no divide-by-zero!)
  const draftsByStudentId = {
    '00101': {
      studentId: '00101',
      classroomId: 'm6_1',
      version: 1,
      scores: {
        ch01_work01: { rawScore: 10, status: 'graded' },
        final: { rawScore: 40, status: 'graded' },
      },
    },
    '00102': {
      studentId: '00102',
      classroomId: 'm6_1',
      version: 1,
      scores: {
        ch01_work01: { rawScore: 0, status: 'graded' },
        final: { rawScore: null, status: 'absent' },
      },
    },
    '00103': {
      studentId: '00103',
      classroomId: 'm6_1',
      version: 1,
      scores: {
        ch01_work01: { rawScore: null, status: 'missing' },
        final: { rawScore: null, status: 'exempt' },
      },
    },
  };

  return { course, classrooms, chapters, assessments, gradingPolicy, students, draftsByStudentId };
}

describe('Seam 10A — report-analytics pure engine', () => {
  test('computes explicit denominators including graded 0, excluding non-graded statuses, and avoiding divide-by-zero', () => {
    const fx = createReportFixture();
    const report = buildCourseReport({
      ...fx,
      scoresByStudentId: fx.draftsByStudentId,
      source: 'draft',
      selectedClassroomIds: ['m6_1', 'm6_2'],
    });

    // Overall: 4 active students, ONLY 2 assessed (00101=90, 00102=0). Mean = (90+0)/2 = 45, NOT 90/4 = 22.5!
    assert.equal(report.overall.totalStudents, 4);
    assert.equal(report.overall.assessedStudents, 2);
    assert.equal(report.overall.unassessedStudents, 2);
    assert.equal(report.overall.mean, 45);
    assert.equal(report.overall.median, 45);
    assert.equal(report.overall.min, 0);
    assert.equal(report.overall.max, 90);
    assert.ok(report.overall.denominatorNote.includes('2 / 4'));

    // Per-classroom: m6_1 has 2/3 assessed (mean 45); m6_2 has 0/1 assessed (mean null, no NaN!)
    assert.equal(report.classroomRows.length, 2);
    assert.equal(report.classroomRows[0].classroomId, 'm6_1');
    assert.equal(report.classroomRows[0].assessedStudents, 2);
    assert.equal(report.classroomRows[0].mean, 45);
    assert.equal(report.classroomRows[0].missingCells, 1);
    assert.equal(report.classroomRows[0].absentCells, 1);
    assert.equal(report.classroomRows[0].exemptCells, 1);

    assert.equal(report.classroomRows[1].classroomId, 'm6_2');
    assert.equal(report.classroomRows[1].assessedStudents, 0);
    assert.strictEqual(report.classroomRows[1].mean, null);
    assert.strictEqual(report.classroomRows[1].min, null);
    assert.strictEqual(report.classroomRows[1].max, null);

    // Per-assessment: ch01_work01 has 2 graded (10 & 0 -> meanRaw 5, meanWeighted 25), 1 missing, 1 pending
    const workRow = report.assessmentRows.find((a) => a.assessmentId === 'ch01_work01');
    assert.equal(workRow.gradedCount, 2);
    assert.equal(workRow.missingCount, 1);
    assert.equal(workRow.pendingCount, 1);
    assert.equal(workRow.meanRaw, 5);
    assert.equal(workRow.meanWeighted, 25);

    // Chart datasets match table values 1:1
    assert.deepEqual(report.charts.classroomMean.labels, ['ม.6/1', 'ม.6/2']);
    assert.deepEqual(report.charts.classroomMean.values, [45, null]);
  });

  test('FR-08 & T18: gates grade distribution strictly on confirmed policy & exact plan, never showing unconfirmed or stale grades', () => {
    const fx = createReportFixture();

    // Confirmed + exact plan (50 + 50 = 100): 00101 gets grade "4", 00102/00103/00201 are pending/unassessed
    const confirmedReport = buildCourseReport({
      ...fx,
      scoresByStudentId: fx.draftsByStudentId,
      source: 'draft',
      selectedClassroomIds: ['m6_1', 'm6_2'],
    });
    assert.equal(confirmedReport.gradeSummary.allowed, true);
    assert.equal(confirmedReport.gradeSummary.evaluatedCount, 1);
    assert.equal(confirmedReport.gradeSummary.pendingOrBlockedCount, 3);
    const band4 = confirmedReport.gradeSummary.bands.find((b) => b.grade === '4');
    assert.equal(band4.count, 1);
    assert.equal(confirmedReport.charts.gradeDistribution.labels[0], '4');
    assert.equal(confirmedReport.charts.gradeDistribution.values[0], 1);

    // Unconfirmed policy: grade distribution MUST be locked
    const unconfirmedReport = buildCourseReport({
      ...fx,
      gradingPolicy: { ...fx.gradingPolicy, confirmed: false },
      scoresByStudentId: fx.draftsByStudentId,
      source: 'draft',
      selectedClassroomIds: ['m6_1'],
    });
    assert.equal(unconfirmedReport.gradeSummary.allowed, false);
    assert.equal(unconfirmedReport.gradeSummary.evaluatedCount, 0);
    assert.deepEqual(unconfirmedReport.charts.gradeDistribution.values, []);

    // Published mode with stale finalGrade snapshot (structureVersion mismatch) -> suppressed (T18)
    const stalePublishedReport = buildCourseReport({
      ...fx,
      publishedStructure: {
        courseTitle: 'ฟิสิกส์ 6',
        term: 2,
        academicYear: 2569,
        semesterMax: 100,
        version: 2,
        chapters: { ch01: { title: 'บทที่ 1 ไฟฟ้าสถิต', sortOrder: 1 } },
        assessments: {
          ch01_work01: { chapterId: 'ch01', title: 'งาน 1', category: 'work', rawMax: 10, weightedMax: 50, sortOrder: 1 },
          final: { chapterId: null, title: 'ปลายภาค', category: 'final', rawMax: 50, weightedMax: 50, sortOrder: 1 },
        },
      },
      scoresByStudentId: {
        '00101': {
          studentId: '00101',
          classroomId: 'm6_1',
          version: 1,
          sourceDraftVersion: 1,
          structureVersion: 1,
          scores: {
            ch01_work01: { rawScore: 10, status: 'graded' },
            final: { rawScore: 40, status: 'graded' },
          },
          finalGrade: {
            grade: '4',
            effectiveScore: 90,
            effectiveMax: 100,
            policyVersion: 1,
            structureVersion: 1, // stale vs publishedStructure.version === 2!
            sourceDraftVersion: 1,
            scoreFingerprint: 'fp_stale',
            confirmedAt: '2026-11-28T00:00:00.000Z',
          },
        },
      },
      source: 'published',
      selectedClassroomIds: ['m6_1'],
    });
    assert.equal(stalePublishedReport.gradeSummary.evaluatedCount, 0, 'T18 stale published finalGrade must not be counted');
  });
});
