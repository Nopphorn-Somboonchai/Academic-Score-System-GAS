// Navigation model (UI04-06a, owner request 2026-12-05). Pure data: which links the header shows
// and which teacher pages the left hamburger menu lists. Routes and guards are unchanged; the
// router still decides access and the Apps Script server still enforces it.
import { ROUTES } from '../router.js';
import { AUTH_STATUS } from '../auth/auth-guard.js';

export const TEACHER_MENU_ID = 'app-teacher-menu';
export const MOBILE_MENU_ID = 'app-mobile-menu';

const TEACHER_HEADER_ITEMS = Object.freeze([
  Object.freeze({ href: '/teacher', label: 'แดชบอร์ดครู' }),
  Object.freeze({ href: '/privacy', label: 'นโยบาย' }),
]);

const PUBLIC_HEADER_ITEMS = Object.freeze([
  Object.freeze({ href: '/', label: 'ตรวจสอบคะแนน' }),
  Object.freeze({ href: '/login', label: 'เข้าสู่ระบบสำหรับครู' }),
  Object.freeze({ href: '/privacy', label: 'นโยบายความเป็นส่วนตัว' }),
]);

const TEACHER_ROUTES = ROUTES.filter((route) => route.access === 'teacher');

export function shouldShowTeacherMenu(authState) {
  return authState?.status === AUTH_STATUS.TEACHER;
}

export function shouldShowPublicMobileMenu(authState) {
  return !shouldShowTeacherMenu(authState);
}

export function getHeaderNavItems(authState) {
  const items = shouldShowTeacherMenu(authState) ? TEACHER_HEADER_ITEMS : PUBLIC_HEADER_ITEMS;
  return items.map((item) => ({ ...item }));
}

export function getTeacherMenuItems(activePath) {
  return TEACHER_ROUTES.map((route) => ({
    href: route.path,
    label: route.title,
    current: route.path === activePath,
  }));
}
