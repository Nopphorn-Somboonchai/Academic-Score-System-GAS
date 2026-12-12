// Teacher session for the GAS backend: one shared teacher password (`admin.login`), a session
// token held in memory only (a reload asks for the password again) and the active course the
// teacher is working on. Pages receive `courseId` and `course` through the auth state exactly as
// the ported pages expect.
import { AUTH_STATUS } from './auth-guard.js';
import { API_ERROR_MESSAGES, hasSession, login, logout, onSessionLost } from '../api/client.js';
import { applicationEnabled } from '../api/config.js';
import * as cache from '../api/store.js';
import { TEACHER_UID, mapCourse } from '../api/gas-store.js';

const COURSE_KEY = 'academic-score.active-course';
const MAX_PASSWORD_LENGTH = 128;

const LOGIN_ERRORS = Object.freeze({
  INVALID_CREDENTIALS: { message: API_ERROR_MESSAGES.INVALID_CREDENTIALS,
    guidance: 'กรุณาตรวจสอบรหัสผ่านสำหรับครูผู้สอน แล้วลองใหม่อีกครั้ง', recoverable: true },
  COOLDOWN: { message: API_ERROR_MESSAGES.COOLDOWN, guidance: 'ระบบพักการเข้าสู่ระบบชั่วคราวเพื่อป้องกันการเดารหัสผ่าน',
    recoverable: true },
  TRANSPORT_ONLY: { message: 'ระบบยังไม่เปิดให้ครูเข้าสู่ระบบบนเว็บไซต์นี้',
    guidance: 'ระหว่างทดสอบ ให้ใช้เครื่องที่รันระบบทดลอง (npm run dev) ตามคู่มือการตั้งค่า', recoverable: false },
  'validation/invalid-input': { message: 'กรุณากรอกรหัสผ่าน', guidance: 'กรุณากรอกรหัสผ่านสำหรับครูผู้สอน',
    recoverable: true },
});

const FALLBACK_ERROR = Object.freeze({
  code: 'auth/unknown',
  message: 'ไม่สามารถเข้าสู่ระบบหรือตรวจสอบสิทธิ์ได้ในขณะนี้',
  guidance: 'กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง',
  recoverable: true,
});

export function validateTeacherLoginInput({ password: rawPassword } = {}) {
  const password = typeof rawPassword === 'string' ? rawPassword : '';
  if (password.length === 0) {
    return { valid: false, value: null, errors: { password: 'กรุณากรอกรหัสผ่าน' } };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { valid: false, value: null, errors: { password: 'รหัสผ่านยาวเกินขีดจำกัดที่กำหนด' } };
  }
  return { valid: true, value: { password }, errors: {} };
}

export function mapAuthError(error) {
  const code = typeof error?.code === 'string' ? error.code : '';
  const entry = LOGIN_ERRORS[code];
  if (entry) return { code, ...entry };
  if (error?.isApiError) {
    return { code, message: error.message, guidance: FALLBACK_ERROR.guidance, recoverable: error.recoverable };
  }
  return { ...FALLBACK_ERROR };
}

function authError(code) {
  const mapped = mapAuthError({ code });
  const error = new Error(mapped.message);
  error.name = 'AuthServiceError';
  error.code = code;
  error.guidance = mapped.guidance;
  error.recoverable = mapped.recoverable;
  error.isAuthError = true;
  return error;
}

const BASE_STATE = Object.freeze({
  status: AUTH_STATUS.UNAUTHENTICATED,
  role: null,
  uid: null,
  email: null,
  displayName: null,
  providerId: null,
  courseId: null,
  course: null,
  courses: [],
  reason: null,
  error: null,
});

function readStoredCourse() {
  try {
    return globalThis.sessionStorage?.getItem(COURSE_KEY) ?? null;
  } catch {
    return null;
  }
}

function storeCourse(courseId) {
  try {
    if (courseId) globalThis.sessionStorage?.setItem(COURSE_KEY, courseId);
    else globalThis.sessionStorage?.removeItem(COURSE_KEY);
  } catch {
    // Private browsing may block storage; the selection then lasts for this page only.
  }
}

