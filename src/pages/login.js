import { AUTH_STATUS } from '../auth/auth-guard.js';
import { mapAuthError, validateTeacherLoginInput } from '../auth/auth-service.js';
import { createIcon } from '../components/icons.js';

const TONE_ICON = Object.freeze({
  info: 'circle-info',
  success: 'circle-check',
  warning: 'triangle-exclamation',
  error: 'circle-xmark',
});

const HELPER_NOTICE =
  'สำหรับครูผู้สอนเท่านั้น ใช้รหัสผ่านที่ตั้งไว้ในระบบหลังบ้าน (ไม่มีการสมัครบัญชี) เมื่อรีโหลดหน้าเว็บ ระบบจะขอรหัสผ่านอีกครั้ง นักเรียนตรวจสอบคะแนนได้ที่หน้าหลักโดยไม่ต้องเข้าสู่ระบบ';

function createEl(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.className) {
    el.className = options.className;
  }
  if (options.text !== undefined) {
    el.textContent = options.text;
  }
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value !== null && value !== undefined) {
        el.setAttribute(key, String(value));
      }
    }
  }
  return el;
}

export function getLoginViewState(authState = null, uiState = {}) {
  const configured = uiState.configured !== false;
  const hasSignedInUid = typeof authState?.uid === 'string' && authState.uid.trim() !== '';

  const baseFlags = {
    showPublicSignup: false,
    showFacebookLogin: false,
    showGoogleFallback: false,
  };

  if (!configured) {
    return {
      ...baseFlags,
      badgeText: 'ยังไม่เปิดให้เข้าสู่ระบบบนเว็บไซต์นี้',
      badgeTone: 'warning',
      buttonLabel: 'เข้าสู่ระบบสำหรับครู (ยังไม่เปิดใช้งาน)',
      buttonDisabled: true,
      showSignOutAction: false,
      alert: {
        tone: 'warning',
        title: 'ระบบหลังบ้านยังไม่เปิดให้ครูเข้าสู่ระบบจากเว็บไซต์นี้',
        detail:
          'ระหว่างทดสอบ ให้รันระบบทดลองบนเครื่อง (npm run dev) ตามคู่มือการตั้งค่า SETUP_GUIDE.md',
      },
      helperNotice: HELPER_NOTICE,
    };
  }

  if (uiState.submitting === true) {
    return {
      ...baseFlags,
      badgeText: 'กำลังตรวจสอบข้อมูลเข้าสู่ระบบ',
      badgeTone: 'info',
      buttonLabel: 'กำลังเข้าสู่ระบบ...',
      buttonDisabled: true,
      showSignOutAction: false,
      alert: null,
      helperNotice: HELPER_NOTICE,
    };
  }

  if (uiState.submitError) {
    const mapped = uiState.submitError?.isAuthError
      ? uiState.submitError
      : mapAuthError(uiState.submitError);
    return {
      ...baseFlags,
      badgeText: 'ไม่สามารถเข้าสู่ระบบได้',
      badgeTone: 'error',
      buttonLabel: 'เข้าสู่ระบบสำหรับครู',
      buttonDisabled: false,
      showSignOutAction: hasSignedInUid,
      alert: {
        tone: 'error',
        title: mapped.message,
        detail: mapped.guidance || null,
      },
      helperNotice: HELPER_NOTICE,
    };
  }

  if (authState?.reason === 'session_expired') {
    return {
      ...baseFlags,
      badgeText: 'เซสชันสิ้นสุดแล้ว',
      badgeTone: 'warning',
      buttonLabel: 'เข้าสู่ระบบสำหรับครู',
      buttonDisabled: false,
      showSignOutAction: false,
      alert: {
        tone: 'warning',
        title: 'เซสชันหมดอายุหรือถูกออกจากระบบ',
        detail: 'กรุณากรอกรหัสผ่านอีกครั้ง ข้อมูลที่บันทึกสำเร็จแล้วยังอยู่ครบ',
      },
      helperNotice: HELPER_NOTICE,
    };
  }

  if (authState?.status === AUTH_STATUS.ERROR) {
    const mapped = authState.error?.message
      ? authState.error
      : mapAuthError({ code: 'auth/unknown' });
    return {
      ...baseFlags,
      badgeText: 'ไม่สามารถตรวจสอบสิทธิ์ได้',
      badgeTone: 'error',
      buttonLabel: 'เข้าสู่ระบบสำหรับครู',
      buttonDisabled: false,
      showSignOutAction: hasSignedInUid,
      alert: {
        tone: 'error',
        title: mapped.message,
        detail: mapped.guidance || null,
      },
      helperNotice: HELPER_NOTICE,
    };
  }

  return {
    ...baseFlags,
    badgeText: 'พื้นที่สำหรับครูประจำวิชา',
    badgeTone: 'info',
    buttonLabel: 'เข้าสู่ระบบสำหรับครู',
    buttonDisabled: false,
    showSignOutAction: false,
    alert: null,
    helperNotice: HELPER_NOTICE,
  };
}

