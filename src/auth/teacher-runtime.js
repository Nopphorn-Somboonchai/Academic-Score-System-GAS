import { AUTH_STATUS } from './auth-guard.js';
import { createTeacherMenu } from '../components/teacher-menu.js';
import { buildLoadingView, createGlobalLoadingHost } from '../components/loading-host.js';
import { LOADING_STATUS, OVERLAY_VARIANT, PROGRESS_MODE } from '../utils/progress-constants.js';

const TEACHER_PAGE_LOADERS = Object.freeze({
  'teacher-dashboard': (svc, progressController) =>
    import('../pages/teacher-dashboard.js').then((m) =>
      m.createTeacherDashboardPageController({ authService: svc, progressController })
    ),
  'teacher-students': (svc, progressController) =>
    import('../pages/students.js').then((m) =>
      m.createStudentsPageController({ authService: svc, progressController })
    ),
  'teacher-assessments': (svc, progressController) =>
    import('../pages/assessments.js').then((m) =>
      m.createAssessmentsPageController({ authService: svc, progressController })
    ),
  'teacher-scores': (svc, progressController) =>
    import('../pages/score-entry.js').then((m) =>
      m.createScoreEntryPageController({ authService: svc, progressController })
    ),
  'teacher-export': (svc, progressController) =>
    import('../pages/export.js').then((m) =>
      m.createExportPageController({ authService: svc, progressController })
    ),
  'teacher-reports': (svc, progressController) =>
    import('../pages/reports.js').then((m) =>
      m.createReportsPageController({ authService: svc, progressController })
    ),
  'teacher-settings': (svc, progressController) =>
    import('../pages/settings.js').then((m) =>
      m.createSettingsPageController({ authService: svc, progressController })
    ),
});

