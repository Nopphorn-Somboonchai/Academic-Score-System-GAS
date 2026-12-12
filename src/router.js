export const ROUTES = Object.freeze([
  Object.freeze({
    path: '/',
    id: 'student-lookup',
    title: 'ตรวจสอบคะแนน',
    access: 'public',
  }),
  Object.freeze({
    path: '/student',
    id: 'student-lookup',
    title: 'ตรวจสอบคะแนน',
    access: 'public',
  }),
  Object.freeze({
    path: '/login',
    id: 'login',
    title: 'เข้าสู่ระบบสำหรับครู',
    access: 'public',
  }),
  Object.freeze({
    path: '/privacy',
    id: 'privacy',
    title: 'นโยบายความเป็นส่วนตัว',
    access: 'public',
  }),
  Object.freeze({
    path: '/teacher',
    id: 'teacher-dashboard',
    title: 'แดชบอร์ดครู',
    access: 'teacher',
  }),
  Object.freeze({
    path: '/teacher/students',
    id: 'teacher-students',
    title: 'จัดการนักเรียน',
    access: 'teacher',
  }),
  Object.freeze({
    path: '/teacher/assessments',
    id: 'teacher-assessments',
    title: 'โครงสร้างบทเรียนและเกณฑ์คะแนน',
    access: 'teacher',
  }),
  Object.freeze({
    path: '/teacher/scores',
    id: 'teacher-scores',
    title: 'บันทึกคะแนน',
    access: 'teacher',
  }),
  Object.freeze({
    path: '/teacher/export',
    id: 'teacher-export',
    title: 'ส่งออกคะแนน',
    access: 'teacher',
  }),
  Object.freeze({
    path: '/teacher/reports',
    id: 'teacher-reports',
    title: 'รายงานและประวัติการใช้งาน',
    access: 'teacher',
  }),
  Object.freeze({
    path: '/teacher/settings',
    id: 'teacher-settings',
    title: 'ตั้งค่ารายวิชาและสำรองข้อมูล',
    access: 'teacher',
  }),
]);

export const LEGACY_REDIRECTS = Object.freeze({
  '/pending': '/',
  '/teacher/approvals': '/teacher',
  '/teacher/publish': '/teacher/scores',
});

/** GitHub Pages serves one file, so routes live in the hash: `#/teacher/scores`. */
export function toHref(path) {
  return '#' + normalizePathname(path);
}

const ROUTE_BY_PATH = new Map(ROUTES.map((route) => [route.path, route]));

function createNotFoundResult(path, requestedPath, redirectedFrom = null) {
  return {
    path,
    id: 'not-found',
    title: 'ไม่พบหน้าที่ต้องการ',
    access: 'public',
    found: false,
    requestedPath,
    redirectedFrom,
  };
}

