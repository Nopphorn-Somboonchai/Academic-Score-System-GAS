import { buildProgressBar, updateProgressBar } from './progress.js';
import { createContentLoadingOverlay } from './loading.js';
import { LOADING_STATUS, OVERLAY_VARIANT, PROGRESS_MODE } from '../utils/progress-constants.js';

// UI13 / PRG-04 — teacher-only adapter (lazy teacher chunks only, never the Student Entry).
// Binds an optional service onProgress callback to the shared progress controller and renders
// the existing Overlay B (content) / Overlay C (workbench) / inline progress bar in place.

const VALID_MODES = new Set(Object.values(PROGRESS_MODE));

function toPatch(payload) {
  const patch = {};
  if (VALID_MODES.has(payload.mode)) patch.mode = payload.mode;
  if (typeof payload.label === 'string' && payload.label.trim() !== '') patch.label = payload.label;
  if (typeof payload.detail === 'string') patch.detail = payload.detail;
  if (Number.isFinite(payload.total)) patch.total = payload.total;
  if (Number.isFinite(payload.completed)) patch.completed = payload.completed;
  if (payload.finalized === true) patch.finalized = true;
  return patch;
}

// Honest view of a scope snapshot: never 100% while work remains or finalization is pending.
export function toProgressView(snapshot, payload = null, fallbackLabel = '') {
  if (!snapshot || !snapshot.busy) {
    return {
      label: fallbackLabel,
      detail: '',
      mode: PROGRESS_MODE.INDETERMINATE,
      percent: null,
      finalizing: false,
      status: LOADING_STATUS.LOADING,
      visible: true,
    };
  }
  const incomplete =
    Number.isFinite(snapshot.total) && Number.isFinite(snapshot.completed) && snapshot.completed < snapshot.total;
  // Finalizing only when the service says so, or every unit is done but finalization is still held.
  const finalizing = payload?.finalizing === true || (Boolean(snapshot.finalizing) && !incomplete);
  let percent = typeof snapshot.percent === 'number' ? snapshot.percent : null;
  if (percent !== null && (incomplete || finalizing)) percent = Math.min(percent, 99);
  return {
    label: snapshot.label || fallbackLabel,
    detail: snapshot.detail || '',
    mode: percent === null ? PROGRESS_MODE.INDETERMINATE : snapshot.mode,
    percent,
    finalizing,
    status: snapshot.status,
    visible: Boolean(snapshot.visible),
  };
}

export function createPageProgress({ controller = null, zone = 'T', doc = globalThis.document } = {}) {
  const variant = zone === 'W' ? OVERLAY_VARIANT.WORKBENCH : OVERLAY_VARIANT.CONTENT;
  const slots = new Map();
  const payloads = new Map();
  const outcomes = new Map();
  const scopes = new Set();
  let unsubscribe = null;

  function currentView(scope, fallbackLabel) {
    const snap = controller ? controller.getSnapshot(scope) : null;
    return toProgressView(snap, payloads.get(scope), fallbackLabel);
  }

  function handleEvent(event) {
    const slot = slots.get(event.scope);
    if (!slot || slot.element.isConnected === false) return;
    if (event.type !== 'start' && event.type !== 'visible' && event.type !== 'update') return;
    slot.render(toProgressView(event.snapshot, payloads.get(event.scope), slot.fallbackLabel));
  }

  function attach() {
    if (!controller || unsubscribe) return;
    unsubscribe = controller.subscribe(handleEvent);
  }

  function detach() {
    unsubscribe?.();
    unsubscribe = null;
    slots.clear();
    payloads.clear();
    outcomes.clear();
    if (controller) {
      for (const scope of scopes) controller.cancelScope(scope);
    }
    scopes.clear();
  }

  function begin(scope, { label = '', detail = '', mode = PROGRESS_MODE.INDETERMINATE, hold = false } = {}) {
    payloads.delete(scope);
    outcomes.delete(scope);
    if (!controller) {
      const noop = () => {};
      return Object.freeze({ onProgress: noop, succeed: noop, fail: noop, cancel: noop, isActive: () => false });
    }
    scopes.add(scope);
    const { opId } = controller.start({
      scope,
      supersede: true,
      variant,
      mode,
      label,
      detail,
      holdBeforeFinalization: hold,
    });
    const isActive = () => controller.isActive(opId);
    let last = null;
    return Object.freeze({
      onProgress(payload) {
        if (!payload || typeof payload !== 'object' || !isActive()) return;
        last = payload;
        payloads.set(scope, payload);
        controller.update(opId, toPatch(payload));
      },
      succeed() {
        if (isActive()) controller.complete(opId);
      },
      fail(error = null) {
        if (!isActive()) return;
        if (last && typeof last.detail === 'string' && last.detail.trim() !== '') {
          outcomes.set(scope, last.detail.trim());
        }
        controller.fail(opId, error);
      },
      cancel() {
        if (isActive()) controller.cancel(opId);
      },
      isActive,
    });
  }

  function register(scope, fallbackLabel, element, render) {
    const slot = { element, fallbackLabel, render };
    slots.set(scope, slot);
    render(currentView(scope, fallbackLabel));
    return element;
  }

  // Overlay B (Zone T) / Overlay C (Zone W) over an existing loading card.
  function overlay(scope, { label = '', id = '' } = {}) {
    const view = currentView(scope, label);
    const handle = createContentLoadingOverlay({ id, label: view.label, zone, visible: view.visible, doc });
    handle.element.setAttribute('data-progress-scope', scope);
    return register(scope, label, handle.element, (v) => handle.update(v));
  }

  // Inline bar for refresh / mutations (solid workbench variant in Zone W).
  function bar(scope, { label = '', id = '' } = {}) {
    const handle = buildProgressBar({
      id,
      label,
      variant: zone === 'W' ? 'workbench' : 'default',
      documentRef: doc,
    });
    handle.element.className += ' kt-loading-ui';
    handle.element.setAttribute('data-progress-scope', scope);
    return register(scope, label, handle.element, (v) => {
      handle.element.hidden = !v.visible;
      updateProgressBar(handle, v);
    });
  }

  return Object.freeze({
    attach,
    detach,
    begin,
    overlay,
    bar,
    outcome: (scope) => outcomes.get(scope) || '',
    clearOutcome: (scope) => outcomes.delete(scope),
  });
}
