import { LOADING_STATUS, PROGRESS_MODE } from '../utils/progress-constants.js';

const DEFAULT_ARIA_LABEL = 'ความคืบหน้าการดำเนินการ';
const DEFAULT_FINALIZING_TEXT = 'กำลังยืนยันผลและบันทึกประวัติ...';

function nonEmpty(value) {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : '';
}

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.min(100, Math.max(0, Math.round(value)));
}

export function createEl(tag, options = {}, doc = globalThis.document) {
  const el = doc.createElement(tag);
  if (options.className) el.className = options.className;
  if (options.text !== undefined) el.textContent = options.text;
  if (options.attrs) {
    for (const [k, v] of Object.entries(options.attrs)) {
      if (v !== null && v !== undefined && v !== '') el.setAttribute(k, String(v));
    }
  }
  return el;
}

export function buildProgressBar({
  id = '',
  label = '',
  detail = '',
  mode = PROGRESS_MODE.INDETERMINATE,
  percent = null,
  status = LOADING_STATUS.LOADING,
  variant = 'default',
  ariaLabel = '',
  showMeta = true,
  documentRef = null,
} = {}) {
  const doc = documentRef || globalThis.document;
  const resolvedVariant = variant === 'workbench' || variant === 'topbar' ? variant : 'default';
  const cleanId = nonEmpty(id);

  const element = createEl(
    'div',
    {
      className: `kt-progress kt-progress--${resolvedVariant}`,
      attrs: {
        'data-progress-variant': resolvedVariant,
        'data-zone-solid': resolvedVariant === 'workbench' ? 'true' : null,
        id: cleanId || null,
      },
    },
    doc
  );

  let labelEl = null;
  let detailEl = null;
  const labelId = showMeta && cleanId ? `${cleanId}-label` : '';

  if (showMeta) {
    const meta = createEl('div', { className: 'kt-progress-meta' }, doc);
    labelEl = createEl('span', { className: 'kt-progress-label', attrs: { id: labelId || null } }, doc);
    detailEl = createEl(
      'span',
      { className: 'kt-progress-detail', attrs: { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' } },
      doc
    );
    meta.append(labelEl, detailEl);
    element.append(meta);
  }

  const track = createEl(
    'div',
    {
      className: 'kt-progress-track',
      attrs: {
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': '100',
        'aria-labelledby': labelId || null,
        'aria-label': labelId ? null : nonEmpty(ariaLabel) || nonEmpty(label) || DEFAULT_ARIA_LABEL,
      },
    },
    doc
  );

  const fill = createEl('div', { className: 'kt-progress-fill', attrs: { 'aria-hidden': 'true' } }, doc);
  track.append(fill);
  element.append(track);

  const handle = Object.freeze({ element, track, fill, labelEl, detailEl });
  updateProgressBar(handle, { label, detail, mode, percent, status, finalizing: false });
  return handle;
}

export function updateProgressBar(handle, state = {}) {
  if (!handle || !handle.element || !handle.track || !handle.fill) return false;
  const { element, track, fill, labelEl, detailEl } = handle;
  const set = (el, k, v) => el.setAttribute(k, String(v));

  const isFinalizing = state.finalizing === true;
  const finalText = nonEmpty(state.finalizationText) || DEFAULT_FINALIZING_TEXT;
  const rawDetail = typeof state.detail === 'string' ? state.detail : null;
  const cleanDetail = nonEmpty(rawDetail);
  const finalMsg = cleanDetail
    ? cleanDetail.includes(finalText)
      ? cleanDetail
      : `${cleanDetail} · ${finalText}`
    : finalText;

  if (labelEl && typeof state.label === 'string') labelEl.textContent = state.label;
  if (detailEl) {
    if (isFinalizing) detailEl.textContent = finalMsg;
    else if (rawDetail !== null) detailEl.textContent = rawDetail;
  }
  if (nonEmpty(state.status)) set(element, 'data-progress-status', state.status);

  const effectiveMode =
    state.mode || (Object.hasOwn(state, 'percent') ? PROGRESS_MODE.COMMITTED_BATCH : PROGRESS_MODE.INDETERMINATE);
  const clamped = effectiveMode === PROGRESS_MODE.INDETERMINATE ? null : clampPercent(state.percent);
  const detValue = isFinalizing ? Math.min(99, clamped ?? 99) : clamped;

  if (detValue !== null) {
    set(element, 'data-progress-mode', 'determinate');
    if (isFinalizing) set(element, 'data-progress-phase', 'finalizing');
    else element.removeAttribute('data-progress-phase');
    set(track, 'aria-valuenow', detValue);
    fill.style.width = `${detValue}%`;
    set(track, 'aria-valuetext', isFinalizing ? finalMsg : cleanDetail || `${detValue}%`);
  } else {
    element.removeAttribute('data-progress-phase');
    set(element, 'data-progress-mode', 'indeterminate');
    track.removeAttribute('aria-valuenow');
    fill.style.width = '';
    set(
      track,
      'aria-valuetext',
      cleanDetail || nonEmpty(state.label) || nonEmpty(detailEl?.textContent) || nonEmpty(labelEl?.textContent) || 'กำลังดำเนินการ'
    );
  }
  return true;
}
