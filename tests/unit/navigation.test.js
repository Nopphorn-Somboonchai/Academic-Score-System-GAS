import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MOBILE_MENU_ID,
  TEACHER_MENU_ID,
  getHeaderNavItems,
  getTeacherMenuItems,
  shouldShowPublicMobileMenu,
  shouldShowTeacherMenu,
} from '../../src/components/navigation.js';

// UI04-06a (owner request 2026-12-05): the teacher header keeps only แดชบอร์ดครู and นโยบาย;
// every teacher page moves into the left hamburger menu. Synthetic auth states only.
const teacher = { status: 'teacher', uid: 'synthetic-teacher-uid' };
const anonymous = { status: 'unauthenticated', uid: null };

describe('UI04-06a header links', () => {
  test('a signed-in teacher sees only แดชบอร์ดครู and นโยบาย in the header', () => {
    assert.deepEqual(getHeaderNavItems(teacher), [
      { href: '/teacher', label: 'แดชบอร์ดครู' },
      { href: '/privacy', label: 'นโยบาย' },
    ]);
  });

  test('the crossed-out header links are gone for teachers', () => {
    const hrefs = getHeaderNavItems(teacher).map((item) => item.href);
    for (const removed of ['/teacher/students', '/teacher/scores', '/teacher/publish', '/teacher/export']) {
      assert.equal(hrefs.includes(removed), false, removed);
    }
  });

  test('public visitors keep the unchanged public links', () => {
    assert.deepEqual(getHeaderNavItems(anonymous), [
      { href: '/', label: 'ตรวจสอบคะแนน' },
      { href: '/login', label: 'เข้าสู่ระบบสำหรับครู' },
      { href: '/privacy', label: 'นโยบายความเป็นส่วนตัว' },
    ]);
    assert.deepEqual(getHeaderNavItems(null), getHeaderNavItems(anonymous));
  });
});

describe('UI04-06a teacher hamburger menu', () => {
  test('only a signed-in teacher gets the menu', () => {
    assert.equal(shouldShowTeacherMenu(teacher), true);
    for (const status of ['loading', 'unauthenticated', 'disabled', 'unauthorized_teacher', 'error']) {
      assert.equal(shouldShowTeacherMenu({ status }), false, status);
    }
    assert.equal(shouldShowTeacherMenu(null), false);
  });

  test('lists the eight teacher pages in route order', () => {
    assert.equal(TEACHER_MENU_ID, 'app-teacher-menu');
    assert.deepEqual(
      getTeacherMenuItems('/teacher').map((item) => [item.href, item.label]),
      [
        ['/teacher', 'แดชบอร์ดครู'],
        ['/teacher/students', 'จัดการนักเรียน'],
        ['/teacher/assessments', 'โครงสร้างบทเรียนและเกณฑ์คะแนน'],
        ['/teacher/scores', 'บันทึกคะแนน'],
        ['/teacher/export', 'ส่งออกคะแนน'],
        ['/teacher/reports', 'รายงานและประวัติการใช้งาน'],
        ['/teacher/settings', 'ตั้งค่ารายวิชาและสำรองข้อมูล'],
      ]
    );
  });

  test('marks exactly the current page', () => {
    const current = getTeacherMenuItems('/teacher/scores').filter((item) => item.current);
    assert.deepEqual(current.map((item) => item.href), ['/teacher/scores']);
    assert.equal(getTeacherMenuItems('/privacy').some((item) => item.current), false);
  });

  test('never offers the retired /teacher/approvals page', () => {
    assert.equal(getTeacherMenuItems('/teacher').some((item) => item.href === '/teacher/approvals'), false);
    assert.equal(getHeaderNavItems(teacher).some((item) => item.href === '/teacher/approvals'), false);
  });
});

describe('UI05-01 public mobile menu (O2)', () => {
  test('uses the documented disclosure menu ID', () => {
    assert.equal(MOBILE_MENU_ID, 'app-mobile-menu');
  });

  test('is shown for public and non-teacher states, and never alongside the teacher menu', () => {
    assert.equal(shouldShowPublicMobileMenu(anonymous), true);
    assert.equal(shouldShowPublicMobileMenu(null), true);
    for (const status of ['loading', 'unauthenticated', 'disabled', 'unauthorized_teacher', 'error']) {
      assert.equal(shouldShowPublicMobileMenu({ status }), true, status);
      assert.equal(shouldShowTeacherMenu({ status }), false, status);
    }
    assert.equal(shouldShowPublicMobileMenu(teacher), false);
    assert.equal(shouldShowTeacherMenu(teacher), true);
  });
});
