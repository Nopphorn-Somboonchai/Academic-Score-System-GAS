import { buildProgressBar, createEl, updateProgressBar } from './progress.js';
import { OVERLAY_VARIANT, PROGRESS_MODE } from '../utils/progress-constants.js';

export { createEl };

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createBrandMarkSvg({ size = 22, doc = globalThis.document } = {}) {
  const mk = (tag, attrs) => {
    const n = doc.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };
  const svg = mk('svg', { width: size, height: size, viewBox: '0 0 32 32', 'aria-hidden': 'true', focusable: 'false' });
  for (const deg of [35, -35]) {
    svg.append(
      mk('ellipse', {
        cx: 16, cy: 16, rx: 12, ry: 5, fill: 'none', stroke: 'currentColor', 'stroke-width': 2,
        transform: `rotate(${deg} 16 16)`,
      })
    );
  }
  svg.append(mk('circle', { cx: 16, cy: 16, r: 2.5, fill: 'var(--kt-gold)' }));
  return svg;
}

export function createContentLoadingOverlay({
  id = '',
  label = 'กำลังโหลดข้อมูล...',
  detail = '',
  mode = PROGRESS_MODE.INDETERMINATE,
  percent = null,
  zone = 'P',
  visible = true,
  doc = globalThis.document,
} = {}) {
  const overlay = createEl(
    'div',
    {
      className: 'kt-overlay-content kt-loading-ui',
      attrs: {
        'data-overlay-variant': OVERLAY_VARIANT.CONTENT,
        'data-zone': zone,
        role: 'status',
        'aria-live': 'polite',
      },
    },
    doc
  );

  const panel = createEl('div', { className: 'kt-overlay-content-panel' }, doc);
  const bar = buildProgressBar({
    id,
    label,
    detail,
    mode,
    percent,
    variant: zone === 'W' ? OVERLAY_VARIANT.WORKBENCH : 'default',
    documentRef: doc,
  });
  panel.append(bar.element);
  overlay.append(panel);

  function setVisible(next) {
    const show = Boolean(next);
    overlay.hidden = !show;
    overlay.setAttribute('data-state', show ? 'visible' : 'hidden');
    overlay.setAttribute('aria-busy', show ? 'true' : 'false');
  }
  setVisible(visible);

  return Object.freeze({
    element: overlay,
    bar,
    setVisible,
    update(patch = {}) {
      if (patch.zone) overlay.setAttribute('data-zone', patch.zone);
      if (patch.visible !== undefined) setVisible(patch.visible);
      return updateProgressBar(bar, patch);
    },
  });
}
