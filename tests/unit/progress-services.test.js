import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { PROGRESS_MODE } from '../../src/utils/progress-constants.js';
import { createAssessmentService } from '../../src/services/assessment-service.js';
import { createScoreService } from '../../src/services/score-service.js';
import { createExportService } from '../../src/services/export-service.js';
import { createBackupService } from '../../src/services/backup-service.js';

function assertMonotonicPercent(events) {
  let prev = -1;
  for (const ev of events) {
    if (ev.percent === null) continue;
    assert.equal(Number.isFinite(ev.percent), true, `percent must be finite: ${ev.percent}`);
    assert.ok(ev.percent >= 0 && ev.percent <= 100, `percent out of bounds: ${ev.percent}`);
    assert.ok(ev.percent >= prev, `percent regressed from ${prev} to ${ev.percent}`);
    prev = ev.percent;
  }
}

function assertNoPiiInEvents(events, forbiddenStrings = []) {
  const serialized = JSON.stringify(events);
  for (const secret of forbiddenStrings) {
    assert.equal(serialized.includes(secret), false, `PII leaked into progress payload: ${secret}`);
  }
}

// GAS port: roster import runs as `roster.import` batches against the server (not store
// transactions), so its progress is verified end to end in tests/e2e (synthetic local API).

describe('UI13 Seam U2-B — assessment-service onProgress hooks', () => {
  function createMockAssessmentStore({ missingCourse = false } = {}) {
    const readCounts = { total: 0 };
    const count = (val) => {
      readCounts.total += 1;
      return Promise.resolve(val);
    };
    return {
      readCounts,
      getCourse: () =>
        count(
          missingCourse
            ? null
            : { id: 'physics6_demo', title: 'ฟิสิกส์ 6', semesterMax: 100, structureVersion: 1, teacherUid: 'teacher_a' }
        ),
      listChapters: () => count([{ id: 'ch01', title: 'บทที่ 1', sortOrder: 1, active: true }]),
      listAssessments: () =>
        count([
          {
            id: 'ch01_w1',
            chapterId: 'ch01',
            title: 'งาน 1',
            category: 'work',
            rawMax: 20,
            weightedMax: 10,
            sortOrder: 1,
            active: true,
            version: 1,
          },
        ]),
      getGradingPolicy: () => count(null),
      listScoreDrafts: () => count([{ studentId: '00101', scores: { ch01_w1: { rawScore: 15, status: 'graded' } } }]),
      listPublishedScores: () => count([]),
      getPublishedStructure: () => count(null),
    };
  }

  test('getCourseStructureAndPolicy emits monotonic 0/4..4/4 progress with zero extra reads and never emits 100% when course is missing', async () => {
    const store = createMockAssessmentStore();
    const service = createAssessmentService({ storeClient: store, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const events = [];

    const data = await service.getCourseStructureAndPolicy({ onProgress: (ev) => events.push(ev) });
    assert.equal(data.course.id, 'physics6_demo');
    assert.equal(store.readCounts.total, 4);
    assert.equal(events[0].completed, 0);
    assert.equal(events[0].total, 4);
    assert.equal(events[0].percent, 0);
    assert.equal(events[events.length - 1].completed, 4);
    assert.equal(events[events.length - 1].total, 4);
    assert.equal(events[events.length - 1].percent, 100);
    assert.equal(events[events.length - 1].finalized, true);
    assertMonotonicPercent(events);

    // Missing course must NEVER emit 100% or finalized: true
    const missingStore = createMockAssessmentStore({ missingCourse: true });
    const missingSvc = createAssessmentService({ storeClient: missingStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const missingEvents = [];
    await assert.rejects(
      () => missingSvc.getCourseStructureAndPolicy({ onProgress: (ev) => missingEvents.push(ev) }),
      (err) => err.code === 'assessment/course-not-found'
    );
    assert.equal(missingEvents.some((e) => e.percent === 100 || e.finalized === true), false);

    // Omitted options stays 100% backward-compatible with identical read count
    const plainStore = createMockAssessmentStore();
    const plainSvc = createAssessmentService({ storeClient: plainStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const plainData = await plainSvc.getCourseStructureAndPolicy();
    assert.deepEqual(data, plainData);
    assert.equal(plainStore.readCounts.total, 4);
  });

  test('inspectAssessmentScaleImpact emits monotonic 0/4..4/4 progress and isolates throwing callbacks', async () => {
    const store = createMockAssessmentStore();
    const service = createAssessmentService({ storeClient: store, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const events = [];

    const impact = await service.inspectAssessmentScaleImpact('ch01_w1', {
      rawMax: 25,
      weightedMax: 15,
      onProgress: (ev) => events.push(ev),
    });

    assert.equal(impact.scaleChanged, true);
    assert.equal(impact.affectedDraftCount, 1);
    assert.equal(store.readCounts.total, 4);
    assert.equal(events[0].completed, 0);
    assert.equal(events[0].total, 4);
    assert.equal(events[events.length - 1].completed, 4);
    assert.equal(events[events.length - 1].percent, 100);
    assert.equal(events[events.length - 1].finalized, true);
    assertMonotonicPercent(events);

    // Throwing callback must not break return value
    const impactThrow = await service.inspectAssessmentScaleImpact('ch01_w1', {
      rawMax: 25,
      weightedMax: 15,
      onProgress() {
        throw new Error('observer error');
      },
    });
    assert.deepEqual(impact, impactThrow);
  });
});

describe('UI13 Seam U2-C — score-service (Zone W Workbench) onProgress hooks', () => {
  function createMockScoreStore({ activeRooms = true, missingCourse = false, seedDrafts = {}, failOnTx = null } = {}) {
    const readCounts = { total: 0, roomCalls: 0 };
    const scoreDrafts = new Map(Object.entries(seedDrafts).map(([k, v]) => [k, structuredClone(v)]));
    const audits = [];
    let txCalls = 0;
    let inTransaction = false;

    const students = Array.from({ length: 40 }, (_, i) => ({
      studentId: `00${String(101 + i)}`,
      fullName: `นักเรียนลับ ${i + 1}`,
      classroomId: 'm6_1',
      number: i + 1,
      active: true,
    }));

    return {
      readCounts,
      scoreDrafts,
      audits,
      getTxCalls: () => txCalls,
      isInTransaction: () => inTransaction,
      async getCourse() {
        readCounts.total += 1;
        return missingCourse
          ? null
          : { id: 'physics6_demo', title: 'ฟิสิกส์ 6', semesterMax: 100, structureVersion: 1, teacherUid: 'teacher_a' };
      },
      async listClassrooms() {
        readCounts.total += 1;
        return activeRooms ? [{ id: 'm6_1', name: 'ม.6/1', sortOrder: 1, active: true }] : [];
      },
      async listChapters() {
        readCounts.total += 1;
        return [{ id: 'ch01', title: 'บทที่ 1', sortOrder: 1, active: true }];
      },
      async listAssessments() {
        readCounts.total += 1;
        return [
          {
            id: 'ch01_w1',
            chapterId: 'ch01',
            title: 'งาน 1',
            category: 'work',
            rawMax: 20,
            weightedMax: 10,
            sortOrder: 1,
            active: true,
            version: 1,
          },
        ];
      },
      async getGradingPolicy() {
        readCounts.total += 1;
        return null;
      },
      async listStudentsByClassroom() {
        readCounts.total += 1;
        readCounts.roomCalls += 1;
        return students.map((s) => ({ ...s }));
      },
      async listScoreDraftsByClassroom() {
        readCounts.total += 1;
        readCounts.roomCalls += 1;
        return [...scoreDrafts.values()].map((d) => structuredClone(d));
      },
      async runTransaction(fn) {
        txCalls += 1;
        if (failOnTx === txCalls) {
          const err = new Error('Simulated network drop');
          err.code = 'unavailable';
          throw err;
        }
        inTransaction = true;
        const pendingDrafts = new Map();
        const pendingAudits = [];
        try {
          const tx = {
            async getScoreDraft(_cid, sid) {
              const row = scoreDrafts.get(sid);
              return row ? structuredClone(row) : null;
            },
            setScoreDraft(_cid, sid, data) {
              pendingDrafts.set(sid, structuredClone(data));
            },
            createAuditLog(_cid, logId, data) {
              pendingAudits.push({ id: logId, ...structuredClone(data) });
            },
          };
          const out = await fn(tx);
          for (const [sid, draft] of pendingDrafts) scoreDrafts.set(sid, draft);
          audits.push(...pendingAudits);
          return out;
        } finally {
          inTransaction = false;
        }
      },
    };
  }

  function makeSaveRows(count, expectedVersion = 0) {
    return Array.from({ length: count }, (_, i) => ({
      studentId: `00${String(101 + i)}`,
      classroomId: 'm6_1',
      expectedVersion,
      scorePatches: {
        ch01_w1: { rawScore: 18, status: 'graded', publicNote: '', privateNote: '' },
      },
    }));
  }

  test('loadRoomScoreSheet tracks 2-phase 7 reads monotonically (and 5-read fallback when no active classrooms)', async () => {
    const store = createMockScoreStore();
    const service = createScoreService({ storeClient: store, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const events = [];

    const sheet = await service.loadRoomScoreSheet({ classroomId: 'm6_1', onProgress: (ev) => events.push(ev) });
    assert.equal(sheet.students.length, 40);
    assert.equal(store.readCounts.total, 7);
    assert.equal(events[0].completed, 0);
    assert.equal(events[0].total, 7);
    assert.equal(events[events.length - 1].completed, 7);
    assert.equal(events[events.length - 1].total, 7);
    assert.equal(events[events.length - 1].percent, 100);
    assert.equal(events[events.length - 1].finalized, true);
    assertMonotonicPercent(events);

    // 0 active rooms fallback (5 reads, skips room queries, still ends cleanly at 100%)
    const emptyRoomStore = createMockScoreStore({ activeRooms: false });
    const emptyRoomSvc = createScoreService({ storeClient: emptyRoomStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const emptyEvents = [];
    const emptySheet = await emptyRoomSvc.loadRoomScoreSheet({ onProgress: (ev) => emptyEvents.push(ev) });
    assert.equal(emptySheet.selectedClassroomId, null);
    assert.equal(emptyRoomStore.readCounts.total, 5);
    assert.equal(emptyRoomStore.readCounts.roomCalls, 0);
    assert.equal(emptyEvents[emptyEvents.length - 1].percent, 100);
    assert.equal(emptyEvents[emptyEvents.length - 1].finalized, true);
    assertMonotonicPercent(emptyEvents);

    // Missing course never emits 100%
    const missingStore = createMockScoreStore({ missingCourse: true });
    const missingSvc = createScoreService({ storeClient: missingStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const missingEvents = [];
    await assert.rejects(
      () => missingSvc.loadRoomScoreSheet({ onProgress: (ev) => missingEvents.push(ev) }),
      (err) => err.code === 'score/course-not-found'
    );
    assert.equal(missingEvents.some((e) => e.percent === 100 || e.finalized === true), false);
  });

  test('saveScoreDrafts emits honest committed-batch progress strictly after each transaction, handles T09 conflicts and network errors without false 100%, and isolates callback errors', async () => {
    const assessments = [
      { id: 'ch01_w1', chapterId: 'ch01', title: 'งาน 1', category: 'work', rawMax: 20, weightedMax: 10, active: true, version: 1 },
    ];

    // 1. Happy path: 40 rows in 2x20 chunks
    const store = createMockScoreStore();
    const service = createScoreService({ storeClient: store, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const events = [];
    const saved = await service.saveScoreDrafts({
      classroomId: 'm6_1',
      rows: makeSaveRows(40, 0),
      assessmentsById: assessments,
      chunkSize: 20,
      onProgress(ev) {
        assert.equal(store.isInTransaction(), false, 'onProgress must never fire inside runTransaction');
        events.push(ev);
      },
    });
    assert.equal(saved.ok, true);
    assert.equal(saved.savedCount, 40);
    assert.deepEqual(
      events.map((e) => [e.mode, e.completed, e.total, e.percent, e.completedBatches, e.totalBatches, e.finalized]),
      [
        [PROGRESS_MODE.COMMITTED_BATCH, 0, 40, 0, 0, 2, false],
        [PROGRESS_MODE.COMMITTED_BATCH, 20, 40, 50, 1, 2, false],
        [PROGRESS_MODE.COMMITTED_BATCH, 40, 40, 100, 2, 2, true],
      ]
    );
    assertNoPiiInEvents(events, ['นักเรียนลับ']);

    // 2. T09 version conflict on chunk 1 of 2: must NEVER report 100% or finalized: true
    const conflictStore = createMockScoreStore({
      seedDrafts: {
        '00101': { studentId: '00101', classroomId: 'm6_1', version: 2, scores: {} },
      },
    });
    const conflictSvc = createScoreService({ storeClient: conflictStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const conflictEvents = [];
    const conflictRes = await conflictSvc.saveScoreDrafts({
      classroomId: 'm6_1',
      rows: makeSaveRows(40, 0),
      assessmentsById: assessments,
      chunkSize: 20,
      onProgress: (ev) => conflictEvents.push(ev),
    });
    assert.equal(conflictRes.ok, false);
    assert.equal(conflictRes.status, 'partial_conflict');
    assert.equal(conflictRes.savedCount, 20);
    assertMonotonicPercent(conflictEvents);
    assert.equal(conflictEvents.some((e) => e.percent === 100 || e.finalized === true), false);
    const lastConflict = conflictEvents[conflictEvents.length - 1];
    assert.equal(lastConflict.completed, 20);
    assert.equal(lastConflict.failedItems, 20);
    assert.equal(lastConflict.percent, 50);
    assert.equal(lastConflict.finalized, false);

    // 3. Network drop on chunk 2: honest partial failure + preserves partialResult
    const dropStore = createMockScoreStore({ failOnTx: 2 });
    const dropSvc = createScoreService({ storeClient: dropStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const dropEvents = [];
    await assert.rejects(
      () =>
        dropSvc.saveScoreDrafts({
          classroomId: 'm6_1',
          rows: makeSaveRows(40, 0),
          assessmentsById: assessments,
          chunkSize: 20,
          onProgress: (ev) => dropEvents.push(ev),
        }),
      (err) => {
        assert.equal(err.code, 'unavailable');
        assert.equal(err.partialResult.savedCount, 20);
        return true;
      }
    );
    assert.equal(dropEvents.some((e) => e.percent === 100 || e.finalized === true), false);
    assert.equal(dropEvents[dropEvents.length - 1].completed, 20);
    assert.equal(dropEvents[dropEvents.length - 1].failedItems, 20);

    // 4. Throwing callback isolated & backward-compatible when omitted
    const throwStore = createMockScoreStore();
    const throwSvc = createScoreService({ storeClient: throwStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    let cbHits = 0;
    const throwRes = await throwSvc.saveScoreDrafts({
      classroomId: 'm6_1',
      rows: makeSaveRows(25, 0),
      assessmentsById: assessments,
      chunkSize: 20,
      onProgress() {
        cbHits += 1;
        throw new Error('progress UI failure');
      },
    });
    assert.ok(cbHits >= 3);
    assert.equal(throwRes.ok, true);
    assert.equal(throwRes.savedCount, 25);
  });
});

describe('UI13 Seam U2-E — export-service onProgress hooks', () => {
  function createMockExportStore() {
    const readCounts = { total: 0 };
    const hit = (val) => {
      readCounts.total += 1;
      return Promise.resolve(val);
    };
    return {
      readCounts,
      getCourse: () => hit({ id: 'physics6_demo', title: 'ฟิสิกส์ 6', semesterMax: 100, teacherUid: 'teacher_a' }),
      listClassrooms: () => hit([{ id: 'm6_1', name: 'ม.6/1', sortOrder: 1, active: true }]),
      listChapters: () => hit([{ id: 'ch01', title: 'บทที่ 1', sortOrder: 1, active: true }]),
      listAssessments: () => hit([]),
      getGradingPolicy: () => hit(null),
      listStudents: () => hit([]),
      listExportPresets: () => hit([]),
      getPublishedStructure: () => hit(null),
      listPublishedScores: () => hit([]),
      listScoreDrafts: () => hit([]),
    };
  }

  test('loadExportWorkspace tracks 9 reads (published) and 8 reads (draft) monotonically with zero extra reads', async () => {
    const pubStore = createMockExportStore();
    const pubSvc = createExportService({ storeClient: pubStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const pubEvents = [];
    const pubWs = await pubSvc.loadExportWorkspace({ source: 'published', onProgress: (ev) => pubEvents.push(ev) });
    assert.equal(pubWs.source, 'published');
    assert.equal(pubStore.readCounts.total, 9);
    assert.equal(pubEvents[0].total, 9);
    assert.equal(pubEvents[pubEvents.length - 1].completed, 9);
    assert.equal(pubEvents[pubEvents.length - 1].percent, 100);
    assert.equal(pubEvents[pubEvents.length - 1].finalized, true);
    assertMonotonicPercent(pubEvents);

    const draftStore = createMockExportStore();
    const draftSvc = createExportService({ storeClient: draftStore, courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    const draftEvents = [];
    const draftWs = await draftSvc.loadExportWorkspace({ source: 'draft', onProgress: (ev) => draftEvents.push(ev) });
    assert.equal(draftWs.source, 'draft');
    assert.equal(draftStore.readCounts.total, 8);
    assert.equal(draftEvents[0].total, 8);
    assert.equal(draftEvents[draftEvents.length - 1].completed, 8);
    assert.equal(draftEvents[draftEvents.length - 1].percent, 100);
    assert.equal(draftEvents[draftEvents.length - 1].finalized, true);
    assertMonotonicPercent(draftEvents);
  });

  test('loadScoreSource preserves positional string signature while reporting progress and isolating throwing callbacks', async () => {
    const store = createMockExportStore();
    const svc = createExportService({ storeClient: store, courseId: 'physics6_demo', teacherUid: 'teacher_a' });

    // Positional call without 2nd arg (backward compatibility)
    const plainDraft = await svc.loadScoreSource('draft');
    assert.equal(plainDraft.source, 'draft');
    assert.equal(store.readCounts.total, 1);

    // Published with onProgress (2 reads)
    const pubEvents = [];
    const pub = await svc.loadScoreSource('published', { onProgress: (ev) => pubEvents.push(ev) });
    assert.equal(pub.source, 'published');
    assert.equal(pubEvents[0].total, 2);
    assert.equal(pubEvents[pubEvents.length - 1].completed, 2);
    assert.equal(pubEvents[pubEvents.length - 1].percent, 100);
    assert.equal(pubEvents[pubEvents.length - 1].finalized, true);
    assertMonotonicPercent(pubEvents);

    // Draft with throwing onProgress
    let cbHits = 0;
    const draft = await svc.loadScoreSource('draft', {
      onProgress() {
        cbHits += 1;
        throw new Error('export cb boom');
      },
    });
    assert.ok(cbHits >= 2);
    assert.equal(draft.source, 'draft');
  });
});

describe('UI13 Seam U2-F — backup-service onProgress hooks', () => {
  function createMockBackupStore({ missingCourse = false, failOnRestoreTx = null } = {}) {
    const calls = [];
    let inTransaction = false;
    let auditCreatedCount = 0;
    let txCount = 0;

    const db = {
      course: missingCourse
        ? null
        : {
            id: 'physics6_2569_2',
            title: 'ฟิสิกส์ 6',
            subjectCode: 'ว33202',
            academicYear: 2569,
            term: 2,
            teacherUid: 'teacher_a',
            semesterMax: 100,
            status: 'active',
            structureVersion: 1,
          },
      classrooms: new Map([
        ['m6_1', { id: 'm6_1', name: 'ม.6/1', sortOrder: 1, active: true }],
        ['m6_2', { id: 'm6_2', name: 'ม.6/2', sortOrder: 2, active: true }],
      ]),
      chapters: new Map([['ch01', { id: 'ch01', title: 'บทที่ 1', sortOrder: 1, active: true }]]),
      assessments: new Map([
        [
          'ch01_w1',
          {
            id: 'ch01_w1',
            chapterId: 'ch01',
            title: 'งาน 1',
            category: 'work',
            rawMax: 10,
            weightedMax: 100,
            sortOrder: 1,
            active: true,
            version: 1,
          },
        ],
      ]),
      students: new Map([
        ['00101', { studentId: '00101', fullName: 'นักเรียนลับสำรองหนึ่ง', classroomId: 'm6_1', number: 1, boundUid: null, active: true }],
        ['00102', { studentId: '00102', fullName: 'นักเรียนลับสำรองสอง', classroomId: 'm6_2', number: 1, boundUid: null, active: true }],
      ]),
      enrollments: new Map(),
      scoreDrafts: new Map([
        ['00101', { studentId: '00101', classroomId: 'm6_1', version: 1, scores: { ch01_w1: { rawScore: 9, status: 'graded' } }, gradeConfirmation: null }],
      ]),
      publishedScores: new Map([
        [
          '00101',
          {
            studentId: '00101',
            classroomId: 'm6_1',
            classroomName: 'ม.6/1',
            fullName: 'นักเรียนลับสำรองหนึ่ง',
            number: 1,
            version: 1,
            sourceDraftVersion: 1,
            structureVersion: 1,
            scores: { ch01_w1: { rawScore: 9, status: 'graded' } },
            publishedBy: 'teacher_a',
            finalGrade: null,
          },
        ],
      ]),
      publicScores: new Map([
        ['00101', { studentId: '00101', classroomName: 'ม.6/1', number: 1, scores: { ch01_w1: { rawScore: 9, status: 'graded' } }, structureVersion: 1 }],
      ]),
      publishedStructure: null,
      gradingPolicy: {
        policyVersion: 1,
        bands: [{ grade: '4', minScore: 80 }, { grade: '0', minScore: 0 }],
        rounding: 'display_2dp',
        missingPolicy: 'pending_review',
        exemptPolicy: 'exclude_max',
        confirmed: true,
      },
      exportPresets: new Map(),
      auditLogs: [],
    };

    return {
      calls,
      db,
      isInTransaction: () => inTransaction,
      getAuditCreatedCount: () => auditCreatedCount,
      resetTxCounter: () => {
        txCount = 0;
      },
      async getCourse() {
        calls.push('getCourse');
        return db.course ? structuredClone(db.course) : null;
      },
      async listClassrooms() {
        calls.push('listClassrooms');
        return [...db.classrooms.values()].map((x) => structuredClone(x));
      },
      async listChapters() {
        calls.push('listChapters');
        return [...db.chapters.values()].map((x) => structuredClone(x));
      },
      async listAssessments() {
        calls.push('listAssessments');
        return [...db.assessments.values()].map((x) => structuredClone(x));
      },
      async listStudents() {
        calls.push('listStudents');
        return [...db.students.values()].map((x) => structuredClone(x));
      },
      async listEnrollments() {
        calls.push('listEnrollments');
        return [...db.enrollments.values()];
      },
      async listScoreDrafts() {
        calls.push('listScoreDrafts');
        return [...db.scoreDrafts.values()].map((x) => structuredClone(x));
      },
      async listPublishedScores() {
        calls.push('listPublishedScores');
        return [...db.publishedScores.values()].map((x) => structuredClone(x));
      },
      async listPublicScores() {
        calls.push('listPublicScores');
        return [...db.publicScores.values()].map((x) => structuredClone(x));
      },
      async getPublishedStructure() {
        calls.push('getPublishedStructure');
        return db.publishedStructure ? structuredClone(db.publishedStructure) : null;
      },
      async getGradingPolicy() {
        calls.push('getGradingPolicy');
        return db.gradingPolicy ? structuredClone(db.gradingPolicy) : null;
      },
      async listExportPresets(_cid, ownerUid) {
        calls.push('listExportPresets');
        return [...db.exportPresets.values()].filter((p) => p.ownerUid === ownerUid);
      },
      async createAuditLog(_cid, logId, data) {
        calls.push(`createAuditLog:${data.action}`);
        auditCreatedCount += 1;
        db.auditLogs.unshift({ id: logId, ...structuredClone(data) });
      },
      async runTransaction(fn) {
        txCount += 1;
        if (failOnRestoreTx === txCount) {
          const err = new Error('Simulated restore tx failure');
          err.code = 'unavailable';
          throw err;
        }
        inTransaction = true;
        try {
          const tx = {
            async getCourse() {
              return db.course ? structuredClone(db.course) : null;
            },
            setCourse(_cid, data) {
              db.course = { id: _cid, ...structuredClone(data) };
            },
            async getGradingPolicy() {
              return db.gradingPolicy ? structuredClone(db.gradingPolicy) : null;
            },
            setGradingPolicy(_cid, data) {
              db.gradingPolicy = structuredClone(data);
            },
            setPublishedStructure(_cid, data) {
              db.publishedStructure = structuredClone(data);
            },
            setClassroom(_cid, id, data) {
              db.classrooms.set(id, { id, ...structuredClone(data) });
            },
            setChapter(_cid, id, data) {
              db.chapters.set(id, { id, ...structuredClone(data) });
            },
            async getAssessment(_cid, id) {
              return db.assessments.get(id) || null;
            },
            setAssessment(_cid, id, data) {
              db.assessments.set(id, { id, ...structuredClone(data) });
            },
            async getStudent(_cid, id) {
              return db.students.get(id) || null;
            },
            setStudent(_cid, id, data) {
              db.students.set(id, structuredClone(data));
            },
            async getScoreDraft(_cid, id) {
              return db.scoreDrafts.get(id) || null;
            },
            setScoreDraft(_cid, id, data) {
              db.scoreDrafts.set(id, structuredClone(data));
            },
            async getPublishedScore(_cid, id) {
              return db.publishedScores.get(id) || null;
            },
            setPublishedScore(_cid, id, data) {
              db.publishedScores.set(id, structuredClone(data));
            },
            deletePublicScore(_cid, id) {
              db.publicScores.delete(id);
            },
            setExportPreset(_cid, id, data) {
              db.exportPresets.set(id, { id, ...structuredClone(data) });
            },
            createAuditLog(_cid, logId, data) {
              db.auditLogs.unshift({ id: logId, ...structuredClone(data) });
            },
          };
          return await fn(tx);
        } finally {
          inTransaction = false;
        }
      },
    };
  }

  test('loadDashboardSummary, loadReportWorkspace, loadReportScoreSource, and loadCourseSettings track real read counts without adding extra or forbidden reads', async () => {
    // 1. Dashboard summary (7 reads, zero score_drafts/published_scores/enrollments)
    const dashStore = createMockBackupStore();
    const dashSvc = createBackupService({ storeClient: dashStore, courseId: 'physics6_2569_2', teacherUid: 'teacher_a' });
    const dashEvents = [];
    const summary = await dashSvc.loadDashboardSummary({ onProgress: (ev) => dashEvents.push(ev) });
    assert.equal(summary.counts.activeStudents, 2);
    assert.equal(dashStore.calls.length, 7);
    assert.equal(dashStore.calls.includes('listScoreDrafts'), false);
    assert.equal(dashStore.calls.includes('listPublishedScores'), false);
    assert.equal(dashStore.calls.includes('listEnrollments'), false);
    assert.equal(dashEvents[0].total, 7);
    assert.equal(dashEvents[dashEvents.length - 1].completed, 7);
    assert.equal(dashEvents[dashEvents.length - 1].percent, 100);
    assert.equal(dashEvents[dashEvents.length - 1].finalized, true);
    assertMonotonicPercent(dashEvents);

    // 2. Report workspace (published=8, draft=7) + Report score source (positional backward compat)
    const repPubStore = createMockBackupStore();
    const repPubSvc = createBackupService({ storeClient: repPubStore, courseId: 'physics6_2569_2', teacherUid: 'teacher_a' });
    const repPubEvents = [];
    await repPubSvc.loadReportWorkspace({ source: 'published', onProgress: (ev) => repPubEvents.push(ev) });
    assert.equal(repPubStore.calls.length, 8);
    assert.equal(repPubEvents[0].total, 8);
    assert.equal(repPubEvents[repPubEvents.length - 1].percent, 100);
    assert.equal(repPubEvents[repPubEvents.length - 1].finalized, true);
    assertMonotonicPercent(repPubEvents);

    const repDraftStore = createMockBackupStore();
    const repDraftSvc = createBackupService({ storeClient: repDraftStore, courseId: 'physics6_2569_2', teacherUid: 'teacher_a' });
    const repDraftEvents = [];
    await repDraftSvc.loadReportWorkspace({ source: 'draft', onProgress: (ev) => repDraftEvents.push(ev) });
    assert.equal(repDraftStore.calls.length, 7);
    assert.equal(repDraftEvents[0].total, 7);
    assert.equal(repDraftEvents[repDraftEvents.length - 1].percent, 100);
    assertMonotonicPercent(repDraftEvents);

    const srcEvents = [];
    const srcPub = await repDraftSvc.loadReportScoreSource('published', { onProgress: (ev) => srcEvents.push(ev) });
    assert.equal(srcPub.source, 'published');
    assert.equal(srcEvents[0].total, 2);
    assert.equal(srcEvents[srcEvents.length - 1].percent, 100);
    const plainDraftSrc = await repDraftSvc.loadReportScoreSource('draft');
    assert.equal(plainDraftSrc.source, 'draft');

    // 3. Course settings (3 reads)
    const setStore = createMockBackupStore();
    const setSvc = createBackupService({ storeClient: setStore, courseId: 'physics6_2569_2', teacherUid: 'teacher_a' });
    const setEvents = [];
    await setSvc.loadCourseSettings({ onProgress: (ev) => setEvents.push(ev) });
    assert.equal(setStore.calls.length, 3);
    assert.equal(setEvents[0].total, 3);
    assert.equal(setEvents[setEvents.length - 1].completed, 3);
    assert.equal(setEvents[setEvents.length - 1].percent, 100);
    assert.equal(setEvents[setEvents.length - 1].finalized, true);
    assertMonotonicPercent(setEvents);

    // 4. Missing course never emits 100%
    const missingStore = createMockBackupStore({ missingCourse: true });
    const missingSvc = createBackupService({ storeClient: missingStore, courseId: 'physics6_2569_2', teacherUid: 'teacher_a' });
    const missingEvents = [];
    await assert.rejects(
      () => missingSvc.loadDashboardSummary({ onProgress: (ev) => missingEvents.push(ev) }),
      (err) => err.code === 'backup/course-not-found'
    );
    assert.equal(missingEvents.some((e) => e.percent === 100 || e.finalized === true), false);
  });

  // GAS port: per-course backup/restore was replaced by system-wide backup.download / backup.restore (B8),
  // verified in tests/application.test.js and tests/e2e.
});
