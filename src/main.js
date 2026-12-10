import 'bootstrap/dist/css/bootstrap.min.css';
import './theme.css';
import { button, categoryLabels, element, errorText, form, input, panel, score, statusLabels, table } from './ui.js';

const route = document.querySelector('#route');
const status = document.querySelector('#status');
const progress = document.querySelector('#progress');
const local = import.meta.env.DEV && import.meta.env.MODE === 'local-poc';
const configured = import.meta.env.VITE_GAS_TRANSPORT_URL ?? '';
const transport = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(configured) ? configured : '';
let token;
let navigation = 0;
let busy = false;

async function api(action, payload = {}) {
  if (!local && (action !== 'app.info' || !transport)) throw new Error('TRANSPORT_ONLY');
  const result = await fetch(local ? import.meta.env.BASE_URL + 'local-api' : transport, {
    method: 'POST', credentials: 'omit', redirect: 'follow', cache: 'no-store',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify(local ? { version: 1, action, payload, token } : { version: 1, action, payload }),
  });
  if (!result.ok) throw new Error('UNAVAILABLE');
  const envelope = await result.json().catch(() => null);
  if (envelope?.version !== 1 || typeof envelope.ok !== 'boolean' ||
      (envelope.ok ? !envelope.data || typeof envelope.data !== 'object' : typeof envelope.error?.code !== 'string')) {
    throw new Error('INVALID_RESPONSE');
  }
  if (!envelope.ok) throw new Error(envelope.error.code);
  return envelope.data;
}

const message = (text, error = false) => {
  status.textContent = text;
  status.classList.toggle('error', error);
};
async function run(action) {
  if (busy) return;
  busy = true;
  route.setAttribute('aria-busy', 'true');
  progress.hidden = false;
  message('');
  try {
    await action();
  } catch (error) {
    if (error.message === 'UNAUTHORIZED') {
      token = undefined;
      await render();
    }
    message(errorText[error.message] ?? (error instanceof TypeError ? errorText.UNAVAILABLE : error.message), true);
  } finally {
    busy = false;
    progress.hidden = true;
    route.setAttribute('aria-busy', 'false');
  }
}

function studentPage() {
  const target = element('div', { class: 'output' });
  const heading = element('div', { class: 'intro' }, element('h1', {}, 'ตรวจสอบคะแนน'));
  if (!local) {
    heading.append(element('p', {}, 'ระบบตรวจคะแนนยังไม่เปิดใช้งานบนเว็บไซต์นี้'));
    if (transport) heading.append(button('ทดสอบการเชื่อมต่อ', () => run(async () => {
      const data = await api('app.info');
      message('เชื่อมต่อสำเร็จ รุ่น API ' + data.apiVersion);
    })));
  } else {
    heading.append(form([input('รหัสนักเรียน', 'studentId', { required: true, inputmode: 'numeric', pattern: '[0-9]{1,20}',
      autocomplete: 'off' })], async data => {
      target.replaceChildren();
      const current = navigation;
      const { student, course, result } = await api('student.lookup', { studentId: data.get('studentId') });
      if (current !== navigation) return;
      target.append(panel(
        element('h2', {}, course.title), course.schoolName ? element('p', {}, course.schoolName) : null,
        element('p', {}, student.classroom + ' · ภาคเรียน ' + course.term + '/' + course.academicYear),
        element('div', { class: 'stat-grid' },
          element('div', {}, 'คะแนนที่ได้', element('strong', {}, score(result.earned) + ' / ' + score(result.assessedMax))),
          element('div', {}, 'คะแนนเต็มภาคเรียน', element('strong', {}, score(course.semesterMax)))),
        table(['รายการ', 'ประเภท', 'คะแนน', 'สถานะ'], result.items.map(item =>
          [item.title, categoryLabels[item.category], score(item.rawScore) + ' / ' + score(item.rawMax), statusLabels[item.status]]),
        'รายละเอียดคะแนน')));
    }, 'ตรวจสอบคะแนน', run));
  }
  return [heading, target];
}

async function render() {
  const current = ++navigation;
  const path = location.hash.slice(1) || '/';
  const teacher = path === '/admin' || path.startsWith('/admin/');
  for (const link of document.querySelectorAll('[data-route]')) {
    if (link.dataset.route === (teacher ? '/admin' : '/')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  route.replaceChildren();
  if (!teacher) {
    route.append(...(path === '/' || path === '/student' ? studentPage() :
      [panel(element('h1', {}, 'ไม่พบหน้านี้'), element('a', { href: '#/' }, 'กลับหน้าตรวจคะแนน'))]));
    return;
  }
  if (!local) {
    route.append(panel(element('h1', {}, 'พื้นที่ครูผู้สอน'), element('p', {}, 'ยังไม่เปิดให้ลงชื่อเข้าใช้ผ่าน GitHub Pages')));
    return;
  }
  route.append(element('p', { class: 'loading' }, 'กำลังโหลดพื้นที่ครูผู้สอน'));
  const { adminPage } = await import('./admin.js');
  if (current !== navigation) return;
  if (!token) {
    route.replaceChildren(panel(element('h1', {}, 'เข้าสู่ระบบครูผู้สอน'),
      form([input('รหัสผ่านทดสอบ', 'password', { required: true, type: 'password', maxlength: '128',
        autocomplete: 'current-password' })], async (data, node) => {
        node.reset();
        const session = await api('admin.login', { password: data.get('password') });
        token = session.token;
        await render();
      }, 'เข้าสู่ระบบ', run)));
    return;
  }
  const target = await adminPage(path, { api, run, message, render, logout: async () => {
    await api('admin.logout');
    token = undefined;
    await render();
  } });
  if (current === navigation) route.replaceChildren(target);
}
const theme = document.querySelector('#theme');
function setTheme(dark) {
  document.documentElement.dataset.bsTheme = dark ? 'dark' : 'light';
  theme.textContent = dark ? 'โหมดกลางวัน' : 'โหมดกลางคืน';
  theme.setAttribute('aria-pressed', String(dark));
}
setTheme(localStorage.getItem('academic-theme') === 'dark');
theme.addEventListener('click', () => {
  const dark = document.documentElement.dataset.bsTheme !== 'dark';
  setTheme(dark);
  localStorage.setItem('academic-theme', dark ? 'dark' : 'light');
});
function navigate() {
  message('');
  void render().catch(error => {
    if (error.message === 'UNAUTHORIZED') {
      token = undefined;
      void render();
    }
    message(errorText[error.message] ?? errorText.UNAVAILABLE, true);
  });
}
document.querySelector('.visually-hidden-focusable').addEventListener('click', event => {
  event.preventDefault();
  document.querySelector('#content').focus();
});
window.addEventListener('hashchange', navigate);
navigate();
