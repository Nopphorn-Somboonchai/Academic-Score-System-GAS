import 'bootstrap/dist/css/bootstrap.min.css';
// Stylesheet order is part of the cascade: design.css (GAS-D027–D034) sits before motion and print.
import './styles/tokens.css';
import './styles/fonts.css';
import './styles/bootstrap-theme.css';
import './styles/base.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/responsive.css';
import './styles/design.css';
import './styles/motion.css';
import './styles/print.css';
import { createRouter } from './router.js';
import {
  AUTH_STATUS,
  evaluateRouteAccess,
  getHomeRouteForAuthState,
} from './auth/auth-guard.js';
import { createContentLoadingOverlay, createEl } from './components/loading.js';
import brandIconUrl from './assets/brand-icon.png';
import {
  OVERLAY_VARIANT,
  createGlobalProgressController,
} from './utils/progress-tracker.js';
import {
  getHeaderNavItems,
  shouldShowPublicMobileMenu,
  shouldShowTeacherMenu,
} from './components/navigation.js';
import { createPublicMobileMenu } from './components/mobile-menu.js';
import { getRouteZone } from './components/zones.js';
import { applyTheme, createThemeToggle, getStoredTheme } from './components/theme.js';
import { createStudentDashboardPageController } from './pages/student-dashboard.js';
import { APP_TITLE, getSchoolName } from './app-identity.js';

// UI04-05: restore the saved day/night choice before the first render (dark by default).
applyTheme(getStoredTheme());

const AUTH_WAIT_LABEL = 'กำลังตรวจสอบสิทธิ์...';
const TEACHER_MENU_TOGGLE_SELECTOR = '[data-action="teacher-menu-toggle"]';

// UI05-01: public pages use a < 768px disclosure menu (spec §1.12 O2).
const publicMobileMenu = createPublicMobileMenu();

const EMPTY_AUTH_FIELDS = {
  role: null,
  uid: null,
  email: null,
  displayName: null,
  providerId: null,
  courseId: null,
  course: null,
  reason: null,
  error: null,
};
const ANONYMOUS_AUTH_STATE = Object.freeze({ ...EMPTY_AUTH_FIELDS, status: AUTH_STATUS.UNAUTHENTICATED });
const LOADING_AUTH_STATE = Object.freeze({ ...EMPTY_AUTH_FIELDS, status: AUTH_STATUS.LOADING });

function courseOptionLabel(course) {
  const archived = course.status === 'archived' ? ' · ปิดแล้ว' : '';
  return `${course.subjectCode} ${course.title} (${course.term}/${course.academicYear})${archived}`;
}

function fillCourseOptions(select, authState) {
  const courses = Array.isArray(authState?.courses) ? authState.courses : [];
  select.replaceChildren(
    ...courses.map((course) => {
      const option = createEl('option', { text: courseOptionLabel(course), attrs: { value: course.id } });
      option.selected = course.id === authState.courseId;
      return option;
    })
  );
  select.disabled = courses.length < 2;
}

function buildCourseSwitcher(authState, onSelectCourse) {
  const courses = Array.isArray(authState?.courses) ? authState.courses : [];
  if (courses.length === 0) return null;
  const wrap = createEl('label', { className: 'app-course-switcher' });
  wrap.append(createEl('span', { className: 'visually-hidden', text: 'รายวิชาที่กำลังจัดการ' }));
  const select = createEl('select', {
    className: 'form-select app-input app-course-select',
    attrs: { 'data-action': 'select-course', title: 'เลือกรายวิชาที่ต้องการจัดการ' },
  });
  fillCourseOptions(select, authState);
  select.addEventListener('change', () => {
    const chosen = select.value;
    // Restore the visible choice until the switch is confirmed (unsaved scores may block it).
    fillCourseOptions(select, authState);
    onSelectCourse?.(chosen);
  });
  wrap.append(select);
  return { element: wrap, refresh: (nextState) => fillCourseOptions(select, nextState) };
}

