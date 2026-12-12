// Ported from the original login view-model tests and adapted to the GAS teacher login:
// one shared teacher password (no e-mail, no reset link, no public signup), session-expiry notice,
// and a production build that is transport-only until the Owner approves hosting.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AUTH_STATUS } from '../../src/auth/auth-guard.js';
import { mapAuthError, validateTeacherLoginInput } from '../../src/auth/auth-service.js';
import { getLoginViewState } from '../../src/pages/login.js';

const SIGNED_OUT = Object.freeze({ status: AUTH_STATUS.UNAUTHENTICATED, uid: null, error: null, reason: null });

test('getLoginViewState enables the teacher password login without public signup and disables while submitting', () => {
  const ready = getLoginViewState(SIGNED_OUT, { configured: true, submitting: false, submitError: null });
  assert.equal(ready.buttonDisabled, false);
  assert.equal(ready.showPublicSignup, false);
  assert.equal(ready.showFacebookLogin, false);
  assert.equal(ready.showSignOutAction, false);
  assert.match(ready.buttonLabel, /เข้าสู่ระบบสำหรับครู/);
  assert.equal(ready.alert, null);

  const submitting = getLoginViewState(SIGNED_OUT, { configured: true, submitting: true, submitError: null });
  assert.equal(submitting.buttonDisabled, true);
  assert.match(submitting.buttonLabel, /กำลัง/);
});

test('getLoginViewState disables login with Thai guidance when the build is transport-only', () => {
  const state = getLoginViewState(SIGNED_OUT, { configured: false, submitting: false, submitError: null });
  assert.equal(state.buttonDisabled, true);
  assert.equal(state.alert?.tone, 'warning');
  assert.match(state.alert?.title || '', /ยังไม่เปิดให้ครูเข้าสู่ระบบ/);
  assert.match(state.alert?.detail || '', /SETUP_GUIDE/);
  assert.doesNotMatch(JSON.stringify(state), /Firebase|\.env/);
});

test('getLoginViewState shows Thai password errors and never echoes raw error text', () => {
  const credState = getLoginViewState(SIGNED_OUT, {
    configured: true,
    submitting: false,
    submitError: { code: 'INVALID_CREDENTIALS' },
  });
  assert.equal(credState.buttonDisabled, false);
  assert.equal(credState.alert?.tone, 'error');
  assert.equal(credState.alert?.title, 'รหัสผ่านไม่ถูกต้อง');
  assert.match(credState.alert?.detail || '', /รหัสผ่าน/);

  const cooldown = getLoginViewState(SIGNED_OUT, {
    configured: true,
    submitting: false,
    submitError: { code: 'COOLDOWN' },
  });
  assert.equal(cooldown.alert?.tone, 'error');
  assert.match(cooldown.alert?.detail || '', /พักการเข้าสู่ระบบ/);

  const rawError = new Error('raw internal secret token=xyz987 at login.js:42');
  const safeState = getLoginViewState(SIGNED_OUT, { configured: true, submitting: false, submitError: rawError });
  assert.doesNotMatch(JSON.stringify(safeState.alert), /xyz987|login\.js|raw internal/);
});

test('getLoginViewState explains an expired session without signing anything else out', () => {
  const expired = getLoginViewState(
    { ...SIGNED_OUT, reason: 'session_expired' },
    { configured: true, submitting: false, submitError: null }
  );
  assert.equal(expired.alert?.tone, 'warning');
  assert.match(expired.alert?.title || '', /เซสชัน/);
  assert.equal(expired.buttonDisabled, false);
});

test('password input is required, length-limited, and the error table has no e-mail wording', () => {
  assert.equal(validateTeacherLoginInput({ password: '' }).valid, false);
  assert.equal(validateTeacherLoginInput({ password: 'x'.repeat(129) }).valid, false);
  assert.deepEqual(validateTeacherLoginInput({ password: 'synthetic-pass' }).value, { password: 'synthetic-pass' });
  for (const code of ['INVALID_CREDENTIALS', 'COOLDOWN', 'TRANSPORT_ONLY', 'unknown']) {
    assert.doesNotMatch(JSON.stringify(mapAuthError({ code })), /อีเมล|email/i, code);
  }
});