export function normalizePathname(pathname) {
  if (typeof pathname !== 'string' || pathname.trim() === '') {
    return '/';
  }

  const withoutQueryOrHash = pathname.trim().split(/[?#]/, 1)[0];
  const withLeadingSlash = withoutQueryOrHash.startsWith('/')
    ? withoutQueryOrHash
    : `/${withoutQueryOrHash}`;
  const collapsed = withLeadingSlash.replace(/\/{2,}/g, '/');

  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }

  return collapsed;
}

export function resolveRoute(pathname, options = {}) {
  const normalized = normalizePathname(pathname);
  const guard = typeof options.guard === 'function' ? options.guard : null;

  const legacyTarget = Object.prototype.hasOwnProperty.call(LEGACY_REDIRECTS, normalized)
    ? LEGACY_REDIRECTS[normalized]
    : null;
  const matched = legacyTarget ? ROUTE_BY_PATH.get(legacyTarget) : ROUTE_BY_PATH.get(normalized);
  if (!matched) {
    return createNotFoundResult(normalized, normalized, null);
  }

  const initialRedirectedFrom = legacyTarget ? normalized : null;

  if (guard) {
    const redirectTarget = guard(matched);
    if (typeof redirectTarget === 'string' && redirectTarget.trim() !== '') {
      const normalizedTarget = normalizePathname(redirectTarget);
      if (normalizedTarget !== matched.path) {
        const targetRoute = ROUTE_BY_PATH.get(normalizedTarget);
        if (!targetRoute) {
          return createNotFoundResult(
            normalizedTarget,
            normalized,
            initialRedirectedFrom || matched.path
          );
        }
        return {
          ...targetRoute,
          found: true,
          requestedPath: normalized,
          redirectedFrom: initialRedirectedFrom || matched.path,
        };
      }
    }
  }

  return {
    ...matched,
    found: true,
    requestedPath: normalized,
    redirectedFrom: initialRedirectedFrom,
  };
}

export function readHashPath(locationRef) {
  const hash = typeof locationRef?.hash === 'string' ? locationRef.hash : '';
  if (!hash.startsWith('#/')) {
    return hash === '' || hash === '#' ? '/' : null;
  }
  let path = hash.slice(1);
  try {
    path = decodeURI(path);
  } catch {
    // Keep the raw path; resolveRoute turns unknown paths into the not-found page.
  }
  return normalizePathname(path);
}

export function createRouter({ onRouteChange, guard, beforeNavigate, windowRef = window }) {
  let lastSyncedPath = readHashPath(windowRef.location) ?? '/';

  function writeHash(path, mode) {
    const url = `${windowRef.location.pathname}${windowRef.location.search}${toHref(path)}`;
    if (mode === 'replace') {
      windowRef.history.replaceState(null, '', url);
    } else {
      windowRef.history.pushState(null, '', url);
    }
  }

  function syncRoute(
    pathname,
    { isInitial = false, push = false, replace = false, force = false, trigger = 'navigate' } = {}
  ) {
    const requestedNormalized = normalizePathname(pathname);
    if (
      !isInitial &&
      !force &&
      typeof beforeNavigate === 'function' &&
      requestedNormalized !== lastSyncedPath
    ) {
      const allowed = beforeNavigate({
        fromPath: lastSyncedPath,
        toPath: requestedNormalized,
        trigger,
      });
      if (allowed === false) {
        if (trigger === 'popstate') {
          writeHash(lastSyncedPath, 'push');
        }
        return {
          blocked: true,
          path: lastSyncedPath,
          requestedPath: requestedNormalized,
        };
      }
    }

    const resolved = resolveRoute(pathname, { guard });
    const currentPath = readHashPath(windowRef.location);

    if (resolved.path !== currentPath) {
      if (replace || resolved.redirectedFrom !== null) {
        writeHash(resolved.path, 'replace');
      } else if (push) {
        writeHash(resolved.path, 'push');
      }
    }

    lastSyncedPath = resolved.path;
    onRouteChange(resolved, { isInitial });
    return resolved;
  }

  function handlePopState() {
    const path = readHashPath(windowRef.location);
    if (path === null) {
      return;
    }
    syncRoute(path, { isInitial: false, trigger: 'popstate' });
  }

  function focusInPageTarget(id) {
    const target = id ? windowRef.document.getElementById(id) : null;
    if (!target) {
      return;
    }
    if (!target.hasAttribute('tabindex')) {
      target.setAttribute('tabindex', '-1');
    }
    target.focus();
    target.scrollIntoView?.({ block: 'start' });
  }

  function handleDocumentClick(event) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }

    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
    if (!anchor) {
      return;
    }

    if (anchor.hasAttribute('download') || (anchor.target && anchor.target !== '_self')) {
      return;
    }

    const rawHref = anchor.getAttribute('href') || '';
    if (rawHref.startsWith('#/')) {
      event.preventDefault();
      navigate(rawHref.slice(1));
      return;
    }
    if (rawHref.startsWith('#')) {
      // In-page anchors such as the skip link move focus without touching the route.
      event.preventDefault();
      focusInPageTarget(rawHref.slice(1));
    }
  }

  function navigate(to, { replace = false, force = false } = {}) {
    return syncRoute(to, { isInitial: false, push: !replace, replace, force, trigger: 'navigate' });
  }

  function start() {
    windowRef.addEventListener('popstate', handlePopState);
    windowRef.document.addEventListener('click', handleDocumentClick);
    return syncRoute(readHashPath(windowRef.location) ?? '/', { isInitial: true, replace: true, force: true });
  }

  function destroy() {
    windowRef.removeEventListener('popstate', handlePopState);
    windowRef.document.removeEventListener('click', handleDocumentClick);
  }

  return { start, navigate, destroy, currentPath: () => lastSyncedPath };
}
