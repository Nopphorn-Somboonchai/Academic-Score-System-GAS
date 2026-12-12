import { LOADING_STATUS, OVERLAY_VARIANT, PROGRESS_MODE } from './progress-constants.js';

export { LOADING_STATUS, OVERLAY_VARIANT, PROGRESS_MODE };

const freeze = Object.freeze;
const VALID_MODES = new Set(Object.values(PROGRESS_MODE));
const VALID_VARIANTS = new Set(Object.values(OVERLAY_VARIANT));

function cleanStr(value, fallback = '') {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : fallback;
}

function toFiniteNonNeg(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null;
}

function clampCount(value, max = null) {
  const safe = toFiniteNonNeg(value);
  if (safe === null) return 0;
  const intVal = Math.floor(safe);
  return max !== null ? Math.min(intVal, max) : intVal;
}

function computeHonestProgress(op) {
  if (op.mode === PROGRESS_MODE.INDETERMINATE) {
    return { completed: null, total: null, percent: null, finalizing: false };
  }
  const total = toFiniteNonNeg(op.total);
  if (total === null || total === 0) {
    return { completed: total === 0 ? 0 : null, total, percent: null, finalizing: false };
  }
  const completed = Math.min(toFiniteNonNeg(op.completed) ?? 0, total);
  let percent = Math.min(100, Math.max(0, Math.round((completed / total) * 100)));
  const finalizing = Boolean(op.holdBeforeFinalization && !op.finalized && percent >= 100);
  if (finalizing) percent = 99;
  return { completed, total, percent, finalizing };
}

const EMPTY_SNAPSHOT = {
  status: LOADING_STATUS.IDLE,
  busy: false,
  visible: false,
  activeCount: 0,
  activeOpId: null,
  variant: null,
  mode: PROGRESS_MODE.INDETERMINATE,
  label: '',
  detail: '',
  completed: null,
  total: null,
  percent: null,
  finalizing: false,
  finalized: false,
  error: null,
};

function makeSnapshot(scope, overrides = null) {
  return freeze({ ...EMPTY_SNAPSHOT, scope, ...overrides });
}

