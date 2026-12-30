import { buildProgressBar, createEl, updateProgressBar } from './progress.js';
import { createBrandMarkSvg } from './loading.js';
import { createPublicIcon } from './public-icons.js';
import { LOADING_STATUS, OVERLAY_VARIANT, PROGRESS_MODE } from '../utils/progress-constants.js';

function countBlurredInRoot(rootEl) {
  if (!rootEl || typeof rootEl.querySelectorAll !== 'function' || typeof globalThis.getComputedStyle !== 'function') {
    return 0;
  }
  let count = 0;
  for (const el of rootEl.querySelectorAll('*')) {
    const cs = globalThis.getComputedStyle(el);
    if (
      (cs.backdropFilter && cs.backdropFilter !== 'none') ||
      (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none')
    ) {
      count += 1;
    }
  }
  return count;
}

function pickVisibleScope(scopes, variant) {
  let matched = null;
  for (const snap of Object.values(scopes || {})) {
    if (snap && snap.visible && snap.variant === variant) matched = snap;
  }
  return matched;
}

export function buildLoadingView(routeTitle = '', { isAuth = true } = {}) {
  const section = createEl('section', {
    className: 'app-card app-card--narrow loading-card',
    attrs: {
      role: 'status',
      'aria-live': 'polite',
      'aria-busy': 'true',
      'aria-labelledby': 'page-heading',
    },
  });

  const badge = createEl('span', { className: 'status-badge status-badge--info' });
  badge.append(
    createPublicIcon('circle-info'),
    document.createTextNode(isAuth ? 'กำลังตรวจสอบสถานะการเข้าสู่ระบบ' : 'กำลังเตรียมข้อมูลหน้าเว็บ')
  );

  const statusHead = createEl('div', { className: 'loading-status-head mb-3' });
  statusHead.append(
    createEl('span', { className: 'kt-loader', attrs: { 'aria-hidden': 'true' } }),
    badge
  );

  const headingText = isAuth ? 'กำลังตรวจสอบสิทธิ์...' : 'กำลังโหลดหน้าเว็บ...';
  const bodyText = isAuth
    ? routeTitle
      ? `กำลังเตรียมข้อมูลสิทธิ์สำหรับหน้า${routeTitle} กรุณารอสักครู่`
      : 'ระบบกำลังตรวจสอบสิทธิ์บัญชีของคุณ กรุณารอสักครู่'
    : routeTitle
      ? `กำลังเตรียมเนื้อหาสำหรับหน้า${routeTitle} กรุณารอสักครู่`
      : 'กำลังเตรียมเนื้อหาหน้าเว็บ กรุณารอสักครู่';

  const bar = buildProgressBar({
    id: 'route-inline-progress',
    mode: PROGRESS_MODE.INDETERMINATE,
    showMeta: false,
    ariaLabel: routeTitle ? `กำลังเตรียมข้อมูลหน้า${routeTitle}` : headingText,
  });
  bar.element.className += ' mt-3 kt-loading-ui';

  section.append(
    statusHead,
    createEl('h1', { className: 'app-page-title', text: headingText, attrs: { id: 'page-heading' } }),
    createEl('p', { className: 'app-muted mb-0', text: bodyText }),
    bar.element
  );

  const skeletonGroup = createEl('div', {
    className: 'app-skeleton-group',
    attrs: { 'aria-hidden': 'true' },
  });
  for (const mod of [' app-skeleton-line--title', '', ' app-skeleton-line--short', ' app-skeleton-line--btn']) {
    skeletonGroup.append(createEl('div', { className: `app-skeleton-line${mod}` }));
  }
  section.append(skeletonGroup);
  return section;
}

export function createGlobalLoadingHost({
  controller = null,
  appRoot = null,
  appTitle = 'ระบบจัดการคะแนนรายวิชา',
  brandIconUrl = null,
  doc = globalThis.document,
} = {}) {
  const fullscreenEl = createEl(
    'div',
    {
      className: 'kt-overlay-fullscreen kt-loading-ui',
      attrs: {
        id: 'kt-overlay-fullscreen',
        'data-overlay-variant': OVERLAY_VARIANT.FULLSCREEN,
        'data-state': 'hidden',
        'data-zone': 'P',
        'data-glass': 'false',
        role: 'status',
        'aria-live': 'polite',
        'aria-busy': 'false',
      },
    },
    doc
  );
  fullscreenEl.hidden = true;

  const fsCard = createEl('div', { className: 'kt-overlay-fullscreen-card' }, doc);
  const brandRow = createEl('div', { className: 'kt-overlay-brand' }, doc);
  const mark = createEl(
    'span',
    { className: brandIconUrl ? 'kt-overlay-brand-mark kt-overlay-brand-mark--icon' : 'kt-overlay-brand-mark' },
    doc
  );
  if (brandIconUrl) {
    const icon = createEl(
      'img',
      {
        className: 'app-brand-icon',
        attrs: { src: brandIconUrl, width: '48', height: '48', decoding: 'async' },
      },
      doc
    );
    icon.alt = '';
    mark.append(icon);
  } else {
    mark.append(createBrandMarkSvg({ size: 28, doc }));
  }

  const brandCopy = createEl('div', { className: 'kt-overlay-brand-copy' }, doc);
  const wordmark = createEl('span', { className: 'kt-overlay-wordmark' }, doc);
  wordmark.append(
    doc.createTextNode('ACADEMIC '),
    createEl('span', { className: 'kt-overlay-wordmark-accent', text: 'SCORE' }, doc)
  );
  brandCopy.append(
    wordmark,
    createEl('span', { className: 'kt-overlay-system-title', text: appTitle }, doc)
  );
  brandRow.append(mark, brandCopy);

  const fsBar = buildProgressBar({
    id: 'kt-fullscreen-progress',
    label: 'กำลังเตรียมระบบ...',
    detail: '',
    mode: PROGRESS_MODE.INDETERMINATE,
    status: LOADING_STATUS.IDLE,
    variant: 'default',
    documentRef: doc,
  });
  fsCard.append(brandRow, fsBar.element);
  fullscreenEl.append(fsCard);

  const topbarEl = createEl(
    'div',
    {
      className: 'kt-topbar-progress kt-loading-ui',
      attrs: {
        id: 'kt-topbar-progress',
        'data-overlay-variant': OVERLAY_VARIANT.TOP_BAR,
        'data-state': 'hidden',
        'data-zone': 'P',
      },
    },
    doc
  );
  topbarEl.hidden = true;

  const topBar = buildProgressBar({
    id: 'kt-global-topbar',
    variant: OVERLAY_VARIANT.TOP_BAR,
    mode: PROGRESS_MODE.INDETERMINATE,
    status: LOADING_STATUS.IDLE,
    ariaLabel: 'กำลังโหลดหน้าเว็บ',
    showMeta: false,
    documentRef: doc,
  });
  topbarEl.append(topBar.element);

  if (doc.body) {
    doc.body.append(topbarEl, fullscreenEl);
  }

  let activeZone = appRoot?.getAttribute('data-zone') || 'P';
  let boundController = null;
  let unsubscribe = () => {};

  function sync() {
    fullscreenEl.setAttribute('data-zone', activeZone);
    topbarEl.setAttribute('data-zone', activeZone);

    if (!boundController) {
      fullscreenEl.hidden = true;
      fullscreenEl.setAttribute('data-state', 'hidden');
      fullscreenEl.setAttribute('data-glass', 'false');
      fullscreenEl.setAttribute('aria-busy', 'false');
      topbarEl.hidden = true;
      topbarEl.setAttribute('data-state', 'hidden');
      return;
    }

    const globalSnap = boundController.getGlobalSnapshot();
    const fsSnap = pickVisibleScope(globalSnap.scopes, OVERLAY_VARIANT.FULLSCREEN);
    const topSnap = fsSnap ? null : pickVisibleScope(globalSnap.scopes, OVERLAY_VARIANT.TOP_BAR);

    if (fsSnap) {
      const allowGlass = activeZone === 'P' && countBlurredInRoot(appRoot) < 3;
      fullscreenEl.setAttribute('data-glass', allowGlass ? 'true' : 'false');
      fullscreenEl.setAttribute('data-state', 'visible');
      fullscreenEl.setAttribute('aria-busy', 'true');
      fullscreenEl.hidden = false;
      updateProgressBar(fsBar, {
        label: fsSnap.label || 'กำลังดำเนินการ...',
        detail: fsSnap.detail || '',
        mode: fsSnap.mode || PROGRESS_MODE.INDETERMINATE,
        percent: fsSnap.percent ?? null,
        finalizing: Boolean(fsSnap.finalizing),
        status: fsSnap.status || LOADING_STATUS.LOADING,
      });

      topbarEl.hidden = true;
      topbarEl.setAttribute('data-state', 'hidden');
      return;
    }

    fullscreenEl.hidden = true;
    fullscreenEl.setAttribute('data-state', 'hidden');
    fullscreenEl.setAttribute('data-glass', 'false');
    fullscreenEl.setAttribute('aria-busy', 'false');

    if (topSnap) {
      topbarEl.hidden = false;
      topbarEl.setAttribute('data-state', 'visible');
      updateProgressBar(topBar, {
        label: topSnap.label || 'กำลังโหลดหน้าเว็บ',
        detail: topSnap.detail || '',
        mode: topSnap.mode || PROGRESS_MODE.INDETERMINATE,
        percent: topSnap.percent ?? null,
        finalizing: Boolean(topSnap.finalizing),
        status: topSnap.status || LOADING_STATUS.LOADING,
      });
    } else {
      topbarEl.hidden = true;
      topbarEl.setAttribute('data-state', 'hidden');
    }
  }

  function attachController(nextController) {
    unsubscribe();
    unsubscribe = () => {};
    boundController = nextController || null;
    if (boundController) {
      unsubscribe = boundController.subscribe(sync);
    }
    sync();
  }

  function syncZone(nextZone) {
    activeZone = nextZone || appRoot?.getAttribute('data-zone') || 'P';
    sync();
  }

  if (controller) attachController(controller);

  return Object.freeze({
    fullscreenEl,
    topbarEl,
    sync,
    syncZone,
    attachController,
    destroy() {
      unsubscribe();
      fullscreenEl.remove?.();
      topbarEl.remove?.();
    },
  });
}