/** Courses sorted for the selector: active first, then subject code, newest year first. */
export function listCourseOptions() {
  return cache.rows('Courses').map(mapCourse).sort((a, b) =>
    (a.status === 'archived') - (b.status === 'archived') ||
    String(b.academicYear).localeCompare(String(a.academicYear)) ||
    String(b.term).localeCompare(String(a.term)) ||
    a.subjectCode.localeCompare(b.subjectCode, 'th') || a.id.localeCompare(b.id));
}

export function createAuthService() {
  const cleanupCallbacks = new Set();
  const stateListeners = new Set();
  const courseListeners = new Set();
  let state = { ...BASE_STATE };
  let courseFingerprint = '';

  function emit(next) {
    state = next;
    for (const listener of stateListeners) {
      try {
        listener(state);
      } catch {
        // Keep the remaining subscribers in sync.
      }
    }
  }

  function teacherState(courseId) {
    const courses = listCourseOptions();
    const course = courses.find(item => item.id === courseId) ?? courses.find(item => item.status === 'active') ??
      courses[0] ?? null;
    storeCourse(course?.id ?? null);
    return {
      ...BASE_STATE,
      status: AUTH_STATUS.TEACHER,
      role: 'teacher',
      uid: TEACHER_UID,
      displayName: 'ครูผู้สอน',
      providerId: 'password',
      courseId: course?.id ?? null,
      course,
      courses,
    };
  }

  function coursesKey() {
    return JSON.stringify(cache.rows('Courses').map(row => [row.id, row.version]));
  }

  // Course renames and new courses refresh the header selector without re-mounting the page.
  cache.subscribe(() => {
    if (state.status !== AUTH_STATUS.TEACHER || !cache.isLoaded()) return;
    const key = coursesKey();
    if (key === courseFingerprint) return;
    courseFingerprint = key;
    const next = teacherState(state.courseId);
    const switched = next.courseId !== state.courseId;
    if (switched) {
      emit(next);
    } else {
      state = next;
      for (const listener of courseListeners) listener(state);
    }
  });

  function runCleanups() {
    for (const callback of cleanupCallbacks) {
      try {
        callback();
      } catch {
        // Every registered store must still reset.
      }
    }
  }

  function clearSessionData() {
    runCleanups();
    cache.clear();
  }

  onSessionLost(() => {
    if (state.status !== AUTH_STATUS.TEACHER) return;
    clearSessionData();
    emit({ ...BASE_STATE, reason: 'session_expired' });
  });

  async function signInWithPassword(password) {
    if (!applicationEnabled) throw authError('TRANSPORT_ONLY');
    const check = validateTeacherLoginInput({ password });
    if (!check.valid) throw authError('validation/invalid-input');
    await login(check.value.password);
    emit({ ...BASE_STATE, status: AUTH_STATUS.LOADING });
    try {
      await cache.ensureLoaded({ force: true });
    } catch (error) {
      const mapped = mapAuthError(error);
      emit({ ...BASE_STATE, status: AUTH_STATUS.ERROR, reason: 'data_load_failed', error: mapped });
      throw error;
    }
    courseFingerprint = coursesKey();
    emit(teacherState(readStoredCourse()));
    return state;
  }

  async function signOutAndClear() {
    try {
      await logout();
    } finally {
      clearSessionData();
      emit({ ...BASE_STATE });
    }
  }

  function selectCourse(courseId) {
    if (state.status !== AUTH_STATUS.TEACHER || courseId === state.courseId) return;
    if (!cache.find('Courses', courseId)) return;
    // Pages keep per-course state; reset it so the next mount loads the selected course.
    runCleanups();
    emit(teacherState(courseId));
  }

  return {
    configured: applicationEnabled,
    getAuthState: () => state,
    hasSession,
    signInWithPassword,
    signOutAndClear,
    selectCourse,
    refreshCourses() {
      if (state.status === AUTH_STATUS.TEACHER) emit(teacherState(state.courseId));
    },
    subscribeAuthState(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    subscribeCourses(listener) {
      courseListeners.add(listener);
      return () => courseListeners.delete(listener);
    },
    registerCleanup(fn) {
      if (typeof fn !== 'function') return () => {};
      cleanupCallbacks.add(fn);
      return () => cleanupCallbacks.delete(fn);
    },
    clearSessionData,
  };
}

let defaultService = null;
export function getDefaultAuthService() {
  defaultService ??= createAuthService();
  return defaultService;
}