export function buildLoginView({
  authState,
  uiState = {},
  appTitle,
  schoolName,
  onPasswordSignIn,
  onSignOut,
}) {
  const viewState = getLoginViewState(authState, uiState);

  const section = createEl('section', {
    className: 'app-card app-card--narrow login-card',
    attrs: { 'aria-labelledby': 'page-heading' },
  });

  const eyebrow = createEl('span', { className: 'kt-eyebrow login-eyebrow' });
  eyebrow.append(
    createIcon('lock', { className: 'login-eyebrow-icon' }),
    document.createTextNode('Teacher Access')
  );

  const badge = createEl('span', {
    className: `status-badge status-badge--${viewState.badgeTone}`,
  });
  badge.append(
    createIcon(TONE_ICON[viewState.badgeTone] || 'circle-info'),
    document.createTextNode(viewState.badgeText)
  );

  const kicker = createEl('div', { className: 'login-kicker mb-2' });
  kicker.append(eyebrow, badge);

  const subtitle = createEl('p', { className: 'app-muted login-subtitle mb-0' });
  subtitle.append(
    createEl('span', { className: 'kt-nowrap', text: appTitle }),
    document.createTextNode(' · '),
    createEl('span', { className: 'kt-nowrap', text: schoolName })
  );

  section.append(
    kicker,
    createEl('h1', {
      className: 'app-page-title',
      text: 'เข้าสู่ระบบสำหรับครู',
      attrs: { id: 'page-heading' },
    }),
    subtitle
  );

  if (viewState.alert) {
    const alertBox = createEl('div', {
      className: `app-alert app-alert--${viewState.alert.tone} login-alert`,
      attrs: { role: viewState.alert.tone === 'error' ? 'alert' : 'status', 'data-login-alert': viewState.alert.tone },
    });
    const alertBody = createEl('div', { className: 'login-alert-body' });
    alertBody.append(
      createEl('p', {
        className: viewState.alert.detail ? 'app-alert-title mb-1' : 'app-alert-title mb-0',
        text: viewState.alert.title,
      })
    );
    if (viewState.alert.detail) {
      alertBody.append(
        createEl('p', {
          className: 'login-alert-detail mb-0',
          text: viewState.alert.detail,
        })
      );
    }
    alertBox.append(
      createIcon(TONE_ICON[viewState.alert.tone] || 'circle-info', { className: 'login-alert-icon' }),
      alertBody
    );
    section.append(alertBox);
  }

  const form = createEl('form', {
    className: 'mt-4 d-flex flex-column gap-3',
    attrs: { novalidate: 'novalidate', 'data-form': 'teacher-login' },
  });

  // Password field with Show/Hide toggle (never persisted in state or storage)
  const passwordGroup = createEl('div', { className: 'app-field' });
  passwordGroup.append(
    createEl('label', {
      className: 'app-label',
      text: 'รหัสผ่าน',
      attrs: { for: 'teacher-password' },
    })
  );
  const passwordRow = createEl('div', { className: 'login-password-row' });
  const passwordInput = createEl('input', {
    className: 'form-control app-input',
    attrs: {
      id: 'teacher-password',
      name: 'password',
      type: 'password',
      autocomplete: 'current-password',
      placeholder: 'กรอกรหัสผ่าน',
      'aria-describedby': 'teacher-password-error',
      required: 'required',
      ...(viewState.buttonDisabled ? { disabled: 'disabled' } : {}),
    },
  });
  const toggleBtn = createEl('button', {
    className: 'app-btn app-btn--secondary login-password-toggle',
    attrs: {
      type: 'button',
      'data-action': 'toggle-password',
      'aria-pressed': 'false',
      'aria-controls': 'teacher-password',
      'aria-label': 'แสดงรหัสผ่าน',
      ...(viewState.buttonDisabled ? { disabled: 'disabled' } : {}),
    },
  });
  const syncPasswordToggle = (revealed) => {
    toggleBtn.replaceChildren(
      createIcon(revealed ? 'eye-slash' : 'eye'),
      document.createTextNode(revealed ? 'ซ่อน' : 'แสดง')
    );
    toggleBtn.setAttribute('aria-pressed', String(revealed));
    toggleBtn.setAttribute('aria-label', revealed ? 'ซ่อนรหัสผ่าน' : 'แสดงรหัสผ่าน');
  };
  syncPasswordToggle(false);
  toggleBtn.addEventListener('click', () => {
    const reveal = passwordInput.type === 'password';
    passwordInput.type = reveal ? 'text' : 'password';
    syncPasswordToggle(reveal);
  });
  passwordRow.append(passwordInput, toggleBtn);
  const passwordErrorEl = createEl('p', {
    className: 'app-field-error d-none',
    attrs: { id: 'teacher-password-error', role: 'alert' },
  });
  passwordInput.addEventListener('input', () => {
    if (passwordInput.getAttribute('aria-invalid') === 'true') {
      passwordInput.removeAttribute('aria-invalid');
      passwordErrorEl.textContent = '';
      passwordErrorEl.classList.add('d-none');
    }
  });
  passwordGroup.append(passwordRow, passwordErrorEl);

  const submitAttrs = {
    type: 'submit',
    'data-action': 'password-login',
  };
  if (viewState.buttonDisabled) {
    submitAttrs.disabled = 'disabled';
    submitAttrs['aria-disabled'] = 'true';
  }
  const submitBtn = createEl('button', {
    className: 'app-btn app-btn--luxury w-100 login-submit-btn',
    attrs: submitAttrs,
  });
  if (uiState.submitting === true) {
    submitBtn.append(
      createEl('span', { className: 'kt-btn-spinner', attrs: { 'aria-hidden': 'true' } }),
      document.createTextNode(viewState.buttonLabel)
    );
  } else {
    submitBtn.append(createIcon('lock'), document.createTextNode(viewState.buttonLabel));
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (viewState.buttonDisabled || typeof onPasswordSignIn !== 'function') {
      return;
    }

    const check = validateTeacherLoginInput({ password: passwordInput.value });
    if (!check.valid) {
      passwordInput.setAttribute('aria-invalid', 'true');
      passwordErrorEl.textContent = check.errors.password;
      passwordErrorEl.classList.remove('d-none');
      return;
    }

    passwordInput.removeAttribute('aria-invalid');
    passwordErrorEl.textContent = '';
    passwordErrorEl.classList.add('d-none');
    const password = check.value.password;
    passwordInput.value = '';
    onPasswordSignIn({ password });
  });

  form.append(passwordGroup, submitBtn);
  section.append(form);

  const notice = createEl('div', { className: 'app-notice login-notice' });
  notice.append(
    createIcon('shield-halved', { className: 'login-notice-icon' }),
    createEl('p', {
      className: 'mb-0',
      text: viewState.helperNotice,
    })
  );
  section.append(notice);

  const actions = createEl('div', { className: 'app-actions login-actions' });

  if (viewState.showSignOutAction && typeof onSignOut === 'function') {
    const signOutBtn = createEl('button', {
      className: 'app-btn app-btn--danger',
      attrs: {
        type: 'button',
        'data-action': 'sign-out',
      },
    });
    signOutBtn.append(
      createIcon('right-from-bracket'),
      document.createTextNode('ออกจากระบบ')
    );
    signOutBtn.addEventListener('click', () => {
      onSignOut();
    });
    actions.append(signOutBtn);
  }

  actions.append(
    createEl('a', {
      className: 'app-btn app-btn--secondary',
      text: 'กลับหน้าตรวจสอบคะแนนนักเรียน',
      attrs: { href: '#/' },
    }),
    createEl('a', {
      className: 'app-btn app-btn--secondary',
      text: 'อ่านนโยบายความเป็นส่วนตัว',
      attrs: { href: '#/privacy' },
    })
  );

  section.append(actions);
  return section;
}
