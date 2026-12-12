export const AUTH_STATUS = Object.freeze({
  LOADING: 'loading',
  UNAUTHENTICATED: 'unauthenticated',
  DISABLED: 'disabled',
  TEACHER: 'teacher',
  UNAUTHORIZED_TEACHER: 'unauthorized_teacher',
  ERROR: 'error',
});

const PUBLIC_UNBLOCKED_PATHS = new Set(['/', '/student', '/privacy']);

function extractProviderId(sessionUser) {
  if (!sessionUser) {
    return null;
  }
  const providerEntry = Array.isArray(sessionUser.providerData)
    ? sessionUser.providerData.find((entry) => entry && typeof entry.providerId === 'string')
    : null;
  if (providerEntry) {
    return providerEntry.providerId;
  }
  if (typeof sessionUser.providerId === 'string' && sessionUser.providerId !== 'session') {
    return sessionUser.providerId;
  }
  return null;
}

function createBaseState(sessionUser, activeCourseId) {
  const uid =
    sessionUser && typeof sessionUser.uid === 'string' && sessionUser.uid.trim() !== ''
      ? sessionUser.uid
      : null;

  return {
    status: AUTH_STATUS.UNAUTHENTICATED,
    role: null,
    uid,
    email:
      sessionUser && typeof sessionUser.email === 'string' && sessionUser.email.trim() !== ''
        ? sessionUser.email.trim()
        : null,
    displayName:
      sessionUser && typeof sessionUser.displayName === 'string'
        ? sessionUser.displayName
        : null,
    providerId: extractProviderId(sessionUser),
    courseId:
      typeof activeCourseId === 'string' && activeCourseId.trim() !== ''
        ? activeCourseId.trim()
        : null,
    course: null,
    reason: null,
    error: null,
  };
}

export function resolveRoleState({
  sessionUser = null,
  userProfile = null,
  course = null,
  activeCourseId = null,
  courseAccessDenied = false,
} = {}) {
  const base = createBaseState(sessionUser, activeCourseId);

  if (!base.uid) {
    return base;
  }

  if (userProfile && userProfile.status === 'disabled') {
    return {
      ...base,
      status: AUTH_STATUS.DISABLED,
      reason: 'account_disabled',
    };
  }

  if (!base.courseId) {
    return {
      ...base,
      status: AUTH_STATUS.ERROR,
      reason: 'missing_course_config',
    };
  }

  if (userProfile && userProfile.role === 'teacher' && userProfile.status === 'active') {
    if (!courseAccessDenied && course && course.teacherUid === base.uid) {
      return {
        ...base,
        status: AUTH_STATUS.TEACHER,
        role: 'teacher',
        course,
      };
    }

    return {
      ...base,
      status: AUTH_STATUS.UNAUTHORIZED_TEACHER,
      reason: 'not_course_owner',
    };
  }

  // D021 fail-closed: any session without the active teacher role is denied the Teacher Portal
  return {
    ...base,
    status: AUTH_STATUS.UNAUTHORIZED_TEACHER,
    reason: 'not_teacher_role',
  };
}

export function getHomeRouteForAuthState(authState) {
  if (authState?.status === AUTH_STATUS.TEACHER) {
    return '/teacher';
  }
  return '/';
}

export function evaluateRouteAccess(route, authState) {
  if (!route || route.found === false || route.id === 'not-found') {
    return { allow: true, redirectTo: null, renderMode: 'route' };
  }

  // D021: Public student lookup and privacy pages must NEVER block on teacher session loading
  if (PUBLIC_UNBLOCKED_PATHS.has(route.path)) {
    return { allow: true, redirectTo: null, renderMode: 'route' };
  }

  const status = authState?.status;
  if (!status || status === AUTH_STATUS.LOADING) {
    return { allow: false, redirectTo: null, renderMode: 'loading' };
  }

  if (route.path === '/login') {
    if (status === AUTH_STATUS.TEACHER) {
      return { allow: false, redirectTo: '/teacher', renderMode: 'redirect' };
    }
    return { allow: true, redirectTo: null, renderMode: 'route' };
  }

  if (route.access === 'teacher') {
    if (status === AUTH_STATUS.TEACHER) {
      return { allow: true, redirectTo: null, renderMode: 'route' };
    }
    return { allow: false, redirectTo: '/login', renderMode: 'redirect' };
  }

  return { allow: false, redirectTo: '/', renderMode: 'redirect' };
}

export function createRouteGuard(getAuthState) {
  return (route) => evaluateRouteAccess(route, getAuthState()).redirectTo;
}