function buildHeader(activePath, authState, { teacherMenu, onSignOut, signingOut, onSelectCourse, onCourseSwitcher }) {
  const isTeacherHeader = shouldShowTeacherMenu(authState);
  const usePublicMobileMenu = shouldShowPublicMobileMenu(authState);

  const hdrMode = isTeacherHeader ? 'teacher' : 'public';
  const header = createEl('header', { className: `app-header app-header--${hdrMode}` });
  const container = createEl('div', { className: `container app-header-inner app-header-inner--${hdrMode}` });

  const brand = createEl('a', {
    className: 'app-brand',
    attrs: { href: `#${getHomeRouteForAuthState(authState)}` },
  });
  const mark = createEl('span', { className: 'app-brand-mark app-brand-mark--icon' });
  const icon = createEl('img', {
    className: 'app-brand-icon',
    attrs: { src: brandIconUrl, width: '40', height: '40', decoding: 'async' },
  });
  icon.alt = ''; // Decorative: the brand link already carries the app name.
  mark.append(icon);

  const brandText = createEl('span', { className: 'app-brand-text' });
  const wordmark = createEl('span', { className: 'app-brand-wordmark' });
  wordmark.append(
    document.createTextNode('ACADEMIC '),
    createEl('span', { className: 'app-brand-wordmark-accent', text: 'SCORE' })
  );
  brandText.append(wordmark, createEl('span', { className: 'app-brand-title', text: APP_TITLE }));
  const schoolName = getSchoolName();
  if (schoolName) {
    const schoolLine = createEl('span', { className: 'app-brand-school' });
    schoolLine.append(createEl('span', { className: 'kt-nowrap', text: schoolName }));
    brandText.append(schoolLine);
  }
  brand.append(mark, brandText);

  const start = createEl('div', { className: 'app-header-start' });
  if (isTeacherHeader && teacherMenu) {
    publicMobileMenu.cleanup();
    start.append(teacherMenu.createToggle(activePath));
  } else {
    teacherMenu?.hide();
  }
  start.append(brand);

  const nav = createEl('nav', {
    className: `app-nav app-nav--${hdrMode}`,
    attrs: { 'aria-label': 'เมนูหลัก' },
  });

  if (isTeacherHeader) {
    const switcher = buildCourseSwitcher(authState, onSelectCourse);
    onCourseSwitcher?.(switcher);
    if (switcher) nav.append(switcher.element);
  }

  for (const item of getHeaderNavItems(authState)) {
    const attrs = { href: `#${item.href}` };
    if (activePath === item.href || (item.href === '/' && activePath === '/student')) {
      attrs['aria-current'] = 'page';
    }
    nav.append(createEl('a', { className: 'app-nav-link', text: item.label, attrs }));
  }

  const isSignedIn =
    authState?.status !== AUTH_STATUS.LOADING &&
    typeof authState?.uid === 'string' &&
    authState.uid.trim() !== '';

  let signOutButton = null;
  if (isSignedIn) {
    const signOutAttrs = { type: 'button', 'data-action': 'header-sign-out' };
    if (signingOut) {
      signOutAttrs.disabled = 'disabled';
      signOutAttrs['aria-disabled'] = 'true';
    }
    signOutButton = createEl('button', {
      className: 'app-nav-btn',
      text: signingOut ? 'กำลังออกจากระบบ...' : 'ออกจากระบบ',
      attrs: signOutAttrs,
    });
    signOutButton.addEventListener('click', () => onSignOut?.());
  }

  const themeToggle = createThemeToggle();

  if (usePublicMobileMenu) {
    if (signOutButton) nav.append(signOutButton);
    const controls = createEl('div', { className: 'app-header-controls' });
    controls.append(themeToggle);
    publicMobileMenu.attach({ header, container, start, controls, nav });
  } else {
    nav.append(themeToggle);
    if (signOutButton) nav.append(signOutButton);
    container.append(start, nav);
  }

  header.append(container);
  return header;
}

function buildPendingShell(title, isAuth = true) {
  const label = isAuth ? AUTH_WAIT_LABEL : 'กำลังโหลดหน้าเว็บ...';
  const section = createEl('section', {
    className: 'app-card app-card--narrow loading-card kt-content-loading-host',
    attrs: { role: 'status', 'aria-live': 'polite', 'aria-busy': 'true', 'aria-labelledby': 'page-heading' },
  });
  section.append(
    createEl('h1', { className: 'app-page-title', text: label, attrs: { id: 'page-heading' } }),
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--title', attrs: { 'aria-hidden': 'true' } }),
    createContentLoadingOverlay({ label, detail: title || '', visible: true }).element
  );
  return section;
}

