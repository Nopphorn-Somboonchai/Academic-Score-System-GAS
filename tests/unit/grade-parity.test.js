// The teacher's grade panel previews grades with the ported calculator (src/utils), while the server
// confirms grades with gas/domain.js. Both must agree on every synthetic case, or a teacher could see
// "ready" for a grade the server refuses (GRADE_NOT_READY) or a different grade than the one stored.
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { calculateGrade, summarize } from '../../gas/domain.js';
import { calculateStudentScores } from '../../src/utils/score-calculator.js';
import { evaluateFinalGrade } from '../../src/utils/grade-calculator.js';

function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const BANDS = [
  { grade: '4', minScore: 80 },
  { grade: '3.5', minScore: 75 },
  { grade: '3', minScore: 70 },
  { grade: '2.5', minScore: 65 },
  { grade: '2', minScore: 60 },
  { grade: '1.5', minScore: 55 },
  { grade: '1', minScore: 50 },
  { grade: '0', minScore: 0 },
];
const ROUNDING = ['none', 'display_2dp', 'round_half_up_2dp', 'round_half_up_int'];
const MISSING = ['pending_review', 'block_final_grade', 'zero_at_final'];
const EXEMPT = ['exclude_max', 'scale_to_semester_max'];

function buildCase(random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const courseId = 'course1';
  const semesterMax = 100;
  const chapters = [
    { id: 'ch1', courseId, title: 'บทที่ 1', sortOrder: 1, active: true },
    { id: 'ch2', courseId, title: 'บทที่ 2', sortOrder: 2, active: true },
  ];
  // Weighted maxima usually sum to semesterMax; one case in five does not (grade must stay blocked).
  const plan = random() < 0.8 ? [20, 20, 10, 20, 30] : [20, 20, 10, 20, 25];
  const categories = ['work', 'quiz', 'work', 'midterm', 'final'];
  const assessments = plan.map((weightedMax, index) => {
    const category = categories[index];
    return {
      id: `a${index + 1}`,
      courseId,
      chapterId: category === 'midterm' || category === 'final' ? null : index < 2 ? 'ch1' : 'ch2',
      title: `รายการ ${index + 1}`,
      category,
      rawMax: pick([10, 15, 20, 25, 40]),
      weightedMax,
      sortOrder: index + 1,
      active: true,
    };
  });
  const statusPool = ['graded', 'graded', 'graded', 'graded', 'graded', 'missing', 'absent', 'exempt', 'pending'];
  const scores = assessments.map((assessment) => {
    const status = random() < 0.55 ? 'graded' : pick(statusPool);
    const rawScore = status === 'graded' ? Math.round(random() * assessment.rawMax * 4) / 4 : null;
    return { studentId: '10001', assessmentId: assessment.id, status, rawScore };
  });
  const policy = {
    rounding: pick(ROUNDING),
    missingPolicy: pick(MISSING),
    exemptPolicy: pick(EXEMPT),
    bands: BANDS,
    confirmed: true,
  };
  return { courseId, semesterMax, chapters, assessments, scores, policy };
}

function serverGrade(c) {
  const db = {
    Assessments: c.assessments,
    Scores: c.scores.map((row) => ({ id: `${row.studentId}:${row.assessmentId}`, ...row, version: 1 })),
  };
  const summary = summarize(db, { id: '10001' }, c.courseId);
  return calculateGrade(summary, { semesterMax: c.semesterMax }, c.policy);
}

function clientGrade(c) {
  const scoresMap = Object.fromEntries(
    c.scores.map((row) => [row.assessmentId, { status: row.status, rawScore: row.rawScore }])
  );
  const scoreSummary = calculateStudentScores({
    assessments: c.assessments,
    chapters: c.chapters,
    scoresMap,
    semesterMax: c.semesterMax,
  });
  return evaluateFinalGrade({ scoreSummary, policy: { ...c.policy, policyVersion: 1 }, semesterMax: c.semesterMax });
}

describe('grade parity: frontend preview vs server confirmation', () => {
  test('2,000 seeded synthetic students give the same readiness, grade and effective score on both sides', () => {
    const random = createRandom(20261211);
    let computed = 0;
    for (let index = 0; index < 2000; index += 1) {
      const c = buildCase(random);
      const server = serverGrade(c);
      const client = clientGrade(c);
      const label = `case ${index}: ${JSON.stringify({ policy: c.policy, scores: c.scores })}`;
      if (server === null) {
        assert.notEqual(client.status, 'computed', `server blocks but client computes ${client.grade} — ${label}`);
        continue;
      }
      computed += 1;
      assert.equal(client.status, 'computed', `server grades ${server.grade} but client says ${client.status} — ${label}`);
      assert.equal(client.grade, server.grade, label);
      assert.ok(Math.abs(client.effectiveScore - server.effectiveScore) < 1e-9, label);
    }
    assert.ok(computed > 200, `expected a meaningful number of gradable cases, got ${computed}`);
  });

  test('an unconfirmed policy blocks the grade on both sides', () => {
    const c = buildCase(createRandom(7));
    c.policy = { ...c.policy, confirmed: false };
    assert.equal(serverGrade(c), null);
    assert.equal(clientGrade(c).status, 'unconfirmed_policy');
  });
});
