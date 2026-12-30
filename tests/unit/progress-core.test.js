import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOADING_STATUS,
  OVERLAY_VARIANT,
  PROGRESS_MODE,
  createGlobalProgressController,
  formatBatchProgress,
  runTrackedParallel,
  safeInvokeProgress,
} from '../../src/utils/progress-tracker.js';
import {
  buildProgressBar,
  updateProgressBar,
} from '../../src/components/progress.js';
import { createContentLoadingOverlay } from '../../src/components/loading.js';
import { createGlobalLoadingHost } from '../../src/components/loading-host.js';
import { AUTH_STATUS } from '../../src/auth/auth-guard.js';
import { createTeacherRuntime } from '../../src/auth/teacher-runtime.js';
import { createStudentDashboardPageController } from '../../src/pages/student-dashboard.js';

function createFakeClock() {
  let nextId = 1;
  const timers = new Map();
  return {
    pendingCount() {
      return timers.size;
    },
    setTimer(fn, ms) {
      const id = nextId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimer(id) {
      timers.delete(id);
    },
    flushAll() {
      const entries = [...timers.entries()];
      timers.clear();
      for (const [, entry] of entries) {
        entry.fn();
      }
    },
    flushNext() {
      const first = timers.entries().next();
      if (first.done) return false;
      const [id, entry] = first.value;
      timers.delete(id);
      entry.fn();
      return true;
    },
  };
}

describe('UI13 Seam U1-A — createGlobalProgressController', () => {
  test('exposes approved lifecycle states, progress modes, and overlay variants', () => {
    assert.deepEqual(LOADING_STATUS, {
      IDLE: 'IDLE',
      PENDING: 'PENDING',
      LOADING: 'LOADING',
      SUCCESS: 'SUCCESS',
      ERROR: 'ERROR',
      CANCELLED: 'CANCELLED',
      CLEANUP: 'CLEANUP',
    });
    assert.deepEqual(PROGRESS_MODE, {
      INDETERMINATE: 'indeterminate',
      TASK_BASED: 'task-based',
      COMMITTED_BATCH: 'committed-batch',
    });
    assert.deepEqual(OVERLAY_VARIANT, {
      FULLSCREEN: 'fullscreen',
      CONTENT: 'content',
      WORKBENCH: 'workbench',
      TOP_BAR: 'topbar',
    });
  });

  test('starts busy immediately in PENDING, shows LOADING after delay, and cancels timer if fast', () => {
    const clock = createFakeClock();
    const statuses = [];
    const controller = createGlobalProgressController({
      defaultDelayMs: 200,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    controller.subscribe((event) => statuses.push(event.status));

    // Fast operation completes before delay fires: busy immediately, never visibly flashes LOADING
    const fast = controller.start({ scope: 'lookup', label: 'กำลังค้นหา' });
    assert.equal(controller.getSnapshot('lookup').busy, true);
    assert.equal(controller.getSnapshot('lookup').visible, false);
    assert.equal(controller.getSnapshot('lookup').status, LOADING_STATUS.PENDING);
    assert.equal(clock.pendingCount(), 1);

    assert.equal(controller.complete(fast.opId), true);
    assert.equal(clock.pendingCount(), 0);
    assert.equal(controller.getSnapshot('lookup').busy, false);
    assert.equal(controller.getSnapshot('lookup').visible, false);
    assert.equal(controller.getSnapshot('lookup').status, LOADING_STATUS.IDLE);
    assert.deepEqual(statuses, [
      LOADING_STATUS.PENDING,
      LOADING_STATUS.SUCCESS,
      LOADING_STATUS.CLEANUP,
      LOADING_STATUS.IDLE,
    ]);

    // Slow operation crosses delay threshold and enters LOADING
    statuses.length = 0;
    const slow = controller.start({ scope: 'lookup', label: 'กำลังค้นหาคะแนน' });
    clock.flushAll();
    assert.equal(controller.getSnapshot('lookup').status, LOADING_STATUS.LOADING);
    assert.equal(controller.getSnapshot('lookup').visible, true);

    controller.complete(slow.opId);
    assert.deepEqual(statuses, [
      LOADING_STATUS.PENDING,
      LOADING_STATUS.LOADING,
      LOADING_STATUS.SUCCESS,
      LOADING_STATUS.CLEANUP,
      LOADING_STATUS.IDLE,
    ]);
  });

  test('immediate operations enter LOADING without waiting for delay timer', () => {
    const clock = createFakeClock();
    const controller = createGlobalProgressController({
      defaultDelayMs: 200,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    const op = controller.start({
      scope: 'auth',
      variant: OVERLAY_VARIANT.FULLSCREEN,
      immediate: true,
      label: 'กำลังตรวจสอบสิทธิ์',
    });

    assert.equal(clock.pendingCount(), 0);
    const snap = controller.getSnapshot('auth');
    assert.equal(snap.status, LOADING_STATUS.LOADING);
    assert.equal(snap.busy, true);
    assert.equal(snap.visible, true);
    assert.equal(snap.variant, OVERLAY_VARIANT.FULLSCREEN);

    controller.complete(op.opId);
    assert.equal(controller.getSnapshot('auth').status, LOADING_STATUS.IDLE);
  });

  test('reference counts concurrent non-superseding operations in the same scope', () => {
    const clock = createFakeClock();
    const controller = createGlobalProgressController({
      defaultDelayMs: 0,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    const op1 = controller.start({ scope: 'teacher', label: 'โหลดรายชื่อ' });
    const op2 = controller.start({ scope: 'teacher', label: 'โหลดคะแนน' });

    assert.notEqual(op1.opId, op2.opId);
    assert.equal(controller.getSnapshot('teacher').activeCount, 2);
    assert.equal(controller.getSnapshot('teacher').busy, true);

    controller.complete(op1.opId);
    assert.equal(controller.getSnapshot('teacher').activeCount, 1);
    assert.equal(controller.getSnapshot('teacher').busy, true);
    assert.equal(controller.getSnapshot('teacher').visible, true);
    assert.equal(controller.getSnapshot('teacher').activeOpId, op2.opId);

    controller.complete(op2.opId);
    assert.equal(controller.getSnapshot('teacher').activeCount, 0);
    assert.equal(controller.getSnapshot('teacher').busy, false);
    assert.equal(controller.getSnapshot('teacher').status, LOADING_STATUS.IDLE);
  });

  test('isolates independent scopes from each other', () => {
    const clock = createFakeClock();
    const controller = createGlobalProgressController({
      defaultDelayMs: 0,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    const opRoute = controller.start({
      scope: 'route',
      variant: OVERLAY_VARIANT.TOP_BAR,
      label: 'กำลังเปลี่ยนหน้า',
    });
    const opRoom = controller.start({
      scope: 'classroom',
      variant: OVERLAY_VARIANT.CONTENT,
      label: 'กำลังโหลดห้อง ม.6/1',
    });

    assert.equal(controller.getGlobalSnapshot().activeCount, 2);
    assert.equal(controller.getSnapshot('route').activeCount, 1);
    assert.equal(controller.getSnapshot('classroom').activeCount, 1);

    controller.cancelScope('classroom');
    assert.equal(controller.getSnapshot('classroom').status, LOADING_STATUS.IDLE);
    assert.equal(controller.getSnapshot('classroom').busy, false);
    assert.equal(controller.getSnapshot('route').status, LOADING_STATUS.LOADING);
    assert.equal(controller.getSnapshot('route').busy, true);
    assert.equal(controller.isActive(opRoute.opId), true);
    assert.equal(controller.isActive(opRoom.opId), false);

    controller.complete(opRoute.opId);
    assert.equal(controller.getGlobalSnapshot().activeCount, 0);
    assert.equal(controller.getGlobalSnapshot().busy, false);
  });

  test('superseding same-scope operation cancels older op and blocks stale updates or closes', () => {
    const clock = createFakeClock();
    const events = [];
    const controller = createGlobalProgressController({
      defaultDelayMs: 200,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    controller.subscribe((event) => events.push({ opId: event.opId, status: event.status }));

    const first = controller.start({
      scope: 'classroom',
      supersede: true,
      label: 'กำลังโหลด ม.6/1',
    });
    const second = controller.start({
      scope: 'classroom',
      supersede: true,
      immediate: true,
      label: 'กำลังโหลด ม.6/2',
    });

    assert.equal(controller.isActive(first.opId), false);
    assert.equal(controller.isActive(second.opId), true);
    assert.equal(clock.pendingCount(), 0);
    assert.ok(events.some((e) => e.opId === first.opId && e.status === LOADING_STATUS.CANCELLED));

    // Stale operation must NOT overwrite label/progress or close the newer op
    assert.equal(controller.update(first.opId, { label: 'ข้อมูลเก่าจาก ม.6/1' }), false);
    assert.equal(controller.complete(first.opId), false);
    assert.equal(controller.fail(first.opId, new Error('stale failure')), false);

    const snap = controller.getSnapshot('classroom');
    assert.equal(snap.activeCount, 1);
    assert.equal(snap.activeOpId, second.opId);
    assert.equal(snap.label, 'กำลังโหลด ม.6/2');
    assert.equal(snap.status, LOADING_STATUS.LOADING);

    assert.equal(controller.complete(second.opId), true);
    assert.equal(controller.getSnapshot('classroom').status, LOADING_STATUS.IDLE);
  });

  test('runOperation always cleans up on error, propagates original error, and isolates subscriber failures', async () => {
    const clock = createFakeClock();
    const subscriberErrors = [];
    const controller = createGlobalProgressController({
      defaultDelayMs: 150,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onSubscriberError: (err) => subscriberErrors.push(err.message),
    });

    controller.subscribe(() => {
      throw new Error('UI callback boom');
    });

    // Successful op must still return its value despite throwing subscriber
    const okResult = await controller.runOperation({ scope: 'save', immediate: true }, async ({ opId, isActive }) => {
      assert.equal(isActive(), true);
      assert.ok(opId);
      return { saved: 20 };
    });
    assert.deepEqual(okResult, { saved: 20 });
    assert.equal(controller.getSnapshot('save').busy, false);
    assert.equal(controller.getSnapshot('save').status, LOADING_STATUS.IDLE);
    assert.ok(subscriberErrors.includes('UI callback boom'));

    // Failing async op must rethrow exact error and never leak ref count or timers
    const domainError = Object.assign(new Error('network down'), { code: 'unavailable' });
    await assert.rejects(
      () =>
        controller.runOperation({ scope: 'save', delayMs: 200 }, async () => {
          throw domainError;
        }),
      (err) => err === domainError
    );
    assert.equal(controller.getSnapshot('save').busy, false);
    assert.equal(controller.getSnapshot('save').activeCount, 0);
    assert.equal(clock.pendingCount(), 0);
  });

  test('cleanupAll cancels every active scope and clears all pending timers', () => {
    const clock = createFakeClock();
    const controller = createGlobalProgressController({
      defaultDelayMs: 200,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    const a = controller.start({ scope: 'a', label: 'A' });
    const b = controller.start({ scope: 'b', immediate: true, label: 'B' });
    assert.equal(clock.pendingCount(), 1);
    assert.equal(controller.getGlobalSnapshot().activeCount, 2);

    controller.cleanupAll();

    assert.equal(clock.pendingCount(), 0);
    assert.equal(controller.isActive(a.opId), false);
    assert.equal(controller.isActive(b.opId), false);
    assert.equal(controller.getGlobalSnapshot().activeCount, 0);
    assert.equal(controller.getGlobalSnapshot().busy, false);
    assert.equal(controller.getGlobalSnapshot().visible, false);
    assert.equal(controller.getSnapshot('a').status, LOADING_STATUS.IDLE);
    assert.equal(controller.getSnapshot('b').status, LOADING_STATUS.IDLE);
  });
});

describe('UI13 Seam U1-B — honest progress bounds, runTrackedParallel, formatBatchProgress & safeInvokeProgress', () => {
  test('enforces honest progress bounds, monotonicity, zero-total safety, and holdBeforeFinalization', () => {
    const controller = createGlobalProgressController({ defaultDelayMs: 0 });

    // Indeterminate stays strictly indeterminate
    const indOp = controller.start({ scope: 'ind', mode: PROGRESS_MODE.INDETERMINATE });
    controller.update(indOp.opId, { completed: 50, total: 100 });
    let snap = controller.getSnapshot('ind');
    assert.equal(snap.percent, null);
    assert.equal(snap.completed, null);
    assert.equal(snap.total, null);
    controller.complete(indOp.opId);

    // Determinate bounds, monotonicity, and finalization hold
    const batchOp = controller.start({
      scope: 'batch',
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      total: 45,
      holdBeforeFinalization: true,
    });
    assert.equal(controller.getSnapshot('batch').percent, 0);

    // Invalid/negative/NaN updates are ignored safely
    controller.update(batchOp.opId, { completed: -5 });
    assert.equal(controller.getSnapshot('batch').completed, 0);
    controller.update(batchOp.opId, { completed: Number.NaN });
    assert.equal(controller.getSnapshot('batch').completed, 0);

    // Normal batch 1 commit (20/45 = 44%)
    controller.update(batchOp.opId, { completed: 20 });
    assert.equal(controller.getSnapshot('batch').completed, 20);
    assert.equal(controller.getSnapshot('batch').percent, 44);

    // Regression attempt (10 < 20) is blocked by monotonic guard
    controller.update(batchOp.opId, { completed: 10 });
    assert.equal(controller.getSnapshot('batch').completed, 20);
    assert.equal(controller.getSnapshot('batch').percent, 44);

    // Overflow clamped to total (45), held at 99% with explicit finalizing flag until finalized
    controller.update(batchOp.opId, { completed: 60 });
    snap = controller.getSnapshot('batch');
    assert.equal(snap.completed, 45);
    assert.equal(snap.total, 45);
    assert.equal(snap.percent, 99);
    assert.equal(snap.finalizing, true);
    assert.equal(snap.finalized, false);

    // Finalization unlocks 100% and clears finalizing flag only when completed reached total
    controller.update(batchOp.opId, { finalized: true });
    assert.equal(controller.getSnapshot('batch').percent, 100);
    assert.equal(controller.getSnapshot('batch').finalizing, false);
    controller.complete(batchOp.opId);

    // Completing an operation with partial committed items never fabricates 100% or reports SUCCESS
    const settledEvents = [];
    const unsub = controller.subscribe((ev) => {
      if (ev.type === 'settle' && ev.scope === 'honest-partial') {
        settledEvents.push({ eventStatus: ev.status, snapshot: ev.snapshot });
      }
    });
    const partialOp = controller.start({
      scope: 'honest-partial',
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      total: 100,
    });
    controller.update(partialOp.opId, { completed: 60 });
    controller.complete(partialOp.opId);

    // Completing with final patch reaching total honestly reports SUCCESS & 100%
    const completePatchOp = controller.start({
      scope: 'honest-partial',
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      total: 100,
      holdBeforeFinalization: true,
    });
    controller.complete(completePatchOp.opId, { completed: 100 });
    unsub();

    assert.equal(settledEvents.length, 2);
    assert.equal(settledEvents[0].eventStatus, LOADING_STATUS.ERROR);
    assert.equal(settledEvents[0].snapshot.status, LOADING_STATUS.ERROR);
    assert.equal(settledEvents[0].snapshot.finalized, false);
    assert.equal(settledEvents[0].snapshot.completed, 60);
    assert.equal(settledEvents[0].snapshot.percent, 60);

    assert.equal(settledEvents[1].eventStatus, LOADING_STATUS.SUCCESS);
    assert.equal(settledEvents[1].snapshot.status, LOADING_STATUS.SUCCESS);
    assert.equal(settledEvents[1].snapshot.finalized, true);
    assert.equal(settledEvents[1].snapshot.completed, 100);
    assert.equal(settledEvents[1].snapshot.percent, 100);

    // Zero total avoids NaN / Infinity
    const zeroOp = controller.start({
      scope: 'zero',
      mode: PROGRESS_MODE.TASK_BASED,
      total: 0,
    });
    assert.equal(controller.getSnapshot('zero').percent, null);
    controller.complete(zeroOp.opId);
  });

  test('safeInvokeProgress tolerates missing or throwing callbacks without throwing', () => {
    assert.equal(safeInvokeProgress(null, { completed: 1 }), false);
    assert.equal(safeInvokeProgress(undefined, { completed: 1 }), false);

    const seen = [];
    assert.equal(safeInvokeProgress((p) => seen.push(p), { completed: 2 }), true);
    assert.deepEqual(seen, [{ completed: 2 }]);

    const errors = [];
    assert.doesNotThrow(() => {
      const ok = safeInvokeProgress(
        () => {
          throw new Error('listener crashed');
        },
        { completed: 3 },
        (err) => errors.push(err.message)
      );
      assert.equal(ok, false);
    });
    assert.deepEqual(errors, ['listener crashed']);
  });

  test('runTrackedParallel tracks real task completions, preserves result order, and isolates callback errors', async () => {
    // Empty tasks handled cleanly with zero division safety
    const emptyEvents = [];
    const emptyResult = await runTrackedParallel([], {
      onProgress: (p) => emptyEvents.push(p),
    });
    assert.deepEqual(emptyResult, []);
    assert.equal(emptyEvents.length, 1);
    assert.equal(emptyEvents[0].total, 0);
    assert.equal(emptyEvents[0].percent, null);

    // Out-of-order completion still returns ordered results & monotonic task-based ticks
    let resolveA;
    let resolveB;
    const pA = new Promise((r) => {
      resolveA = r;
    });
    const pB = new Promise((r) => {
      resolveB = r;
    });

    const ticks = [];
    const runPromise = runTrackedParallel([() => pA, () => pB], {
      onProgress: (p) => ticks.push({ completed: p.completed, total: p.total, percent: p.percent, mode: p.mode }),
    });

    resolveB('second');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(ticks.length, 1);
    assert.deepEqual(ticks[0], {
      completed: 1,
      total: 2,
      percent: 50,
      mode: PROGRESS_MODE.TASK_BASED,
    });

    resolveA('first');
    const results = await runPromise;
    assert.deepEqual(results, ['first', 'second']);
    assert.equal(ticks.length, 2);
    assert.deepEqual(ticks[1], {
      completed: 2,
      total: 2,
      percent: 100,
      mode: PROGRESS_MODE.TASK_BASED,
    });

    // Throwing onProgress callback must NOT break successful tasks
    const callbackErrors = [];
    const safeResults = await runTrackedParallel([async () => 'x', async () => 'y'], {
      onProgress: () => {
        throw new Error('broken observer');
      },
      onCallbackError: (err) => callbackErrors.push(err.message),
    });
    assert.deepEqual(safeResults, ['x', 'y']);
    assert.equal(callbackErrors.length, 2);
  });

  test('runTrackedParallel propagates rejections by default and reports failed counts in settleAll mode', async () => {
    const boom = new Error('firestore timeout');
    await assert.rejects(
      () => runTrackedParallel([async () => 1, async () => { throw boom; }]),
      (err) => err === boom
    );

    const settledTicks = [];
    const settled = await runTrackedParallel(
      [async () => 'ok', async () => { throw boom; }],
      {
        settleAll: true,
        onProgress: (p) => settledTicks.push(p),
      }
    );
    assert.equal(settled.length, 2);
    assert.equal(settled[0].status, 'fulfilled');
    assert.equal(settled[1].status, 'rejected');
    const last = settledTicks[settledTicks.length - 1];
    assert.equal(last.completed, 2);
    assert.equal(last.total, 2);
    assert.equal(last.failed, 1);
    assert.equal(last.finalized, false);
  });

  test('formatBatchProgress formats committed batches, unequal last batch, task steps, partial failure, and uncertain outcomes honestly', () => {
    assert.equal(
      formatBatchProgress({
        completedItems: 60,
        totalItems: 100,
        completedBatches: 3,
        totalBatches: 5,
      }),
      'บันทึกสำเร็จ 60 จาก 100 คน · สำเร็จ 3 จาก 5 ชุด'
    );

    // Unequal last batch (20 + 20 + 5 = 45)
    assert.equal(
      formatBatchProgress({
        verb: 'เผยแพร่สำเร็จ',
        completedItems: 45,
        totalItems: 45,
        completedBatches: 3,
        totalBatches: 3,
      }),
      'เผยแพร่สำเร็จ 45 จาก 45 คน · สำเร็จ 3 จาก 3 ชุด'
    );

    // Task-based steps (explicitly steps, never download % or ETA)
    assert.equal(
      formatBatchProgress({
        mode: PROGRESS_MODE.TASK_BASED,
        completed: 2,
        total: 4,
      }),
      'เสร็จแล้ว 2 จาก 4 ขั้นตอน'
    );

    // Partial failure with confirmed succeeded, failed, and not-started counts
    assert.equal(
      formatBatchProgress({
        completedItems: 40,
        totalItems: 100,
        failedItems: 20,
      }),
      'บันทึกสำเร็จ 40 จาก 100 คน · ล้มเหลว 20 คน · ยังไม่เริ่ม 40 คน'
    );

    // Uncertain commit outcome reported honestly without claiming success or failure
    assert.equal(
      formatBatchProgress({
        completedItems: 20,
        totalItems: 60,
        uncertainItems: 20,
      }),
      'บันทึกสำเร็จ 20 จาก 60 คน · ไม่สามารถยืนยันผลได้ 20 คน · ยังไม่เริ่ม 20 คน'
    );

    // Indeterminate returns plain Thai label without fabricated figures
    assert.equal(
      formatBatchProgress({
        mode: PROGRESS_MODE.INDETERMINATE,
        label: 'กำลังเชื่อมต่อฐานข้อมูล...',
      }),
      'กำลังเชื่อมต่อฐานข้อมูล...'
    );
  });
});

function createFakeDomDocument() {
  function makeNode(tagName) {
    const attrs = new Map();
    const children = [];
    const node = {
      tagName,
      className: '',
      textContent: '',
      hidden: false,
      style: {},
      children,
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
        children.push(...nodes);
      },
      appendChild(child) {
        children.push(child);
        return child;
      },
      replaceChildren(...nodes) {
        children.length = 0;
        children.push(...nodes);
      },
      addEventListener() {},
      focus() {},
      remove() {
        node.removed = true;
      },
    };
    return node;
  }
  const body = makeNode('body');
  return {
    body,
    activeElement: null,
    createElement: (tag) => makeNode(tag),
    createElementNS: (_ns, tag) => makeNode(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text) }),
    createDocumentFragment: () => makeNode('#fragment'),
  };
}

describe('UI13 Seam U1-C — buildProgressBar & updateProgressBar (WAI-ARIA & in-place DOM updates)', () => {
  test('builds accessible indeterminate progress bar without aria-valuenow and with polite status region', () => {
    const doc = createFakeDomDocument();
    const handle = buildProgressBar({
      id: 'lookup-progress',
      label: 'กำลังค้นหาคะแนน',
      detail: 'กำลังเชื่อมต่อฐานข้อมูล',
      mode: PROGRESS_MODE.INDETERMINATE,
      documentRef: doc,
    });

    assert.equal(handle.element.getAttribute('data-progress-mode'), 'indeterminate');
    assert.equal(handle.element.getAttribute('data-progress-variant'), 'default');
    assert.equal(handle.track.getAttribute('role'), 'progressbar');
    assert.equal(handle.track.getAttribute('aria-valuemin'), '0');
    assert.equal(handle.track.getAttribute('aria-valuemax'), '100');
    assert.equal(handle.track.getAttribute('aria-valuenow'), null);
    assert.equal(handle.track.getAttribute('aria-labelledby'), 'lookup-progress-label');
    assert.equal(handle.track.getAttribute('aria-valuetext'), 'กำลังเชื่อมต่อฐานข้อมูล');
    assert.equal(handle.labelEl.getAttribute('id'), 'lookup-progress-label');
    assert.equal(handle.labelEl.textContent, 'กำลังค้นหาคะแนน');
    assert.equal(handle.detailEl.getAttribute('role'), 'status');
    assert.equal(handle.detailEl.getAttribute('aria-live'), 'polite');
    assert.equal(handle.detailEl.getAttribute('aria-atomic'), 'true');
    assert.equal(handle.fill.getAttribute('aria-hidden'), 'true');
    assert.equal(handle.fill.style.width, '');
  });

  test('updates determinate progress in-place, clamps bounds [0, 100], and clears aria-valuenow when indeterminate', () => {
    const doc = createFakeDomDocument();
    const handle = buildProgressBar({
      label: 'กำลังบันทึกคะแนน',
      mode: PROGRESS_MODE.INDETERMINATE,
      documentRef: doc,
    });

    const { element, track, fill, labelEl, detailEl } = handle;

    updateProgressBar(handle, {
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      status: LOADING_STATUS.LOADING,
      percent: 60,
      detail: 'บันทึกสำเร็จ 60 จาก 100 คน · สำเร็จ 3 จาก 5 ชุด',
    });

    // Exact same DOM elements mutated in-place
    assert.equal(handle.element, element);
    assert.equal(handle.track, track);
    assert.equal(handle.fill, fill);
    assert.equal(handle.labelEl, labelEl);
    assert.equal(handle.detailEl, detailEl);

    assert.equal(element.getAttribute('data-progress-mode'), 'determinate');
    assert.equal(element.getAttribute('data-progress-status'), LOADING_STATUS.LOADING);
    assert.equal(track.getAttribute('aria-valuenow'), '60');
    assert.equal(track.getAttribute('aria-valuetext'), 'บันทึกสำเร็จ 60 จาก 100 คน · สำเร็จ 3 จาก 5 ชุด');
    assert.equal(fill.style.width, '60%');
    assert.equal(detailEl.textContent, 'บันทึกสำเร็จ 60 จาก 100 คน · สำเร็จ 3 จาก 5 ชุด');

    // Clamp > 100 and < 0
    updateProgressBar(handle, { mode: PROGRESS_MODE.COMMITTED_BATCH, percent: 140 });
    assert.equal(track.getAttribute('aria-valuenow'), '100');
    assert.equal(fill.style.width, '100%');

    updateProgressBar(handle, { mode: PROGRESS_MODE.COMMITTED_BATCH, percent: -15 });
    assert.equal(track.getAttribute('aria-valuenow'), '0');
    assert.equal(fill.style.width, '0%');

    // NaN or indeterminate clears aria-valuenow and width cleanly
    updateProgressBar(handle, { mode: PROGRESS_MODE.COMMITTED_BATCH, percent: Number.NaN });
    assert.equal(element.getAttribute('data-progress-mode'), 'indeterminate');
    assert.equal(track.getAttribute('aria-valuenow'), null);
    assert.equal(fill.style.width, '');
  });

  test('supports solid workbench variant (Zone W) and compact topbar variant, and safely ignores null handle', () => {
    const doc = createFakeDomDocument();
    const wb = buildProgressBar({
      variant: OVERLAY_VARIANT.WORKBENCH,
      label: 'กำลังบันทึกคะแนนร่าง',
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      percent: 25,
      documentRef: doc,
    });
    assert.equal(wb.element.getAttribute('data-progress-variant'), 'workbench');
    assert.equal(wb.element.getAttribute('data-zone-solid'), 'true');
    assert.match(wb.element.className, /\bkt-progress--workbench\b/);
    assert.equal(wb.track.getAttribute('aria-valuenow'), '25');
    assert.equal(wb.fill.style.width, '25%');

    const top = buildProgressBar({
      variant: OVERLAY_VARIANT.TOP_BAR,
      ariaLabel: 'กำลังโหลดหน้าเว็บ',
      showMeta: false,
      documentRef: doc,
    });
    assert.equal(top.element.getAttribute('data-progress-variant'), 'topbar');
    assert.match(top.element.className, /\bkt-progress--topbar\b/);
    assert.equal(top.track.getAttribute('aria-label'), 'กำลังโหลดหน้าเว็บ');
    assert.equal(top.labelEl, null);
    assert.equal(top.detailEl, null);

    assert.doesNotThrow(() => updateProgressBar(null, { percent: 50 }));
  });

  test('explicitly displays finalization phase instead of presenting 99% as a measured remaining time', () => {
    const doc = createFakeDomDocument();
    const wb = buildProgressBar({
      variant: OVERLAY_VARIANT.WORKBENCH,
      label: 'กำลังบันทึกคะแนนร่าง',
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      percent: 80,
      detail: 'บันทึกสำเร็จ 80 จาก 100 คน · สำเร็จ 4 จาก 5 ชุด',
      documentRef: doc,
    });

    updateProgressBar(wb, {
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      percent: 99,
      finalizing: true,
      detail: 'บันทึกสำเร็จ 100 จาก 100 คน · สำเร็จ 5 จาก 5 ชุด',
    });

    assert.equal(wb.element.getAttribute('data-progress-phase'), 'finalizing');
    assert.equal(wb.fill.style.width, '99%');
    assert.match(wb.detailEl.textContent, /กำลังยืนยันผลและบันทึกประวัติ/);
    assert.doesNotMatch(wb.detailEl.textContent, /99%/);
    assert.match(wb.track.getAttribute('aria-valuetext'), /กำลังยืนยันผลและบันทึกประวัติ/);
    assert.doesNotMatch(wb.track.getAttribute('aria-valuetext'), /^99%$/);

    // Clearing finalizing on full completion restores normal 100% state
    updateProgressBar(wb, {
      mode: PROGRESS_MODE.COMMITTED_BATCH,
      percent: 100,
      finalizing: false,
      detail: 'บันทึกสำเร็จ 100 จาก 100 คน · สำเร็จ 5 จาก 5 ชุด',
    });
    assert.equal(wb.element.getAttribute('data-progress-phase'), null);
    assert.equal(wb.fill.style.width, '100%');
  });

  test('Overlay B (content) and Global Loading Host (Overlay A + Overlay D) enforce D022 zones and non-duplication', () => {
    const doc = createFakeDomDocument();
    const contentOverlay = createContentLoadingOverlay({
      id: 'lookup-ov',
      label: 'กำลังค้นหาคะแนน',
      zone: 'W',
      visible: false,
      doc,
    });
    assert.equal(contentOverlay.element.getAttribute('data-overlay-variant'), 'content');
    assert.equal(contentOverlay.element.getAttribute('data-zone'), 'W');
    assert.equal(contentOverlay.element.getAttribute('data-state'), 'hidden');
    assert.equal(contentOverlay.element.hidden, true);
    assert.equal(contentOverlay.bar.element.getAttribute('data-zone-solid'), 'true');

    contentOverlay.update({ visible: true, detail: 'กำลังโหลดข้อมูล...' });
    assert.equal(contentOverlay.element.getAttribute('data-state'), 'visible');
    assert.equal(contentOverlay.element.getAttribute('aria-busy'), 'true');
    assert.equal(contentOverlay.element.hidden, false);

    // Global host (Overlay A + D) connected to unified controller
    const controller = createGlobalProgressController({ defaultDelayMs: 0 });
    const host = createGlobalLoadingHost({
      controller,
      appRoot: null,
      appTitle: 'ระบบจัดการคะแนนรายวิชา',
      doc,
    });
    assert.equal(host.fullscreenEl.hidden, true);
    assert.equal(host.topbarEl.hidden, true);

    // Topbar op activates Overlay D only
    const topOp = controller.start({
      scope: 'route-chunk',
      variant: OVERLAY_VARIANT.TOP_BAR,
      label: 'กำลังโหลดหน้าเว็บ',
    });
    assert.equal(host.topbarEl.hidden, false);
    assert.equal(host.topbarEl.getAttribute('data-state'), 'visible');
    assert.equal(host.fullscreenEl.hidden, true);

    // Fullscreen op activates Overlay A (glass in Zone P) and suppresses Overlay D (zero duplication)
    const fsOp = controller.start({
      scope: 'teacher-login',
      variant: OVERLAY_VARIANT.FULLSCREEN,
      label: 'กำลังเข้าสู่ระบบสำหรับครู...',
    });
    assert.equal(host.fullscreenEl.hidden, false);
    assert.equal(host.fullscreenEl.getAttribute('data-state'), 'visible');
    assert.equal(host.fullscreenEl.getAttribute('data-glass'), 'true');
    assert.equal(host.topbarEl.hidden, true);
    assert.equal(host.topbarEl.getAttribute('data-state'), 'hidden');

    // Switching to Zone T or Zone W disables glass immediately
    host.syncZone('T');
    assert.equal(host.fullscreenEl.getAttribute('data-zone'), 'T');
    assert.equal(host.fullscreenEl.getAttribute('data-glass'), 'false');
    host.syncZone('W');
    assert.equal(host.fullscreenEl.getAttribute('data-zone'), 'W');
    assert.equal(host.fullscreenEl.getAttribute('data-glass'), 'false');

    // Completing fullscreen op restores active topbar op, then completing topbar hides both
    controller.complete(fsOp.opId);
    assert.equal(host.fullscreenEl.hidden, true);
    assert.equal(host.topbarEl.hidden, false);
    controller.complete(topOp.opId);
    assert.equal(host.topbarEl.hidden, true);
    host.destroy();
    assert.equal(host.fullscreenEl.removed, true);
    assert.equal(host.topbarEl.removed, true);

    const iconHost = createGlobalLoadingHost({
      controller,
      appRoot: null,
      appTitle: 'ระบบจัดการคะแนนรายวิชา',
      brandIconUrl: '/assets/brand-icon.png',
      doc,
    });
    const brandMark = iconHost.fullscreenEl.children[0].children[0].children[0];
    assert.equal(brandMark.className, 'kt-overlay-brand-mark kt-overlay-brand-mark--icon');
    assert.equal(brandMark.children[0].tagName, 'img');
    assert.equal(brandMark.children[0].getAttribute('src'), '/assets/brand-icon.png');
    assert.equal(brandMark.children[0].alt, '');
    iconHost.destroy();
  });
});

describe('UI13 Seam U1-D — PRG-02 Lifecycle Fixes (M1, L1, M2)', () => {
  test('M1: successful teacher login hands off smoothly through slow session/data resolution with single Overlay A and zero flicker', async () => {
    const doc = createFakeDomDocument();
    const clock = createFakeClock();
    const rootEl = doc.createElement('div');
    rootEl.setAttribute('data-zone', 'P');
    const controller = createGlobalProgressController({
      defaultDelayMs: 180,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    let activeRoute = { id: 'login', path: '/login', found: true, access: 'public', title: 'เข้าสู่ระบบครู' };
    let authState = { status: AUTH_STATUS.UNAUTHENTICATED, uid: null, error: null };
    let authListener = null;
    let resolveSignIn;

    const fakeAuthService = {
      configured: true,
      getAuthState: () => authState,
      registerCleanup: () => () => {},
      subscribeAuthState(fn) {
        authListener = fn;
        fn(authState);
        return () => {};
      },
      signInWithPassword: () =>
        new Promise((resolve) => {
          resolveSignIn = resolve;
        }),
    };

    let capturedLoginProps = null;
    const runtime = createTeacherRuntime({
      rootEl,
      appTitle: 'ระบบจัดการคะแนนรายวิชา',
      schoolName: 'โรงเรียนทดสอบ',
      progressController: controller,
      getActiveRoute: () => activeRoute,
      routeNeedsAuthBootstrap: (r) => Boolean(r?.found && (r.id === 'login' || r.access === 'teacher')),
      renderCurrentRoute: () => {},
      navigate: () => {},
      buildChunkErrorView: () => doc.createElement('section'),
      loadAuthService: async () => ({ getDefaultAuthService: () => fakeAuthService }),
      loadLoginView: async () => ({
        buildLoginView(props) {
          capturedLoginProps = props;
          return doc.createElement('section');
        },
      }),
      doc,
    });

    await runtime.ensureAuthBootstrapped();
    await runtime.ensureLoginViewLoaded();
    runtime.renderAuthRoute(activeRoute, authState, { renderMode: 'page' });
    assert.ok(capturedLoginProps?.onPasswordSignIn);

    const overlayStates = [];
    const settledEvents = [];
    const startedScopes = [];
    controller.subscribe((ev) => {
      if (ev.type === 'start') startedScopes.push(ev.scope);
      if (ev.type === 'settle') settledEvents.push({ scope: ev.scope, status: ev.status });
      const state = runtime.loadingHost.fullscreenEl.getAttribute('data-state');
      if (overlayStates[overlayStates.length - 1] !== state) overlayStates.push(state);
    });

    // 1. User clicks login -> PENDING immediately, then after 180ms Overlay A becomes visible
    const signInPromise = capturedLoginProps.onPasswordSignIn({ password: 'Password!123' });
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'hidden');
    clock.flushAll();
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'visible');

    // 2. Password accepted; auth emits AUTH_STATUS.LOADING while the course data (admin.data) loads
    authState = { status: AUTH_STATUS.LOADING, uid: 'teacher_a', error: null };
    authListener(authState);
    resolveSignIn();
    await signInPromise;

    // Overlay A must stay continuously visible; auth-bootstrap must NOT start a competing op
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'visible');
    assert.equal(startedScopes.includes('auth-bootstrap'), false);
    assert.equal(controller.isBusy('teacher-login'), true);

    // 3. Data load resolves AUTH_STATUS.TEACHER -> single SUCCESS settle and clean hide
    authState = { status: AUTH_STATUS.TEACHER, uid: 'teacher_a', role: 'teacher', error: null };
    authListener(authState);

    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'hidden');
    assert.equal(capturedLoginProps.uiState.submitting, false);
    assert.deepEqual(overlayStates, ['hidden', 'visible', 'hidden']);
    assert.deepEqual(settledEvents, [{ scope: 'teacher-login', status: LOADING_STATUS.SUCCESS }]);
    runtime.loadingHost.destroy();
  });

  test('M1: login error, unauthorized teacher, and mid-login navigate-away settle honestly and never stick Overlay A', async () => {
    const doc = createFakeDomDocument();
    const clock = createFakeClock();
    const rootEl = doc.createElement('div');
    rootEl.setAttribute('data-zone', 'P');
    const controller = createGlobalProgressController({
      defaultDelayMs: 180,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });

    const loginRoute = { id: 'login', path: '/login', found: true, access: 'public', title: 'เข้าสู่ระบบครู' };
    const studentRoute = { id: 'student-lookup', path: '/', found: true, access: 'public', title: 'ตรวจสอบคะแนน' };
    let activeRoute = loginRoute;
    let authState = { status: AUTH_STATUS.UNAUTHENTICATED, uid: null, error: null };
    let authListener = null;
    let nextSignInBehavior = 'reject';

    const fakeAuthService = {
      configured: true,
      getAuthState: () => authState,
      registerCleanup: () => () => {},
      subscribeAuthState(fn) {
        authListener = fn;
        fn(authState);
        return () => {};
      },
      async signInWithPassword() {
        if (nextSignInBehavior === 'reject') throw new Error('auth/wrong-password');
        return { user: { uid: 'u1' } };
      },
    };

    let loginProps = null;
    const runtime = createTeacherRuntime({
      rootEl,
      appTitle: 'ระบบจัดการคะแนนรายวิชา',
      schoolName: 'โรงเรียนทดสอบ',
      progressController: controller,
      getActiveRoute: () => activeRoute,
      routeNeedsAuthBootstrap: (r) => Boolean(r?.found && (r.id === 'login' || r.access === 'teacher')),
      renderCurrentRoute: () => {},
      navigate: () => {},
      buildChunkErrorView: () => doc.createElement('section'),
      loadAuthService: async () => ({ getDefaultAuthService: () => fakeAuthService }),
      loadLoginView: async () => ({
        buildLoginView(props) {
          loginProps = props;
          return doc.createElement('section');
        },
      }),
      doc,
    });

    await runtime.ensureAuthBootstrapped();
    await runtime.ensureLoginViewLoaded();
    runtime.renderAuthRoute(activeRoute, authState, { renderMode: 'page' });

    const settled = [];
    controller.subscribe((ev) => {
      if (ev.type === 'settle' && ev.scope === 'teacher-login') settled.push(ev.status);
    });

    // Case A: signInWithPassword rejects -> ERROR, Overlay A hidden, submitting cleared
    nextSignInBehavior = 'reject';
    await loginProps.onPasswordSignIn({ password: 'wrong' });
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'hidden');
    assert.equal(loginProps.uiState.submitting, false);

    // Case B: signIn succeeds then role resolves UNAUTHORIZED_TEACHER -> ERROR, never stuck
    nextSignInBehavior = 'resolve';
    await loginProps.onPasswordSignIn({ password: 'ok' });
    clock.flushAll();
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'visible');
    authState = { status: AUTH_STATUS.UNAUTHORIZED_TEACHER, uid: 'u1', error: null };
    authListener(authState);
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'hidden');
    assert.equal(loginProps.uiState.submitting, false);

    // Case C: user navigates back to '/' while post-login data load is still pending -> CANCELLED
    authState = { status: AUTH_STATUS.LOADING, uid: 'u1', error: null };
    await loginProps.onPasswordSignIn({ password: 'ok' });
    clock.flushAll();
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'visible');
    activeRoute = studentRoute;
    runtime.syncAuthBootstrapOp(studentRoute);
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'hidden');
    assert.equal(loginProps.uiState.submitting, false);

    assert.deepEqual(settled, [LOADING_STATUS.ERROR, LOADING_STATUS.ERROR, LOADING_STATUS.CANCELLED]);
    runtime.loadingHost.destroy();
  });

  test('L1: auth-bootstrap and lazy chunk ops report honest CANCELLED / ERROR / SUCCESS terminal statuses', async () => {
    const doc = createFakeDomDocument();
    const rootEl = doc.createElement('div');
    rootEl.setAttribute('data-zone', 'P');
    const controller = createGlobalProgressController({ defaultDelayMs: 0 });

    const loginRoute = { id: 'login', path: '/login', found: true, access: 'public', title: 'เข้าสู่ระบบครู' };
    const studentRoute = { id: 'student-lookup', path: '/', found: true, access: 'public', title: 'ตรวจสอบคะแนน' };
    let activeRoute = loginRoute;
    let resolveLoginChunk;
    let rejectAuthLoad;

    const settled = [];
    controller.subscribe((ev) => {
      if (ev.type === 'settle') settled.push({ scope: ev.scope, status: ev.status });
    });

    const runtime = createTeacherRuntime({
      rootEl,
      appTitle: 'ระบบจัดการคะแนนรายวิชา',
      schoolName: 'โรงเรียนทดสอบ',
      progressController: controller,
      getActiveRoute: () => activeRoute,
      routeNeedsAuthBootstrap: (r) => Boolean(r?.found && (r.id === 'login' || r.access === 'teacher')),
      renderCurrentRoute: () => {},
      navigate: () => {},
      buildChunkErrorView: () => doc.createElement('section'),
      loadAuthService: () =>
        new Promise((_resolve, reject) => {
          rejectAuthLoad = reject;
        }),
      loadLoginView: () =>
        new Promise((resolve) => {
          resolveLoginChunk = resolve;
        }),
      doc,
    });

    // 1. Cold auth-bootstrap adopted from main.js, then user leaves /login -> CANCELLED (not SUCCESS)
    const coldOp = controller.start({ scope: 'auth-bootstrap', variant: OVERLAY_VARIANT.FULLSCREEN });
    runtime.adoptAuthBootstrapOp(coldOp.opId);
    activeRoute = studentRoute;
    runtime.syncAuthBootstrapOp(studentRoute);
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'hidden');

    // 2. Auth chunk failure on /login -> ERROR (not SUCCESS)
    activeRoute = loginRoute;
    const bootPromise = runtime.ensureAuthBootstrapped();
    rejectAuthLoad(new Error('network-chunk-error'));
    await bootPromise;
    assert.equal(runtime.loadingHost.fullscreenEl.getAttribute('data-state'), 'hidden');

    // 3. Lazy login chunk resolves AFTER user already navigated away to '/' -> CANCELLED (not SUCCESS)
    const chunkPromise = runtime.ensureLoginViewLoaded();
    activeRoute = studentRoute;
    resolveLoginChunk({ buildLoginView: () => doc.createElement('section') });
    await chunkPromise;

    assert.deepEqual(settled, [
      { scope: 'auth-bootstrap', status: LOADING_STATUS.CANCELLED },
      { scope: 'auth-bootstrap', status: LOADING_STATUS.ERROR },
      { scope: 'route-chunk', status: LOADING_STATUS.CANCELLED },
    ]);
    runtime.loadingHost.destroy();
  });

  test('M2: Student Dashboard uses single unified progressController and never re-subscribes or leaks after unmount()', async () => {
    const prevDoc = globalThis.document;
    const fakeDoc = createFakeDomDocument();
    globalThis.document = fakeDoc;

    try {
      const baseController = createGlobalProgressController({ defaultDelayMs: 0 });
      let activeSubscribers = 0;
      const settled = [];
      baseController.subscribe((ev) => {
        if ((ev.type === 'settle' || ev.type === 'cancel') && ev.scope === 'student-lookup') {
          settled.push(ev.status);
        }
      });

      const trackedController = {
        ...baseController,
        subscribe(fn) {
          activeSubscribers += 1;
          const unsub = baseController.subscribe(fn);
          let disposed = false;
          return () => {
            if (!disposed) {
              disposed = true;
              activeSubscribers -= 1;
              unsub();
            }
          };
        },
      };

      let resolveLookup;
      const serviceFactory = () => ({
        loadPublishedStructure: async () => null,
        lookupPublicScore: () =>
          new Promise((resolve) => {
            resolveLookup = resolve;
          }),
      });

      const page = createStudentDashboardPageController({
        serviceFactory,
        progressController: trackedController,
      });

      // Cold mount -> exactly 1 progress subscriber
      page.mount();
      assert.equal(activeSubscribers, 1);

      // Start lookup, then unmount BEFORE lookup resolves -> cancels op and clears subscriber
      const lookup1 = page.runner.submitLookup('00101');
      assert.equal(baseController.isBusy('student-lookup'), true);
      page.unmount();
      assert.equal(activeSubscribers, 0);
      assert.equal(baseController.isBusy('student-lookup'), false);

      // Resolving stale lookup after unmount must NOT re-subscribe or start new ops
      resolveLookup({ found: false, publicScore: null, publishedStructure: null });
      await lookup1;
      assert.equal(activeSubscribers, 0);
      assert.equal(baseController.isBusy('student-lookup'), false);

      // Re-mount (e.g. after /login -> /) uses the exact same unified controller lifecycle
      page.mount();
      assert.equal(activeSubscribers, 1);
      const lookup2 = page.runner.submitLookup('00102');
      assert.equal(baseController.isBusy('student-lookup'), true);
      resolveLookup({ found: false, publicScore: null, publishedStructure: null });
      await lookup2;
      assert.equal(baseController.isBusy('student-lookup'), false);

      page.unmount();
      assert.equal(activeSubscribers, 0);
      assert.deepEqual(settled, [LOADING_STATUS.CANCELLED, LOADING_STATUS.SUCCESS]);
    } finally {
      globalThis.document = prevDoc;
    }
  });
});