function buildNotFoundView(route, authState) {
  const section = createEl('section', {
    className: 'app-card app-card--narrow',
    attrs: { 'aria-labelledby': 'page-heading' },
  });

  section.append(
    createEl('span', {
      className: 'status-badge status-badge--error mb-3',
      text: 'ข้อผิดพลาด 404 · ไม่พบเส้นทาง',
    }),
    createEl('h1', {
      className: 'app-page-title',
      text: 'ไม่พบหน้าที่ต้องการ',
      attrs: { id: 'page-heading' },
    })
  );

  const detail = createEl('p', { className: 'app-muted mb-0' });
  detail.append(
    document.createTextNode('ไม่พบหน้าเว็บสำหรับเส้นทาง '),
    createEl('code', { className: 'app-code-path', text: route.path }),
    document.createTextNode(' กรุณาตรวจสอบที่อยู่เว็บหรือกลับไปยังหน้าหลักของระบบ')
  );
  section.append(detail);

  const homePath = getHomeRouteForAuthState(authState);
  const actions = createEl('div', { className: 'app-actions' });
  actions.append(
    createEl('a', {
      className: 'app-btn app-btn--primary',
      text: homePath === '/teacher' ? 'กลับแดชบอร์ดครู' : 'กลับหน้าตรวจสอบคะแนน',
      attrs: { href: `#${homePath}` },
    })
  );
  section.append(actions);

  return section;
}

function buildChunkErrorView(title, onRetry) {
  const section = createEl('section', {
    className: 'app-card app-card--narrow',
    attrs: { 'aria-labelledby': 'page-heading' },
  });
  section.append(
    createEl('h1', {
      className: 'app-page-title',
      text: title || 'ไม่สามารถโหลดหน้านี้ได้',
      attrs: { id: 'page-heading' },
    }),
    createEl('div', {
      className: 'app-alert app-alert--error mb-3',
      text: 'ไม่สามารถโหลดส่วนประกอบของหน้านี้ได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง',
      attrs: { role: 'alert' },
    })
  );
  const actions = createEl('div', { className: 'app-actions' });
  const retryBtn = createEl('button', {
    className: 'app-btn app-btn--primary',
    text: 'ลองใหม่อีกครั้ง',
    attrs: { type: 'button', 'data-action': 'retry-chunk-load' },
  });
  retryBtn.addEventListener('click', () => onRetry());
  actions.append(retryBtn);
  section.append(actions);
  return section;
}

function buildFooter() {
  const footer = createEl('footer', { className: 'app-footer' });
  const inner = createEl('div', { className: 'container app-footer-inner' });

  const mainRow = createEl('div', { className: 'app-footer-main' });
  const meta = createEl('p', { className: 'app-footer-meta' });
  const schoolName = getSchoolName();
  meta.append(document.createTextNode(APP_TITLE));
  if (schoolName) {
    meta.append(document.createTextNode(' · '), createEl('span', { className: 'kt-nowrap', text: schoolName }));
  }
  mainRow.append(
    meta,
    createEl('a', {
      className: 'app-footer-link',
      text: 'นโยบายความเป็นส่วนตัว',
      attrs: { href: '#/privacy' },
    })
  );

  // D017: developer credit line, kept verbatim.
  const credit = createEl('p', { className: 'app-footer-credit' });
  credit.append(
    document.createTextNode('© Since 2026 PHYSICS M.6 · '),
    createEl('span', { className: 'app-footer-author', text: 'By Mr. Nopphorn Somboonchai' })
  );

  inner.append(mainRow, credit);
  footer.append(inner);
  return footer;
}

function routeNeedsAuthBootstrap(route) {
  if (!route || !route.found) return false;
  return route.id === 'login' || route.access === 'teacher';
}

const rootEl = document.getElementById('app');

