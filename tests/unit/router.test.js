import test from 'node:test';
import assert from 'node:assert/strict';
import { ROUTES, createRouter, normalizePathname, resolveRoute } from '../../src/router.js';

test('normalizePathname cleans trailing slashes, duplicate slashes, query, and hash', () => {
  assert.equal(normalizePathname('/'), '/');
  assert.equal(normalizePathname(''), '/');
  assert.equal(normalizePathname('/login/'), '/login');
  assert.equal(normalizePathname('//teacher///scores/?room=m6_1#top'), '/teacher/scores');
  assert.equal(normalizePathname('privacy/'), '/privacy');
  assert.equal(normalizePathname('/student/?id=00101'), '/student');
});

test('resolveRoute serves public Student ID lookup directly at / and /student (D021)', () => {
  const rootMatch = resolveRoute('/');
  assert.equal(rootMatch.found, true);
  assert.equal(rootMatch.id, 'student-lookup');
  assert.equal(rootMatch.path, '/');
  assert.equal(rootMatch.access, 'public');
  assert.equal(rootMatch.redirectedFrom, null);

  const studentMatch = resolveRoute('/student');
  assert.equal(studentMatch.found, true);
  assert.equal(studentMatch.id, 'student-lookup');
  assert.equal(studentMatch.path, '/student');
  assert.equal(studentMatch.access, 'public');
  assert.equal(studentMatch.redirectedFrom, null);
});

test('resolveRoute matches public /login and /privacy routes directly', () => {
  const login = resolveRoute('/login');
  assert.equal(login.found, true);
  assert.equal(login.id, 'login');
  assert.equal(login.access, 'public');
  assert.equal(login.redirectedFrom, null);

  const privacy = resolveRoute('/privacy/');
  assert.equal(privacy.found, true);
  assert.equal(privacy.id, 'privacy');
  assert.equal(privacy.path, '/privacy');
  assert.equal(privacy.access, 'public');
});

test('resolveRoute redirects deprecated student binding routes cleanly (/pending -> /, /teacher/approvals -> /teacher)', () => {
  const pending = resolveRoute('/pending');
  assert.equal(pending.found, true);
  assert.equal(pending.id, 'student-lookup');
  assert.equal(pending.path, '/');
  assert.equal(pending.requestedPath, '/pending');
  assert.equal(pending.redirectedFrom, '/pending');

  // Unauthenticated visitor to /teacher/approvals is redirected through /teacher guard to /login
  const unauthGuard = (route) => (route.access === 'teacher' ? '/login' : null);
  const approvalsUnauth = resolveRoute('/teacher/approvals', { guard: unauthGuard });
  assert.equal(approvalsUnauth.found, true);
  assert.equal(approvalsUnauth.id, 'login');
  assert.equal(approvalsUnauth.path, '/login');
  assert.equal(approvalsUnauth.requestedPath, '/teacher/approvals');
  assert.equal(approvalsUnauth.redirectedFrom, '/teacher/approvals');

  // Authenticated teacher visiting /teacher/approvals lands on /teacher
  const teacherGuard = () => null;
  const approvalsTeacher = resolveRoute('/teacher/approvals', { guard: teacherGuard });
  assert.equal(approvalsTeacher.found, true);
  assert.equal(approvalsTeacher.id, 'teacher-dashboard');
  assert.equal(approvalsTeacher.path, '/teacher');
  assert.equal(approvalsTeacher.requestedPath, '/teacher/approvals');
  assert.equal(approvalsTeacher.redirectedFrom, '/teacher/approvals');
});

test('resolveRoute matches all 7 active teacher routes (publish removed in the GAS port) and excludes removed binding routes from ROUTES', () => {
  const expectedTeacherRoutes = [
    ['/teacher', 'teacher-dashboard', 'teacher'],
    ['/teacher/students', 'teacher-students', 'teacher'],
    ['/teacher/assessments', 'teacher-assessments', 'teacher'],
    ['/teacher/scores', 'teacher-scores', 'teacher'],
    ['/teacher/export', 'teacher-export', 'teacher'],
    ['/teacher/reports', 'teacher-reports', 'teacher'],
    ['/teacher/settings', 'teacher-settings', 'teacher'],
  ];

  for (const [path, expectedId, expectedAccess] of expectedTeacherRoutes) {
    const match = resolveRoute(path);
    assert.equal(match.found, true, `expected ${path} to resolve`);
    assert.equal(match.path, path);
    assert.equal(match.id, expectedId);
    assert.equal(match.access, expectedAccess);
  }

  assert.equal(ROUTES.some((r) => r.path === '/pending'), false);
  assert.equal(ROUTES.some((r) => r.path === '/teacher/approvals'), false);
});

