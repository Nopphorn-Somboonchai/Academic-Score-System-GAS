import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_STATUS,
  createRouteGuard,
  evaluateRouteAccess,
  resolveRoleState,
} from '../../src/auth/auth-guard.js';

const COURSE_ID = 'physics6_demo_2569_2';

const PUBLIC_STUDENT_ROUTE = Object.freeze({ path: '/', id: 'student-lookup', access: 'public', found: true });
const PUBLIC_STUDENT_ALIAS = Object.freeze({ path: '/student', id: 'student-lookup-alias', access: 'public', found: true });
const PRIVACY_ROUTE = Object.freeze({ path: '/privacy', id: 'privacy', access: 'public', found: true });
const LOGIN_ROUTE = Object.freeze({ path: '/login', id: 'login', access: 'public', found: true });
const TEACHER_ROUTES = [
  '/teacher',
  '/teacher/students',
  '/teacher/assessments',
  '/teacher/scores',
  '/teacher/export',
  '/teacher/reports',
  '/teacher/settings',
].map((path) => Object.freeze({ path, id: path.replace(/\//g, '-').slice(1), access: 'teacher', found: true }));

test('D021 resolveRoleState derives fail-closed teacher-only states and denies non-teacher authenticated accounts', () => {
  const unauth = resolveRoleState({ sessionUser: null, activeCourseId: COURSE_ID });
  assert.equal(unauth.status, AUTH_STATUS.UNAUTHENTICATED);
  assert.equal(unauth.role, null);
  assert.equal(unauth.uid, null);

  const missingCourse = resolveRoleState({
    sessionUser: { uid: 'teacher_a', email: 'teacher@demo.local' },
    userProfile: { role: 'teacher', status: 'active' },
    activeCourseId: null,
  });
  assert.equal(missingCourse.status, AUTH_STATUS.ERROR);
  assert.equal(missingCourse.role, null);
  assert.equal(missingCourse.reason, 'missing_course_config');

  const disabled = resolveRoleState({
    sessionUser: { uid: 'teacher_disabled', email: 'disabled@demo.local' },
    userProfile: { role: 'teacher', status: 'disabled' },
    activeCourseId: COURSE_ID,
  });
  assert.equal(disabled.status, AUTH_STATUS.DISABLED);
  assert.equal(disabled.role, null);
  assert.equal(disabled.reason, 'account_disabled');

  const teacherOwner = resolveRoleState({
    sessionUser: {
      uid: 'teacher_a',
      email: 'teacher@demo.local',
      displayName: 'ครูสมมติ',
      providerData: [{ providerId: 'password' }],
    },
    userProfile: { role: 'teacher', status: 'active' },
    course: { title: 'ฟิสิกส์ 6', teacherUid: 'teacher_a' },
    activeCourseId: COURSE_ID,
  });
  assert.equal(teacherOwner.status, AUTH_STATUS.TEACHER);
  assert.equal(teacherOwner.role, 'teacher');
  assert.equal(teacherOwner.providerId, 'password');
  assert.equal(teacherOwner.courseId, COURSE_ID);
  assert.equal(teacherOwner.reason, null);

  const teacherNotOwner = resolveRoleState({
    sessionUser: { uid: 'teacher_b', email: 'other@demo.local' },
    userProfile: { role: 'teacher', status: 'active' },
    course: null,
    courseAccessDenied: true,
    activeCourseId: COURSE_ID,
  });
  assert.equal(teacherNotOwner.status, AUTH_STATUS.UNAUTHORIZED_TEACHER);
  assert.equal(teacherNotOwner.role, null);
  assert.equal(teacherNotOwner.reason, 'not_course_owner');

  // D021: Authenticated user WITHOUT teacher role (legacy student or unknown account) MUST be denied Teacher Portal
  const nonTeacherStudent = resolveRoleState({
    sessionUser: { uid: 'legacy_student_uid', email: 'student@demo.local' },
    userProfile: { role: 'student', status: 'active' },
    activeCourseId: COURSE_ID,
  });
  assert.equal(nonTeacherStudent.status, AUTH_STATUS.UNAUTHORIZED_TEACHER);
  assert.equal(nonTeacherStudent.role, null);
  assert.equal(nonTeacherStudent.reason, 'not_teacher_role');

  const noProfileAccount = resolveRoleState({
    sessionUser: { uid: 'random_auth_uid', email: 'random@demo.local' },
    userProfile: null,
    activeCourseId: COURSE_ID,
  });
  assert.equal(noProfileAccount.status, AUTH_STATUS.UNAUTHORIZED_TEACHER);
  assert.equal(noProfileAccount.role, null);
  assert.equal(noProfileAccount.reason, 'not_teacher_role');
});

test('D021 evaluateRouteAccess never blocks public student lookup or /privacy on auth loading, and protects teacher routes fail-closed', () => {
  for (const status of Object.values(AUTH_STATUS)) {
    for (const pubRoute of [PUBLIC_STUDENT_ROUTE, PUBLIC_STUDENT_ALIAS, PRIVACY_ROUTE]) {
      const decision = evaluateRouteAccess(pubRoute, { status });
      assert.equal(decision.allow, true, `${pubRoute.path} must be allowed immediately for ${status}`);
      assert.equal(decision.redirectTo, null);
      assert.equal(decision.renderMode, 'route');
    }
  }

  // Protected teacher route while loading preserves deep link without role flash
  const loadingTeacher = evaluateRouteAccess(TEACHER_ROUTES[3], { status: AUTH_STATUS.LOADING });
  assert.equal(loadingTeacher.allow, false);
  assert.equal(loadingTeacher.redirectTo, null);
  assert.equal(loadingTeacher.renderMode, 'loading');

  // Login waits on loading so already-signed-in teacher redirects cleanly without form flash
  const loadingLogin = evaluateRouteAccess(LOGIN_ROUTE, { status: AUTH_STATUS.LOADING });
  assert.equal(loadingLogin.allow, false);
  assert.equal(loadingLogin.redirectTo, null);
  assert.equal(loadingLogin.renderMode, 'loading');

  // Branded 404 is always allowed
  const notFound = evaluateRouteAccess(
    { found: false, id: 'not-found', path: '/nope', access: 'public' },
    { status: AUTH_STATUS.UNAUTHENTICATED }
  );
  assert.equal(notFound.allow, true);
  assert.equal(notFound.renderMode, 'route');
});

test('D021 createRouteGuard enforces teacher-only protection and redirects active teachers from /login to /teacher', () => {
  for (const status of [
    AUTH_STATUS.UNAUTHENTICATED,
    AUTH_STATUS.DISABLED,
    AUTH_STATUS.UNAUTHORIZED_TEACHER,
    AUTH_STATUS.ERROR,
  ]) {
    const guard = createRouteGuard(() => ({ status }));
    assert.equal(guard(PUBLIC_STUDENT_ROUTE), null);
    assert.equal(guard(PUBLIC_STUDENT_ALIAS), null);
    assert.equal(guard(PRIVACY_ROUTE), null);
    assert.equal(guard(LOGIN_ROUTE), null);
    for (const route of TEACHER_ROUTES) {
      assert.equal(guard(route), '/login', `${status} must redirect ${route.path} to /login`);
    }
  }

  const teacherGuard = createRouteGuard(() => ({ status: AUTH_STATUS.TEACHER }));
  assert.equal(teacherGuard(LOGIN_ROUTE), '/teacher');
  assert.equal(teacherGuard(PUBLIC_STUDENT_ROUTE), null);
  assert.equal(teacherGuard(PUBLIC_STUDENT_ALIAS), null);
  assert.equal(teacherGuard(PRIVACY_ROUTE), null);
  for (const route of TEACHER_ROUTES) {
    assert.equal(teacherGuard(route), null, `teacher allowed on ${route.path}`);
  }
});