if (rootEl) {
  const progressController = createGlobalProgressController({ defaultDelayMs: 180 });
  let teacherRuntime = null;
  let teacherRuntimePromise = null;
  let teacherRuntimeError = null;
  let privacyViewBuilder = null;
  let privacyViewPromise = null;
  let privacyViewError = null;
  let activeRoute = null;
  let lastRenderedPath = null;
  let pendingFocusPath = null;

  const studentDashboardPage = createStudentDashboardPageController({
    appTitle: APP_TITLE,
    getSchoolName,
    progressController,
  });
  let courseSwitcher = null;
  let unsubscribeCourses = null;

  function getAuthStateForRoute(route = activeRoute) {
    const authState = teacherRuntime?.getAuthState();
    if (authState) return authState;
    if (routeNeedsAuthBootstrap(route)) return LOADING_AUTH_STATE;
    return ANONYMOUS_AUTH_STATE;
  }

  const rerenderActive = () => {
    if (activeRoute) renderApp(activeRoute, { moveFocus: false });
  };

  function ensureTeacherRuntimeLoaded(route = activeRoute) {
    if (teacherRuntime) return Promise.resolve(teacherRuntime);
    if (teacherRuntimePromise) return teacherRuntimePromise;
    teacherRuntimeError = null;
    if (route && routeNeedsAuthBootstrap(route) && !progressController.isBusy('auth-bootstrap')) {
      progressController.start({
        scope: 'auth-bootstrap',
        variant: OVERLAY_VARIANT.FULLSCREEN,
        label: AUTH_WAIT_LABEL,
        detail: route.title || '',
      });
    }
    teacherRuntimePromise = import('./auth/teacher-runtime.js')
      .then((mod) => {
        teacherRuntime = mod.createTeacherRuntime({
          rootEl,
          appTitle: APP_TITLE,
          schoolName: getSchoolName(),
          brandIconUrl,
          progressController,
          getActiveRoute: () => activeRoute,
          routeNeedsAuthBootstrap,
          renderCurrentRoute: rerenderActive,
          navigate: (path, opts) => router.navigate(path, opts),
          buildChunkErrorView,
        });
        teacherRuntime.syncZone(rootEl.getAttribute('data-zone') || 'P');
        unsubscribeCourses?.();
        unsubscribeCourses = teacherRuntime.subscribeCourses((state) => courseSwitcher?.refresh(state));

        // Only continue auth bootstrap if user is still on a route that needs it (L1).
        if (activeRoute && routeNeedsAuthBootstrap(activeRoute)) {
          teacherRuntime.adoptAuthBootstrapOp(progressController.getSnapshot('auth-bootstrap').activeOpId);
          teacherRuntime.ensureAuthBootstrapped();
          if (activeRoute.id === 'login') teacherRuntime.ensureLoginViewLoaded();
          rerenderActive();
        } else {
          progressController.cancelScope('auth-bootstrap');
        }
        return teacherRuntime;
      })
      .catch((error) => {
        teacherRuntimePromise = null;
        teacherRuntimeError = error;
        const opId = progressController.getSnapshot('auth-bootstrap').activeOpId;
        if (opId) progressController.fail(opId, error);
        if (activeRoute && routeNeedsAuthBootstrap(activeRoute)) rerenderActive();
        return null;
      });
    return teacherRuntimePromise;
  }

  function ensurePrivacyViewLoaded(routeTitle = '') {
    if (privacyViewBuilder) return Promise.resolve(privacyViewBuilder);
    if (privacyViewPromise) return privacyViewPromise;
    privacyViewError = null;
    const opId = progressController.start({
      scope: 'route-chunk',
      variant: OVERLAY_VARIANT.TOP_BAR,
      supersede: true,
      delayMs: 150,
      label: routeTitle || 'กำลังโหลดหน้าเว็บ...',
    }).opId;
    privacyViewPromise = import('./pages/privacy.js')
      .then((mod) => {
        privacyViewBuilder = mod.buildPrivacyView;
        if (activeRoute?.id === 'privacy') {
          progressController.complete(opId);
          rerenderActive();
        } else {
          progressController.cancel(opId);
        }
        return privacyViewBuilder;
      })
      .catch((error) => {
        privacyViewPromise = null;
        privacyViewError = error;
        progressController.fail(opId, error);
        if (activeRoute?.id === 'privacy') rerenderActive();
        return null;
      });
    return privacyViewPromise;
  }

  function isPendingLazyView(route, access) {
    if (!route?.found) return false;
    if (routeNeedsAuthBootstrap(route)) {
      return !teacherRuntimeError && (!teacherRuntime || teacherRuntime.isPendingAuthView(route, access));
    }
    return route.id === 'privacy' && !privacyViewBuilder && !privacyViewError;
  }

  function renderRouteContent(route, authState, access) {
    teacherRuntime?.unmountInactive(route, access);
    if (!route.found || access.renderMode === 'loading' || route.id !== 'student-lookup') {
      studentDashboardPage.unmount();
    }
    if (!route.found) return buildNotFoundView(route, authState);

    if (routeNeedsAuthBootstrap(route)) {
      if (teacherRuntimeError) {
        return buildChunkErrorView(route.title, () => {
          teacherRuntimeError = null;
          ensureTeacherRuntimeLoaded(route);
          rerenderActive();
        });
      }
      if (!teacherRuntime) {
        ensureTeacherRuntimeLoaded(route);
        return buildPendingShell(route.title, true);
      }
      return teacherRuntime.renderAuthRoute(route, authState, access) || buildNotFoundView(route, authState);
    }

    if (route.id === 'student-lookup') return studentDashboardPage.mount();

    if (route.id === 'privacy') {
      if (privacyViewError) {
        return buildChunkErrorView(route.title, () => {
          privacyViewError = null;
          ensurePrivacyViewLoaded(route.title);
          rerenderActive();
        });
      }
      if (!privacyViewBuilder) {
        ensurePrivacyViewLoaded(route.title);
        return buildPendingShell(route.title, false);
      }
      return privacyViewBuilder(authState, { appTitle: APP_TITLE, schoolName: getSchoolName() });
    }

    return buildNotFoundView(route, authState);
  }

  function renderApp(route, { moveFocus = false } = {}) {
    const authState = getAuthStateForRoute(route);
    const access = evaluateRouteAccess(route, authState);
    const pendingView = isPendingLazyView(route, access);

    document.title =
      access.renderMode === 'loading'
        ? `กำลังตรวจสอบสิทธิ์ · ${APP_TITLE}`
        : `${route.title} · ${APP_TITLE}`;

    const main = createEl('main', {
      className: 'app-main container',
      attrs: { id: 'app-main', tabindex: '-1' },
    });
    main.append(renderRouteContent(route, authState, access));

    // UI04-06b: effect zone P/T/W (spec §1.5); CSS reads it, nothing else depends on it.
    const nextZone = getRouteZone(route);
    rootEl.setAttribute('data-zone', nextZone);
    // PRG-05: a same-route re-render (e.g. lazy page chunk completion) replaces the header; keep
    // keyboard focus on the hamburger if the user had it there.
    const keepToggleFocus =
      route.path === lastRenderedPath &&
      rootEl.contains(document.activeElement) &&
      document.activeElement.matches(TEACHER_MENU_TOGGLE_SELECTOR);
    rootEl.replaceChildren(
      buildHeader(route.found ? route.path : '', authState, {
        teacherMenu: teacherRuntime?.teacherMenu || null,
        onSignOut: () => teacherRuntime?.handleSignOut(),
        signingOut: Boolean(teacherRuntime?.signingOut),
        onSelectCourse: (courseId) => teacherRuntime?.selectCourse(courseId),
        onCourseSwitcher: (switcher) => {
          courseSwitcher = switcher;
        },
      }),
      main,
      buildFooter()
    );
    teacherRuntime?.syncAuthBootstrapOp(route);
    teacherRuntime?.syncZone(nextZone);

    if (keepToggleFocus) {
      // Only the replacement toggle (teacher header still shown) and only if it can take focus.
      const nextToggle = rootEl.querySelector(TEACHER_MENU_TOGGLE_SELECTOR);
      if (nextToggle && !nextToggle.disabled) nextToggle.focus({ preventScroll: true });
    }

    if (moveFocus && route.path !== lastRenderedPath) {
      main.focus({ preventScroll: false });
      pendingFocusPath = pendingView ? route.path : null;
    } else if (!pendingView && pendingFocusPath === route.path) {
      // Restore focus to #app-main after lazy route chunk (e.g. /privacy, /login) replaces loading view (L2).
      const focused = document.activeElement;
      if (!focused || focused === document.body || !rootEl.contains(focused)) {
        main.focus({ preventScroll: false });
      }
      pendingFocusPath = null;
    }
    lastRenderedPath = route.path;
  }

  const router = createRouter({
    guard: (route) => evaluateRouteAccess(route, getAuthStateForRoute(route)).redirectTo,
    beforeNavigate({ fromPath, toPath }) {
      if (
        fromPath === '/teacher/scores' &&
        toPath !== '/teacher/scores' &&
        teacherRuntime?.hasUnsavedScores()
      ) {
        teacherRuntime.requestLeaveScoreConfirmation(() => {
          router.navigate(toPath, { force: true });
        });
        return false;
      }
      return true;
    },
    onRouteChange(route, { isInitial }) {
      if (activeRoute && activeRoute.path !== route.path) {
        progressController.cancelScope('route-chunk');
        if (!teacherRuntime && !routeNeedsAuthBootstrap(route)) {
          progressController.cancelScope('auth-bootstrap');
        }
        pendingFocusPath = null;
      }
      activeRoute = route;
      renderApp(route, { moveFocus: !isInitial });
    },
  });

  router.start();
}