test('resolveRoute returns not-found for unknown routes without exposing protected screens', () => {
  const unknown = resolveRoute('/teacher/nonexistent');
  assert.equal(unknown.found, false);
  assert.equal(unknown.id, 'not-found');
  assert.equal(unknown.path, '/teacher/nonexistent');
  assert.equal(unknown.access, 'public');

  const unusual = resolveRoute('/<script>alert(1)</script>');
  assert.equal(unusual.found, false);
  assert.equal(unusual.id, 'not-found');
  assert.equal(unusual.path, '/<script>alert(1)</script>');
});

test('resolveRoute applies optional guard hook redirects safely without loops', () => {
  const unauthGuard = (route) => (route.access === 'public' ? null : '/login');
  const blocked = resolveRoute('/teacher/scores', { guard: unauthGuard });
  assert.equal(blocked.found, true);
  assert.equal(blocked.path, '/login');
  assert.equal(blocked.id, 'login');
  assert.equal(blocked.requestedPath, '/teacher/scores');
  assert.equal(blocked.redirectedFrom, '/teacher/scores');

  const teacherGuard = (route) => (route.path === '/login' ? '/teacher' : null);
  const teacherFromLogin = resolveRoute('/login', { guard: teacherGuard });
  assert.equal(teacherFromLogin.found, true);
  assert.equal(teacherFromLogin.path, '/teacher');
  assert.equal(teacherFromLogin.redirectedFrom, '/login');

  const selfGuard = (route) => route.path;
  const noLoop = resolveRoute('/', { guard: selfGuard });
  assert.equal(noLoop.found, true);
  assert.equal(noLoop.path, '/');
  assert.equal(noLoop.redirectedFrom, null);

  const badTarget = resolveRoute('/teacher/scores', { guard: () => '/missing-target' });
  assert.equal(badTarget.found, false);
  assert.equal(badTarget.id, 'not-found');
  assert.equal(badTarget.redirectedFrom, '/teacher/scores');
});

test('createRouter beforeNavigate blocks navigation when unsaved guard returns false and allows force navigation', () => {
  const listeners = { popstate: [], click: [] };
  const historyStack = ['/teacher/scores'];
  let currentPath = '/teacher/scores';
  const renderedPaths = [];

  const mockWindow = {
    // GAS port: hash routing for GitHub Pages (#/teacher/scores under the project base path).
    location: {
      pathname: '/Academic-Score-System-GAS/',
      search: '',
      get hash() {
        return `#${currentPath}`;
      },
      href: 'http://localhost/Academic-Score-System-GAS/#/teacher/scores',
      origin: 'http://localhost',
    },
    history: {
      pushState(_s, _t, url) {
        assert.equal(url.startsWith('/Academic-Score-System-GAS/#/'), true, url);
        currentPath = url.slice(url.indexOf('#') + 1);
        historyStack.push(currentPath);
      },
      replaceState(_s, _t, url) {
        assert.equal(url.startsWith('/Academic-Score-System-GAS/#/'), true, url);
        currentPath = url.slice(url.indexOf('#') + 1);
        historyStack[historyStack.length - 1] = currentPath;
      },
    },
    addEventListener(type, fn) {
      listeners[type]?.push(fn);
    },
    removeEventListener(type, fn) {
      listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
    },
    document: {
      addEventListener(type, fn) {
        listeners[type]?.push(fn);
      },
      removeEventListener(type, fn) {
        listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
      },
    },
  };

  let dirty = true;
  const blockedTargets = [];
  const router = createRouter({
    windowRef: mockWindow,
    beforeNavigate({ fromPath, toPath }) {
      if (dirty && fromPath !== toPath) {
        blockedTargets.push({ fromPath, toPath });
        return false;
      }
      return true;
    },
    onRouteChange(route) {
      renderedPaths.push(route.path);
    },
  });

  router.start();
  assert.deepEqual(renderedPaths, ['/teacher/scores']);

  const blocked = router.navigate('/teacher/export');
  assert.equal(blocked.blocked, true);
  assert.equal(currentPath, '/teacher/scores');
  assert.deepEqual(blockedTargets, [{ fromPath: '/teacher/scores', toPath: '/teacher/export' }]);
  assert.deepEqual(renderedPaths, ['/teacher/scores']);

  const forced = router.navigate('/login', { replace: true, force: true });
  assert.equal(forced.path, '/login');
  assert.equal(currentPath, '/login');
  assert.deepEqual(renderedPaths, ['/teacher/scores', '/login']);

  dirty = false;
  router.navigate('/teacher/export');
  assert.equal(currentPath, '/teacher/export');
  router.destroy();
});
