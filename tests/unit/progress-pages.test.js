import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOADING_STATUS,
  PROGRESS_MODE,
  createGlobalProgressController,
} from '../../src/utils/progress-tracker.js';
import { createPageProgress } from '../../src/components/teacher-progress.js';
import { createScoreService } from '../../src/services/score-service.js';

// UI13 Seam U3 (PRG-04) — teacher page adapter: real service onProgress → shared controller → in-place UI.
// Synthetic in-memory data only.

function createFakeClock() {
  const timers = new Map();
  let nextId = 1;
  return {
    setTimer(fn) {
      const id = nextId++;
      timers.set(id, fn);
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    flushAll() {
      const fns = [...timers.values()];
      timers.clear();
      for (const fn of fns) fn();
    },
  };
}

function createFakeDoc() {
  function makeNode(tagName) {
    const attrs = new Map();
    const node = {
      tagName,
      className: '',
      textContent: '',
      hidden: false,
      isConnected: true,
      style: {},
      children: [],
      setAttribute(name, value) {
        attrs.set(name, String(value));
      },
      getAttribute(name) {
        return attrs.has(name) ? attrs.get(name) : null;
      },
      hasAttribute(name) {
        return attrs.has(name);
      },
      removeAttribute(name) {
        attrs.delete(name);
      },
      append(...nodes) {
        node.children.push(...nodes);
      },
      replaceChildren(...nodes) {
        node.children = [...nodes];
      },
      addEventListener() {},
    };
    return node;
  }
  return {
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
  };
}

function findByRole(node, role) {
  if (!node || typeof node.getAttribute !== 'function') return null;
  if (node.getAttribute('role') === role) return node;
  for (const child of node.children || []) {
    const hit = findByRole(child, role);
    if (hit) return hit;
  }
  return null;
}

function createMockScoreStore({ seedDrafts = {}, failOnTx = null } = {}) {
  const drafts = new Map(Object.entries(seedDrafts).map(([k, v]) => [k, structuredClone(v)]));
  let txCalls = 0;
  return {
    async runTransaction(fn) {
      txCalls += 1;
      if (failOnTx === txCalls) {
        const err = new Error('Simulated network drop');
        err.code = 'unavailable';
        throw err;
      }
      const pending = new Map();
      const tx = {
        async getScoreDraft(_cid, sid) {
          return drafts.has(sid) ? structuredClone(drafts.get(sid)) : null;
        },
        setScoreDraft(_cid, sid, data) {
          pending.set(sid, structuredClone(data));
        },
        createAuditLog() {},
      };
      const out = await fn(tx);
      for (const [sid, d] of pending) drafts.set(sid, d);
      return out;
    },
  };
}

const ASSESSMENTS = [
  { id: 'ch01_w1', chapterId: 'ch01', title: 'งาน 1', category: 'work', rawMax: 20, weightedMax: 10, active: true, version: 1 },
];

function makeSaveRows(count) {
  return Array.from({ length: count }, (_, i) => ({
    studentId: `00${String(101 + i)}`,
    classroomId: 'm6_1',
    expectedVersion: 0,
    scorePatches: { ch01_w1: { rawScore: 18, status: 'graded', publicNote: '', privateNote: '' } },
  }));
}

function setup({ zone = 'W' } = {}) {
  const clock = createFakeClock();
  const controller = createGlobalProgressController({
    defaultDelayMs: 180,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  const doc = createFakeDoc();
  const progress = createPageProgress({ controller, zone, doc });
  progress.attach();
  return { clock, controller, doc, progress };
}

describe('UI13 Seam U3-A — real service progress reaches the visible Workbench bar', () => {
  test('saveScoreDrafts committed batches update the same Zone W bar in place and only reach 100% on the final commit', async () => {
    const { clock, controller, progress } = setup({ zone: 'W' });
    const service = createScoreService({ storeClient: createMockScoreStore(), courseId: 'physics6_demo', teacherUid: 'teacher_a' });

    const op = progress.begin('scores:save', { label: 'กำลังบันทึกร่างคะแนน...', hold: true });
    const el = progress.bar('scores:save', { label: 'กำลังบันทึกร่างคะแนน...' });
    const track = findByRole(el, 'progressbar');
    assert.equal(el.getAttribute('data-progress-variant'), 'workbench');
    assert.equal(el.hidden, true, 'hidden until the controller delay elapses (no flicker)');
    clock.flushAll();
    assert.equal(el.hidden, false);

    const seen = [];
    const result = await service.saveScoreDrafts({
      classroomId: 'm6_1',
      rows: makeSaveRows(40),
      assessmentsById: ASSESSMENTS,
      chunkSize: 20,
      onProgress(p) {
        op.onProgress(p);
        seen.push(track.getAttribute('aria-valuenow'));
      },
    });
    assert.equal(result.ok, true);
    assert.deepEqual(seen, ['0', '50', '100']);
    op.succeed();
    assert.equal(controller.isBusy('scores:save'), false);
    assert.equal(progress.outcome('scores:save'), '');
  });
});

describe('UI13 Seam U3-B — honest terminal states (no false 100% / false success)', () => {
  test('T09 partial conflict and chunk error settle as ERROR with the service outcome (saved / failed / not-started) and never show 100%', async () => {
    const { clock, controller, progress } = setup({ zone: 'W' });
    const events = [];
    controller.subscribe((ev) => ev.scope === 'scores:save' && ev.type === 'settle' && events.push(ev.status));

    // T09: chunk 1 conflicts (server version 2), chunk 2 saves -> partial_conflict
    const conflictSvc = createScoreService({
      storeClient: createMockScoreStore({ seedDrafts: { '00101': { studentId: '00101', classroomId: 'm6_1', version: 2, scores: {} } } }),
      courseId: 'physics6_demo',
      teacherUid: 'teacher_a',
    });
    let op = progress.begin('scores:save', { label: 'กำลังบันทึกร่างคะแนน...', hold: true });
    let track = findByRole(progress.bar('scores:save', { label: 'x' }), 'progressbar');
    clock.flushAll();
    const values = [];
    const res = await conflictSvc.saveScoreDrafts({
      classroomId: 'm6_1',
      rows: makeSaveRows(40),
      assessmentsById: ASSESSMENTS,
      chunkSize: 20,
      onProgress(p) {
        op.onProgress(p);
        values.push(Number(track.getAttribute('aria-valuenow')));
      },
    });
    assert.equal(res.status, 'partial_conflict');
    assert.equal(values.includes(100), false, `no 100% on conflict: ${values}`);
    op.fail({ code: 'score/version-conflict' });
    assert.deepEqual(events, [LOADING_STATUS.ERROR]);
    assert.equal(progress.outcome('scores:save'), 'บันทึกสำเร็จ 20 จาก 40 คน · ล้มเหลว 20 คน');

    // Network drop on chunk 2 -> service rejects with partialResult; outcome names not-started rows
    const dropSvc = createScoreService({ storeClient: createMockScoreStore({ failOnTx: 2 }), courseId: 'physics6_demo', teacherUid: 'teacher_a' });
    op = progress.begin('scores:save', { label: 'กำลังบันทึกร่างคะแนน...', hold: true });
    assert.equal(progress.outcome('scores:save'), '', 'a new operation clears the previous outcome');
    track = findByRole(progress.bar('scores:save', { label: 'x' }), 'progressbar');
    await assert.rejects(() =>
      dropSvc.saveScoreDrafts({ classroomId: 'm6_1', rows: makeSaveRows(60), assessmentsById: ASSESSMENTS, chunkSize: 20, onProgress: op.onProgress })
    );
    assert.notEqual(track.getAttribute('aria-valuenow'), '100');
    op.fail(new Error('unavailable'));
    assert.equal(progress.outcome('scores:save'), 'บันทึกสำเร็จ 20 จาก 60 คน · ล้มเหลว 20 คน · ยังไม่เริ่ม 20 คน');
    assert.deepEqual(events, [LOADING_STATUS.ERROR, LOADING_STATUS.ERROR]);
    assert.equal(controller.isBusy('scores:save'), false);
  });

  test('rounding edge 200/201 and pending finalization are held at 99% until the service reports finalized', () => {
    const { clock, progress } = setup({ zone: 'T' });
    const op = progress.begin('publish:mutation', { label: 'กำลังถอนเผยแพร่...', hold: true });
    const el = progress.bar('publish:mutation', { label: 'กำลังถอนเผยแพร่...' });
    const track = findByRole(el, 'progressbar');
    clock.flushAll();

    op.onProgress({ mode: PROGRESS_MODE.COMMITTED_BATCH, completed: 200, total: 201, detail: 'ถอนเผยแพร่สำเร็จ 200 จาก 201 คน' });
    assert.equal(track.getAttribute('aria-valuenow'), '99', 'Math.round(99.5) must not surface as 100% while 1 row remains');
    assert.equal(el.getAttribute('data-progress-phase'), null, 'not "finalizing" while a row is still pending');

    // Same edge on a load (no finalization hold): still capped at 99%
    const load = progress.begin('export:load', { label: 'โหลด' });
    const loadTrack = findByRole(progress.bar('export:load', { label: 'โหลด' }), 'progressbar');
    clock.flushAll();
    load.onProgress({ mode: PROGRESS_MODE.TASK_BASED, completed: 200, total: 201 });
    assert.equal(loadTrack.getAttribute('aria-valuenow'), '99');
    load.cancel();

    op.onProgress({ mode: PROGRESS_MODE.COMMITTED_BATCH, completed: 201, total: 201, finalizing: true, finalized: false, detail: 'กำลังตัดรายการ...' });
    assert.equal(track.getAttribute('aria-valuenow'), '99');
    assert.equal(el.getAttribute('data-progress-phase'), 'finalizing');

    op.onProgress({ mode: PROGRESS_MODE.COMMITTED_BATCH, completed: 201, total: 201, finalizing: false, finalized: true, detail: 'ถอนเผยแพร่สำเร็จ 201 จาก 201 คน' });
    assert.equal(track.getAttribute('aria-valuenow'), '100');
    assert.equal(el.getAttribute('data-progress-phase'), null);
    op.succeed();
  });

  test('restore-style indeterminate preparation switches to determinate committed batches on the same element', () => {
    const { clock, progress } = setup({ zone: 'T' });
    const op = progress.begin('settings:op', { label: 'กำลังกู้คืนข้อมูล...', hold: true });
    const el = progress.bar('settings:op', { label: 'กำลังกู้คืนข้อมูล...' });
    const track = findByRole(el, 'progressbar');
    clock.flushAll();
    op.onProgress({ mode: PROGRESS_MODE.INDETERMINATE, completed: null, total: null, percent: null, label: 'กำลังตรวจสอบ Dry-Run...' });
    assert.equal(el.getAttribute('data-progress-mode'), 'indeterminate');
    assert.equal(track.getAttribute('aria-valuenow'), null);
    op.onProgress({ mode: PROGRESS_MODE.COMMITTED_BATCH, completed: 3, total: 12, label: 'กำลังกู้คืนนักเรียน...' });
    assert.equal(el.getAttribute('data-progress-mode'), 'determinate');
    assert.equal(track.getAttribute('aria-valuenow'), '25');
    op.succeed();
  });
});

describe('UI13 Seam U3-C — lifecycle: stale callbacks, page-scoped cleanup, remount', () => {
  test('a superseded operation cannot update or settle the newer operation in the same scope', () => {
    const { clock, controller, progress } = setup({ zone: 'T' });
    const settled = [];
    controller.subscribe((ev) => ev.type === 'settle' && settled.push(ev.status));
    const first = progress.begin('reports:load', { label: 'โหลด' });
    const second = progress.begin('reports:load', { label: 'โหลด' });
    const overlayEl = progress.overlay('reports:load', { label: 'โหลด' });
    const track = findByRole(overlayEl, 'progressbar');
    const barEl = overlayEl.children[0].children[0];
    clock.flushAll();
    second.onProgress({ mode: PROGRESS_MODE.TASK_BASED, completed: 1, total: 8 });
    first.onProgress({ mode: PROGRESS_MODE.TASK_BASED, completed: 8, total: 8, finalizing: true, finalized: true });
    assert.equal(barEl.getAttribute('data-progress-phase'), null, 'stale payload must not leak into the newer view');
    // A page re-render rebuilds the overlay from current state: still no stale finalizing phase
    const rerendered = progress.overlay('reports:load', { label: 'โหลด' });
    assert.equal(rerendered.children[0].children[0].getAttribute('data-progress-phase'), null);
    first.succeed();
    first.fail(new Error('stale'));
    assert.equal(track.getAttribute('aria-valuenow'), '13');
    assert.equal(controller.isBusy('reports:load'), true);
    assert.equal(progress.outcome('reports:load'), '');
    assert.deepEqual(settled, [], 'stale succeed/fail produced no settle events');
    second.succeed();
    assert.deepEqual(settled, [LOADING_STATUS.ERROR], 'an incomplete determinate operation never settles as SUCCESS');
    assert.equal(controller.isBusy('reports:load'), false);
  });

  test('detach cancels only this page scopes, ignores late callbacks, and never touches detached elements', () => {
    const { clock, controller, progress } = setup({ zone: 'T' });
    const other = controller.start({ scope: 'route-chunk', label: 'other page' });
    const op = progress.begin('dashboard:load', { label: 'กำลังโหลดภาพรวม...' });
    const el = progress.overlay('dashboard:load', { label: 'กำลังโหลดภาพรวม...' });
    const track = findByRole(el, 'progressbar');
    clock.flushAll();
    op.onProgress({ mode: PROGRESS_MODE.TASK_BASED, completed: 2, total: 7 });
    assert.equal(track.getAttribute('aria-valuenow'), '29');

    // Re-render detaches the old element: further events must not write to it
    el.isConnected = false;
    op.onProgress({ mode: PROGRESS_MODE.TASK_BASED, completed: 3, total: 7 });
    assert.equal(track.getAttribute('aria-valuenow'), '29');

    progress.detach();
    assert.equal(controller.isBusy('dashboard:load'), false);
    assert.equal(controller.isActive(other.opId), true, 'cleanup limited to this page scopes');
    op.onProgress({ mode: PROGRESS_MODE.TASK_BASED, completed: 7, total: 7, finalized: true });
    op.succeed();
    assert.equal(controller.isBusy('dashboard:load'), false);
    progress.detach();
  });

  test('remount while a request is still in flight shows an honest indeterminate fallback; no controller degrades to no-op', () => {
    const { progress } = setup({ zone: 'W' });
    const el = progress.overlay('scores:load', { label: 'กำลังโหลดตารางคะแนน...' });
    assert.equal(el.getAttribute('data-state'), 'visible');
    assert.equal(el.getAttribute('data-zone'), 'W');
    assert.equal(findByRole(el, 'progressbar').getAttribute('aria-valuenow'), null);

    const bare = createPageProgress({ controller: null, zone: 'T', doc: createFakeDoc() });
    bare.attach();
    const op = bare.begin('x', { label: 'y' });
    op.onProgress({ mode: PROGRESS_MODE.TASK_BASED, completed: 1, total: 2 });
    op.succeed();
    assert.equal(bare.bar('x', { label: 'y' }).hidden, false);
    bare.detach();
  });
});