export function createGlobalProgressController({
  defaultDelayMs = 200,
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = (id) => clearTimeout(id),
  onSubscriberError = null,
} = {}) {
  const baseDelay = toFiniteNonNeg(defaultDelayMs) ?? 200;
  let nextSeq = 1;
  const scopes = new Map();
  const opIndex = new Map();
  const listeners = new Set();
  const normScope = (s) => cleanStr(s, 'global');

  function getScopeOps(scope, create = false) {
    let map = scopes.get(scope);
    if (!map && create) {
      map = new Map();
      scopes.set(scope, map);
    }
    return map || null;
  }

  function snapshotFromOp(op, overrides) {
    return makeSnapshot(op.scope, {
      variant: op.variant,
      mode: op.mode,
      label: op.label,
      detail: op.detail,
      ...computeHonestProgress(op),
      finalized: op.finalized,
      ...overrides,
    });
  }

  function buildScopeSnapshot(scope) {
    const scopeMap = getScopeOps(scope);
    if (!scopeMap || scopeMap.size === 0) return makeSnapshot(scope);
    let visible = false;
    let latest = null;
    for (const op of scopeMap.values()) {
      if (op.visible) visible = true;
      latest = op;
    }
    return snapshotFromOp(latest, {
      status: visible ? LOADING_STATUS.LOADING : LOADING_STATUS.PENDING,
      busy: true,
      visible,
      activeCount: scopeMap.size,
      activeOpId: latest.opId,
    });
  }

  function getGlobalSnapshot() {
    let activeCount = 0;
    let visible = false;
    const scopeSnapshots = {};
    for (const name of scopes.keys()) {
      const snap = buildScopeSnapshot(name);
      scopeSnapshots[name] = snap;
      activeCount += snap.activeCount;
      if (snap.visible) visible = true;
    }
    return freeze({
      busy: activeCount > 0,
      visible,
      activeCount,
      status: activeCount === 0 ? LOADING_STATUS.IDLE : visible ? LOADING_STATUS.LOADING : LOADING_STATUS.PENDING,
      scopes: freeze(scopeSnapshots),
    });
  }

  function emit(type, scope, opId, status, snapshot, error = null) {
    if (listeners.size === 0) return;
    const event = freeze({ type, scope, opId, status, snapshot, error, global: getGlobalSnapshot() });
    for (const fn of [...listeners]) safeInvokeProgress(fn, event, onSubscriberError);
  }

  function removeActiveOp(op) {
    if (op.timerId !== null) {
      try {
        clearTimer(op.timerId);
      } catch {
        // Keep timer cleanup fault-tolerant.
      }
      op.timerId = null;
    }
    opIndex.delete(op.opId);
    const map = getScopeOps(op.scope);
    if (map) {
      map.delete(op.opId);
      if (map.size === 0) scopes.delete(op.scope);
    }
  }

  function applyCompleted(op, value, allowDecrease = false) {
    const next = toFiniteNonNeg(value);
    if (next === null) return;
    const val = allowDecrease ? next : Math.max(op.completed ?? 0, next);
    op.completed = op.total !== null ? Math.min(val, op.total) : val;
  }

  function applyOpPatch(op, patch, isStart = false) {
    if (!patch || typeof patch !== 'object') return;
    if (VALID_MODES.has(patch.mode)) op.mode = patch.mode;
    if (VALID_VARIANTS.has(patch.variant)) op.variant = patch.variant;
    if (typeof patch.label === 'string') op.label = patch.label;
    if (typeof patch.detail === 'string') op.detail = patch.detail;
    if (patch.holdBeforeFinalization !== undefined) op.holdBeforeFinalization = Boolean(patch.holdBeforeFinalization);
    if (!isStart && patch.finalized === true) op.finalized = true;
    const nextTotal = toFiniteNonNeg(patch.total);
    if (nextTotal !== null) op.total = nextTotal;
    if (patch.completed !== undefined) applyCompleted(op, patch.completed, isStart || patch.allowDecrease === true);
  }

  function cancelActiveInScope(scopeName) {
    const map = getScopeOps(scopeName);
    if (!map || map.size === 0) return 0;
    const ops = [...map.values()];
    for (const op of ops) {
      removeActiveOp(op);
      emit('cancel', scopeName, op.opId, LOADING_STATUS.CANCELLED, buildScopeSnapshot(scopeName));
    }
    return ops.length;
  }

  function emitCleanupIdle(scopeName, opId) {
    emit('cleanup', scopeName, opId, LOADING_STATUS.CLEANUP, makeSnapshot(scopeName, { status: LOADING_STATUS.CLEANUP }));
    emit('idle', scopeName, opId, LOADING_STATUS.IDLE, makeSnapshot(scopeName));
  }

  function start(options = {}) {
    const scope = normScope(options.scope);
    if (options.supersede === true) cancelActiveInScope(scope);
    const opId = `op_${nextSeq++}`;
    const delayMs = options.immediate === true ? 0 : (toFiniteNonNeg(options.delayMs) ?? baseDelay);

    const op = {
      opId,
      scope,
      variant: null,
      mode: PROGRESS_MODE.INDETERMINATE,
      label: '',
      detail: '',
      completed: null,
      total: null,
      holdBeforeFinalization: false,
      finalized: false,
      visible: delayMs === 0,
      timerId: null,
    };
    applyOpPatch(op, options, true);

    getScopeOps(scope, true).set(opId, op);
    opIndex.set(opId, op);

    if (delayMs > 0) {
      op.timerId = setTimer(() => {
        if (!opIndex.has(opId)) return;
        op.timerId = null;
        op.visible = true;
        emit('visible', scope, opId, LOADING_STATUS.LOADING, buildScopeSnapshot(scope));
      }, delayMs);
    }

    emit('start', scope, opId, op.visible ? LOADING_STATUS.LOADING : LOADING_STATUS.PENDING, buildScopeSnapshot(scope));
    return freeze({ opId, scope });
  }

  function update(opId, patch = {}) {
    const op = opIndex.get(opId);
    if (!op) return false;
    applyOpPatch(op, patch, false);
    const snap = buildScopeSnapshot(op.scope);
    emit('update', op.scope, opId, snap.status, snap);
    return true;
  }

  function settleOp(opId, status, error = null, patch = null) {
    const op = opIndex.get(opId);
    if (!op) return false;
    if (patch && typeof patch === 'object') {
      if (typeof patch.label === 'string') op.label = patch.label;
      if (typeof patch.detail === 'string') op.detail = patch.detail;
      if (patch.completed !== undefined) applyCompleted(op, patch.completed, false);
    }
    const isIncompleteDeterminate =
      status === LOADING_STATUS.SUCCESS &&
      op.mode !== PROGRESS_MODE.INDETERMINATE &&
      op.total !== null &&
      op.total > 0 &&
      (op.completed ?? 0) < op.total;
    const effectiveStatus = isIncompleteDeterminate ? LOADING_STATUS.ERROR : status;
    if (effectiveStatus === LOADING_STATUS.SUCCESS) op.finalized = true;

    const scopeName = op.scope;
    const terminal = snapshotFromOp(op, { status: effectiveStatus, error });
    removeActiveOp(op);

    if (getScopeOps(scopeName)?.size) {
      emit('settle', scopeName, opId, effectiveStatus, buildScopeSnapshot(scopeName), error);
      return true;
    }

    emit('settle', scopeName, opId, effectiveStatus, terminal, error);
    emitCleanupIdle(scopeName, opId);
    return true;
  }

  function cancelScope(scope) {
    const scopeName = normScope(scope);
    const count = cancelActiveInScope(scopeName);
    if (count > 0) emitCleanupIdle(scopeName, null);
    return count;
  }

  function cleanupAll() {
    for (const name of [...scopes.keys()]) cancelScope(name);
  }

  async function runOperation(config, fn) {
    const { opId, scope } = start(config);
    const ctx = freeze({ opId, scope, isActive: () => opIndex.has(opId), update: (p) => update(opId, p) });
    try {
      const result = await fn(ctx);
      if (opIndex.has(opId)) settleOp(opId, LOADING_STATUS.SUCCESS);
      return result;
    } catch (err) {
      if (opIndex.has(opId)) settleOp(opId, LOADING_STATUS.ERROR, err);
      throw err;
    }
  }

  const getSnapshot = (scope) => (scope ? buildScopeSnapshot(normScope(scope)) : getGlobalSnapshot());

  return freeze({
    start,
    update,
    complete: (opId, patch = null) => settleOp(opId, LOADING_STATUS.SUCCESS, null, patch),
    fail: (opId, error = null, patch = null) => settleOp(opId, LOADING_STATUS.ERROR, error, patch),
    cancel: (opId) => settleOp(opId, LOADING_STATUS.CANCELLED),
    finish: (opId) => settleOp(opId, LOADING_STATUS.SUCCESS),
    cancelScope,
    cleanupAll,
    runOperation,
    isActive: (opId) => opIndex.has(opId),
    isBusy: (scope) => (scope ? Boolean(getScopeOps(normScope(scope))?.size) : opIndex.size > 0),
    isVisible: (scope) => getSnapshot(scope).visible,
    getSnapshot,
    getGlobalSnapshot,
    subscribe(listener) {
      if (typeof listener !== 'function') return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
}

export function safeInvokeProgress(onProgress, payload, onCallbackError = null) {
  if (typeof onProgress !== 'function') return false;
  try {
    onProgress(payload);
    return true;
  } catch (err) {
    if (typeof onCallbackError === 'function') {
      try {
        onCallbackError(err);
      } catch {
        // Isolate observer error handler failures.
      }
    }
    return false;
  }
}

export async function runTrackedParallel(
  tasks = [],
  { onProgress = null, settleAll = false, onCallbackError = null } = {}
) {
  const list = Array.isArray(tasks) ? tasks : [];
  const total = list.length;
  if (total === 0) {
    safeInvokeProgress(
      onProgress,
      Object.freeze({ mode: PROGRESS_MODE.TASK_BASED, completed: 0, total: 0, failed: 0, percent: null, finalized: true }),
      onCallbackError
    );
    return [];
  }

  let completed = 0;
  let failed = 0;
  const notify = () => {
    const percent = Math.min(100, Math.max(0, Math.round((completed / total) * 100)));
    safeInvokeProgress(
      onProgress,
      Object.freeze({
        mode: PROGRESS_MODE.TASK_BASED,
        completed,
        total,
        failed,
        percent,
        finalized: completed === total && failed === 0,
      }),
      onCallbackError
    );
  };

  const wrapped = list.map((task) => {
    let taskPromise;
    try {
      taskPromise = Promise.resolve(typeof task === 'function' ? task() : task);
    } catch (syncError) {
      taskPromise = Promise.reject(syncError);
    }
    return taskPromise.then(
      (value) => {
        completed += 1;
        notify();
        return value;
      },
      (reason) => {
        completed += 1;
        failed += 1;
        notify();
        throw reason;
      }
    );
  });

  return settleAll ? Promise.allSettled(wrapped) : Promise.all(wrapped);
}

export function formatBatchProgress(stats = {}) {
  if (!stats || typeof stats !== 'object') return 'กำลังดำเนินการ...';
  if (stats.mode === PROGRESS_MODE.INDETERMINATE) {
    return cleanStr(stats.label, 'กำลังดำเนินการ...');
  }
  if (stats.mode === PROGRESS_MODE.TASK_BASED) {
    const total = clampCount(stats.total);
    const completed = clampCount(stats.completed, total);
    return `${cleanStr(stats.actionLabel, 'เสร็จแล้ว')} ${completed} จาก ${total} ${cleanStr(stats.unitLabel, 'ขั้นตอน')}`;
  }

  const verb = cleanStr(stats.verb, 'บันทึกสำเร็จ');
  const itemUnit = cleanStr(stats.itemUnit, 'คน');
  const batchUnit = cleanStr(stats.batchUnit, 'ชุด');
  const totalItems = clampCount(stats.totalItems ?? stats.total);
  const completedItems = clampCount(stats.completedItems ?? stats.completed, totalItems);
  const failedItems = clampCount(stats.failedItems);
  const uncertainItems = clampCount(stats.uncertainItems);

  const parts = [`${verb} ${completedItems} จาก ${totalItems} ${itemUnit}`];
  if (failedItems > 0 || uncertainItems > 0) {
    if (failedItems > 0) parts.push(`ล้มเหลว ${failedItems} ${itemUnit}`);
    if (uncertainItems > 0) parts.push(`ไม่สามารถยืนยันผลได้ ${uncertainItems} ${itemUnit}`);
    const fallbackNotStarted = Math.max(0, totalItems - completedItems - failedItems - uncertainItems);
    const notStarted =
      stats.notStartedItems !== undefined ? clampCount(stats.notStartedItems, totalItems) : fallbackNotStarted;
    if (notStarted > 0) parts.push(`ยังไม่เริ่ม ${notStarted} ${itemUnit}`);
  } else {
    const totalBatches = clampCount(stats.totalBatches);
    if (totalBatches > 0) {
      parts.push(`สำเร็จ ${clampCount(stats.completedBatches, totalBatches)} จาก ${totalBatches} ${batchUnit}`);
    }
  }
  return parts.join(' · ');
}