export function createTeacherRuntime({
  rootEl,
  appTitle,
  schoolName,
  brandIconUrl = null,
  progressController,
  getActiveRoute,
  routeNeedsAuthBootstrap,
  renderCurrentRoute,
  navigate,
  buildChunkErrorView,
  loadAuthService = () => import('./auth-service.js'),
  loadLoginView = () => import('../pages/login.js'),
  doc = globalThis.document,
}) {
  const loadingHost = createGlobalLoadingHost({
    controller: progressController,
    appRoot: rootEl,
    appTitle,
    brandIconUrl,
    doc,
  });
  const teacherMenu = createTeacherMenu({ doc });

  let authService = null;
  let authBootPromise = null;
  let authBootError = null;
  let authBootstrapOpId = null;
  let activeLoginOpId = null;
  let loginViewBuilder = null;
  let loginViewPromise = null;
  let loginViewError = null;
  let lastSignedInUid = null;
  let lastAuthStatus = AUTH_STATUS.UNAUTHENTICATED;

  const teacherControllers = new Map();
  const teacherControllerPromises = new Map();
  const teacherControllerErrors = new Map();

  const uiState = {
    configured: false,
    submitting: false,
    signingOut: false,
    submitError: null,
  };

  function startOp(config) {
    return progressController.start(config).opId;
  }

  function settleOp(opId, status, error = null) {
    if (!opId || !progressController.isActive(opId)) return;
    if (status === LOADING_STATUS.ERROR) progressController.fail(opId, error);
    else if (status === LOADING_STATUS.CANCELLED) progressController.cancel(opId);
    else progressController.complete(opId);
  }

  function settleActiveLoginOp(status, error = null) {
    if (!activeLoginOpId) return;
    const opId = activeLoginOpId;
    activeLoginOpId = null;
    uiState.submitting = false;
    settleOp(opId, status, error);
  }

  function getAuthState() {
    return authService ? authService.getAuthState() : null;
  }

  function adoptAuthBootstrapOp(existingOpId) {
    if (existingOpId && progressController.isActive(existingOpId)) {
      authBootstrapOpId = existingOpId;
    }
  }

  function syncAuthBootstrapOp(route = getActiveRoute()) {
    const state = getAuthState();
    const needsAuthRoute = Boolean(route && routeNeedsAuthBootstrap(route));
    const loginHandoverActive = Boolean(activeLoginOpId && progressController.isActive(activeLoginOpId));

    // While an active teacher-login op is continuously covering sign-in -> data loading,
    // keep that single fullscreen op active instead of dropping and restarting auth-bootstrap (M1).
    if (loginHandoverActive) {
      if (authBootstrapOpId) {
        const oldOp = authBootstrapOpId;
        authBootstrapOpId = null;
        settleOp(oldOp, LOADING_STATUS.CANCELLED);
      }
      if (!needsAuthRoute) {
        settleActiveLoginOp(LOADING_STATUS.CANCELLED);
      }
      return;
    }

    const needsAuthLoading = Boolean(
      needsAuthRoute &&
        !authBootError &&
        (!authService || state?.status === AUTH_STATUS.LOADING)
    );

    if (needsAuthLoading) {
      if (!authBootstrapOpId || !progressController.isActive(authBootstrapOpId)) {
        authBootstrapOpId = startOp({
          scope: 'auth-bootstrap',
          variant: OVERLAY_VARIANT.FULLSCREEN,
          mode: PROGRESS_MODE.INDETERMINATE,
          delayMs: 180,
          label: 'กำลังตรวจสอบสิทธิ์เข้าใช้งาน...',
          detail: route?.title
            ? `กำลังเตรียมข้อมูลสำหรับหน้า${route.title}`
            : 'กำลังเชื่อมต่อระบบยืนยันตัวตน',
        });
      }
    } else if (authBootstrapOpId) {
      const opId = authBootstrapOpId;
      authBootstrapOpId = null;
      if (authBootError) {
        settleOp(opId, LOADING_STATUS.ERROR, authBootError);
      } else if (!needsAuthRoute) {
        settleOp(opId, LOADING_STATUS.CANCELLED);
      } else if (state?.status === AUTH_STATUS.ERROR) {
        settleOp(opId, LOADING_STATUS.ERROR, state.error || null);
      } else {
        settleOp(opId, LOADING_STATUS.SUCCESS);
      }
    }
  }

  function ensureAuthBootstrapped() {
    if (authService) return Promise.resolve(authService);
    if (authBootPromise) return authBootPromise;

    authBootError = null;
    syncAuthBootstrapOp();
    authBootPromise = loadAuthService()
      .then((mod) => {
        const svc = mod.getDefaultAuthService();
        authService = svc;
        uiState.configured = svc.configured;
        lastSignedInUid = svc.getAuthState().uid || null;
        lastAuthStatus = svc.getAuthState().status;

        svc.registerCleanup(() => {
          uiState.submitting = false;
          uiState.signingOut = false;
          uiState.submitError = null;
          activeLoginOpId = null;
          progressController.cancelScope('route-chunk');
          progressController.cancelScope('teacher-login');
        });

        svc.subscribeAuthState((nextState) => {
          const prevSignedIn = Boolean(lastSignedInUid);
          const nextSignedIn = Boolean(nextState.uid);
          const prevStatus = lastAuthStatus;
          lastSignedInUid = nextState.uid || null;
          lastAuthStatus = nextState.status;

          if (nextState.status === AUTH_STATUS.TEACHER) {
            uiState.submitError = null;
          }

          // Continuous Overlay A handoff across signIn -> onAuthStateChanged(LOADING) -> resolveSession (M1)
          if (activeLoginOpId && progressController.isActive(activeLoginOpId)) {
            if (nextState.status === AUTH_STATUS.LOADING) {
              progressController.update(activeLoginOpId, {
                detail: 'กำลังตรวจสอบสิทธิ์บัญชีครูและข้อมูลรายวิชา...',
              });
            } else if (nextState.status === AUTH_STATUS.TEACHER) {
              settleActiveLoginOp(LOADING_STATUS.SUCCESS);
            } else if (nextState.status === AUTH_STATUS.UNAUTHENTICATED) {
              settleActiveLoginOp(LOADING_STATUS.CANCELLED);
            } else {
              settleActiveLoginOp(LOADING_STATUS.ERROR, nextState.error || null);
            }
          }

          syncAuthBootstrapOp();

          const activeRoute = getActiveRoute();
          if (
            activeRoute &&
            (activeRoute.path === '/' || activeRoute.path === '/student' || activeRoute.path === '/privacy') &&
            !prevSignedIn &&
            !nextSignedIn &&
            prevStatus !== AUTH_STATUS.TEACHER &&
            nextState.status !== AUTH_STATUS.TEACHER
          ) {
            return;
          }

          navigate(activeRoute?.path || '/', { replace: true, force: true });
        });

        syncAuthBootstrapOp();
        const activeRoute = getActiveRoute();
        if (activeRoute && routeNeedsAuthBootstrap(activeRoute)) {
          navigate(activeRoute.path || '/', { replace: true, force: true });
        }
        return svc;
      })
      .catch((error) => {
        authBootPromise = null;
        authBootError = error;
        syncAuthBootstrapOp();
        const activeRoute = getActiveRoute();
        if (activeRoute && routeNeedsAuthBootstrap(activeRoute)) {
          renderCurrentRoute();
        }
        return null;
      });
    return authBootPromise;
  }

  function ensureLoginViewLoaded() {
    if (loginViewBuilder) return Promise.resolve(loginViewBuilder);
    if (loginViewPromise) return loginViewPromise;
    loginViewError = null;
    const opId = startOp({
      scope: 'route-chunk',
      variant: OVERLAY_VARIANT.TOP_BAR,
      mode: PROGRESS_MODE.INDETERMINATE,
      supersede: true,
      delayMs: 150,
      label: 'กำลังโหลดหน้าเข้าสู่ระบบ...',
    });
    loginViewPromise = loadLoginView()
      .then((mod) => {
        loginViewBuilder = mod.buildLoginView;
        settleOp(opId, getActiveRoute()?.id === 'login' ? LOADING_STATUS.SUCCESS : LOADING_STATUS.CANCELLED);
        if (getActiveRoute()?.id === 'login') renderCurrentRoute();
        return loginViewBuilder;
      })
      .catch((error) => {
        loginViewPromise = null;
        loginViewError = error;
        settleOp(opId, LOADING_STATUS.ERROR, error);
        if (getActiveRoute()?.id === 'login') renderCurrentRoute();
        return null;
      });
    return loginViewPromise;
  }

  function ensureTeacherControllerLoaded(routeId) {
    if (teacherControllers.has(routeId)) return Promise.resolve(teacherControllers.get(routeId));
    if (teacherControllerPromises.has(routeId)) return teacherControllerPromises.get(routeId);
    const loader = TEACHER_PAGE_LOADERS[routeId];
    if (!loader || !authService) return Promise.resolve(null);
    teacherControllerErrors.delete(routeId);
    const opId = startOp({
      scope: 'route-chunk',
      variant: OVERLAY_VARIANT.TOP_BAR,
      mode: PROGRESS_MODE.INDETERMINATE,
      supersede: true,
      delayMs: 150,
      label: 'กำลังเตรียมพื้นที่ทำงาน...',
    });
    const promise = loader(authService, progressController)
      .then((controller) => {
        teacherControllers.set(routeId, controller);
        teacherControllerPromises.delete(routeId);
        settleOp(opId, getActiveRoute()?.id === routeId ? LOADING_STATUS.SUCCESS : LOADING_STATUS.CANCELLED);
        if (getActiveRoute()?.id === routeId) renderCurrentRoute();
        return controller;
      })
      .catch((error) => {
        teacherControllerPromises.delete(routeId);
        teacherControllerErrors.set(routeId, error);
        settleOp(opId, LOADING_STATUS.ERROR, error);
        if (getActiveRoute()?.id === routeId) renderCurrentRoute();
        return null;
      });
    teacherControllerPromises.set(routeId, promise);
    return promise;
  }

  async function handlePasswordSignIn({ password }) {
    if (uiState.submitting || !authService || !authService.configured) return;
    uiState.submitting = true;
    uiState.submitError = null;
    renderCurrentRoute();

    const opId = startOp({
      scope: 'teacher-login',
      variant: OVERLAY_VARIANT.FULLSCREEN,
      mode: PROGRESS_MODE.INDETERMINATE,
      supersede: true,
      delayMs: 180,
      label: 'กำลังเข้าสู่ระบบสำหรับครู...',
      detail: 'กำลังตรวจสอบรหัสผ่านและโหลดข้อมูลรายวิชา',
    });
    activeLoginOpId = opId;

    try {
      await authService.signInWithPassword(password);
      if (activeLoginOpId !== opId || !progressController.isActive(opId)) return;
      const currentStatus = authService.getAuthState()?.status;
      if (currentStatus === AUTH_STATUS.TEACHER) {
        settleActiveLoginOp(LOADING_STATUS.SUCCESS);
      } else if (
        currentStatus === AUTH_STATUS.ERROR ||
        currentStatus === AUTH_STATUS.DISABLED ||
        currentStatus === AUTH_STATUS.UNAUTHORIZED_TEACHER
      ) {
        settleActiveLoginOp(LOADING_STATUS.ERROR, authService.getAuthState()?.error || null);
      } else {
        // Password accepted; keep Overlay A open while the course data finishes loading (M1).
        progressController.update(opId, { detail: 'กำลังโหลดข้อมูลรายวิชา...' });
      }
    } catch (error) {
      uiState.submitError = error;
      if (activeLoginOpId === opId) {
        settleActiveLoginOp(LOADING_STATUS.ERROR, error);
      } else {
        uiState.submitting = false;
        settleOp(opId, LOADING_STATUS.ERROR, error);
      }
      if (getActiveRoute()?.id === 'login') renderCurrentRoute();
    }
  }

  function selectCourse(courseId) {
    if (!authService) return;
    const proceed = () => authService.selectCourse(courseId);
    const scoreEntryPage = teacherControllers.get('teacher-scores');
    if (getActiveRoute()?.id === 'teacher-scores' && scoreEntryPage?.hasUnsavedChanges()) {
      scoreEntryPage.requestLeaveConfirmation(proceed);
      return;
    }
    proceed();
  }

  async function performSignOut() {
    if (uiState.signingOut || !authService) return;
    uiState.signingOut = true;
    renderCurrentRoute();

    const opId = startOp({
      scope: 'sign-out',
      variant: OVERLAY_VARIANT.FULLSCREEN,
      mode: PROGRESS_MODE.INDETERMINATE,
      supersede: true,
      delayMs: 180,
      label: 'กำลังออกจากระบบ...',
      detail: 'กำลังล้างข้อมูลเซสชันอย่างปลอดภัย',
    });

    try {
      await authService.signOutAndClear();
      settleOp(opId, LOADING_STATUS.SUCCESS);
    } catch (error) {
      uiState.submitError = error;
      settleOp(opId, LOADING_STATUS.ERROR, error);
    } finally {
      if (progressController.isActive(opId)) settleOp(opId, LOADING_STATUS.CANCELLED);
      uiState.signingOut = false;
      navigate('/login', { replace: true, force: true });
    }
  }

  function handleSignOut() {
    if (uiState.signingOut) return;
    const scoreEntryPage = teacherControllers.get('teacher-scores');
    if (getActiveRoute()?.id === 'teacher-scores' && scoreEntryPage?.hasUnsavedChanges()) {
      scoreEntryPage.requestLeaveConfirmation(() => performSignOut());
      return;
    }
    performSignOut();
  }

  function unmountInactive(route, access) {
    for (const [id, controller] of teacherControllers.entries()) {
      if (!route.found || access.renderMode === 'loading' || route.id !== id) {
        controller.unmount();
      }
    }
  }

  function isPendingAuthView(route, access) {
    if (!routeNeedsAuthBootstrap(route)) return false;
    if (!authService) return !authBootError;
    if (access?.renderMode === 'loading') return true;
    if (route.id === 'login') return !loginViewBuilder && !loginViewError;
    if (route.access === 'teacher') {
      const targetId = TEACHER_PAGE_LOADERS[route.id] ? route.id : 'teacher-dashboard';
      return !teacherControllers.has(targetId) && !teacherControllerErrors.has(targetId);
    }
    return false;
  }

  function renderAuthRoute(route, authState, access) {
    if (routeNeedsAuthBootstrap(route) && !authService) {
      if (authBootError) {
        return buildChunkErrorView(route.title, () => {
          authBootError = null;
          ensureAuthBootstrapped();
          renderCurrentRoute();
        });
      }
      ensureAuthBootstrapped();
      if (route.id === 'login') ensureLoginViewLoaded();
      return buildLoadingView(route.title);
    }

    if (access?.renderMode === 'loading') {
      return buildLoadingView(route.title);
    }

    if (route.id === 'login') {
      if (loginViewError) {
        return buildChunkErrorView(route.title, () => {
          loginViewError = null;
          ensureLoginViewLoaded();
          renderCurrentRoute();
        });
      }
      if (!loginViewBuilder) {
        ensureLoginViewLoaded();
        return buildLoadingView(route.title);
      }
      return loginViewBuilder({
        authState,
        uiState,
        appTitle,
        schoolName,
        onPasswordSignIn: handlePasswordSignIn,
        onSignOut: handleSignOut,
      });
    }

    if (route.access === 'teacher') {
      const targetId = TEACHER_PAGE_LOADERS[route.id] ? route.id : 'teacher-dashboard';
      const wrapper = document.createElement('div');
      wrapper.className = 'app-page-stack';

      if (teacherControllerErrors.has(targetId)) {
        wrapper.append(
          buildChunkErrorView(route.title, () => {
            teacherControllerErrors.delete(targetId);
            ensureTeacherControllerLoaded(targetId);
            renderCurrentRoute();
          })
        );
        return wrapper;
      }

      if (!authState?.courseId && targetId !== 'teacher-settings') {
        wrapper.append(buildNoCourseView());
        return wrapper;
      }

      const controller = teacherControllers.get(targetId);
      if (!controller) {
        ensureTeacherControllerLoaded(targetId);
        wrapper.append(buildLoadingView(route.title));
        return wrapper;
      }

      wrapper.append(controller.mount(authState));
      return wrapper;
    }

    return null;
  }

  function buildNoCourseView() {
    const section = document.createElement('section');
    section.className = 'app-card app-card--narrow';
    section.setAttribute('aria-labelledby', 'page-heading');
    const title = document.createElement('h1');
    title.className = 'app-page-title';
    title.id = 'page-heading';
    title.textContent = 'ยังไม่มีรายวิชาในระบบ';
    const detail = document.createElement('p');
    detail.className = 'app-muted';
    detail.textContent =
      'เริ่มต้นด้วยการสร้างรายวิชาแรก (รหัสวิชา ชื่อรายวิชา ภาคเรียน และปีการศึกษา) ที่หน้าตั้งค่า จากนั้นจึงเพิ่มนักเรียนและโครงสร้างคะแนน';
    const link = document.createElement('a');
    link.className = 'app-btn app-btn--primary';
    link.setAttribute('href', '#/teacher/settings');
    link.textContent = 'ไปหน้าตั้งค่าเพื่อสร้างรายวิชา';
    const actions = document.createElement('div');
    actions.className = 'app-actions';
    actions.append(link);
    section.append(title, detail, actions);
    return section;
  }

  function hasUnsavedScores() {
    return Boolean(teacherControllers.get('teacher-scores')?.hasUnsavedChanges());
  }

  function requestLeaveScoreConfirmation(onProceed) {
    teacherControllers.get('teacher-scores')?.requestLeaveConfirmation(onProceed);
  }

  return Object.freeze({
    progressController,
    loadingHost,
    teacherMenu,
    get signingOut() {
      return uiState.signingOut;
    },
    getAuthState,
    selectCourse,
    subscribeCourses: (listener) => authService?.subscribeCourses(listener) ?? (() => {}),
    adoptAuthBootstrapOp,
    ensureAuthBootstrapped,
    ensureLoginViewLoaded,
    handleSignOut,
    unmountInactive,
    isPendingAuthView,
    renderAuthRoute,
    syncAuthBootstrapOp,
    syncZone: (zone) => loadingHost.syncZone(zone),
    hasUnsavedScores,
    requestLeaveScoreConfirmation,
  });
}
