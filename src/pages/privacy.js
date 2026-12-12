import { getHomeRouteForAuthState } from '../auth/auth-guard.js';
import { createPublicIcon } from '../components/public-icons.js';

function createEl(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.className) el.className = options.className;
  if (options.text !== undefined) el.textContent = options.text;
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value !== null && value !== undefined) el.setAttribute(key, String(value));
    }
  }
  return el;
}

const PRIVACY_POINTS = [
  'ระบบจัดเก็บเฉพาะข้อมูลที่จำเป็นสำหรับการบันทึกและแสดงผลคะแนนรายวิชา ข้อมูลทั้งหมดอยู่ใน Google Sheet ส่วนตัวของครูผู้สอน ซึ่งเข้าถึงได้ผ่าน Google Apps Script ของระบบเท่านั้น',
  'นักเรียนตรวจสอบคะแนนได้ด้วยเลขประจำตัวนักเรียนเพียงอย่างเดียวโดยไม่ต้องสมัครสมาชิกหรือเข้าสู่ระบบ และเฉพาะช่วงที่ครูเปิดระบบตรวจคะแนนเท่านั้น หน้าตรวจสอบคะแนนแสดงเลขประจำตัว ห้องเรียน เลขที่ และคะแนนของทุกรายวิชาที่ลงทะเบียน โดยไม่แสดงชื่อ-นามสกุล หมายเหตุของครู หรือเกรด',
  'ข้อจำกัดด้านความเป็นส่วนตัว (Decision D021): การค้นหาด้วยเลขประจำตัวนักเรียนเพียงอย่างเดียวไม่สามารถยืนยันความเป็นเจ้าของรหัสได้ ผู้ที่ทราบเลขประจำตัวนักเรียนของผู้อื่นอาจดูคะแนนของรหัสนั้นได้ทีละรายการ ระบบไม่เปิดให้ดึงรายชื่อหรือค้นหาแบบรวมทั้งห้องจากหน้าสาธารณะ และครูปิดระบบตรวจคะแนนได้ทุกเมื่อ',
  'ครูเข้าสู่ระบบด้วยรหัสผ่านที่ตั้งไว้ในระบบหลังบ้าน ระบบไม่เก็บรหัสผ่านหรือโทเค็นการเข้าสู่ระบบไว้ในเบราว์เซอร์ (รีโหลดหน้าแล้วต้องเข้าสู่ระบบใหม่) และไม่ส่งข้อมูลนักเรียนไปยังบริการภายนอกโดยอัตโนมัติ ไฟล์ส่งออกและไฟล์สำรองข้อมูลสร้างในเครื่องของครูเท่านั้น',
  'ก่อนใช้ข้อมูลนักเรียนจริงต้องผ่านการตรวจสอบและอนุมัติจากโรงเรียนตามความเหมาะสม หากต้องการแก้ไขข้อมูลหรือระงับการแสดงผลคะแนน กรุณาติดต่อครูประจำวิชาโดยตรง',
];

export function buildPrivacyView(authState, { appTitle, schoolName }) {
  const article = createEl('article', {
    className: 'app-card app-card--reading privacy-card',
    attrs: { 'aria-labelledby': 'page-heading' },
  });

  const eyebrow = createEl('span', { className: 'kt-eyebrow privacy-eyebrow' });
  eyebrow.append(
    createPublicIcon('circle-info', { className: 'privacy-eyebrow-icon' }),
    document.createTextNode('Privacy Policy')
  );

  const badge = createEl('span', { className: 'status-badge status-badge--info' });
  badge.append(
    createPublicIcon('circle-info'),
    document.createTextNode('เอกสารเบื้องต้น · รอยืนยันรายละเอียดและระยะเวลาเก็บรักษาจากโรงเรียน (D009)')
  );

  const kicker = createEl('div', { className: 'privacy-kicker mb-2' });
  kicker.append(eyebrow, badge);

  const subtitle = createEl('p', { className: 'app-muted privacy-subtitle mb-3' });
  subtitle.append(
    createEl('span', { className: 'kt-nowrap', text: appTitle }),
    document.createTextNode(' · '),
    createEl('span', { className: 'kt-nowrap', text: schoolName })
  );

  article.append(
    kicker,
    createEl('h1', {
      className: 'app-page-title privacy-title',
      text: 'นโยบายความเป็นส่วนตัวและการคุ้มครองข้อมูล',
      attrs: { id: 'page-heading' },
    }),
    subtitle
  );

  const list = createEl('ul', { className: 'privacy-list mb-0' });
  for (const point of PRIVACY_POINTS) {
    const isD021Highlight = point.includes('Decision D021');
    list.append(
      createEl('li', {
        className: isD021Highlight
          ? 'privacy-list-item privacy-list-item--highlight'
          : 'privacy-list-item',
        text: point,
        attrs: isD021Highlight ? { 'data-role': 'privacy-d021-notice' } : undefined,
      })
    );
  }
  article.append(list);

  const homePath = getHomeRouteForAuthState(authState);
  const backLabel = homePath === '/teacher' ? 'กลับแดชบอร์ดครู' : 'กลับหน้าตรวจสอบคะแนน';
  const actions = createEl('div', { className: 'app-actions' });
  actions.append(
    createEl('a', {
      className: 'app-btn app-btn--primary',
      text: backLabel,
      attrs: { href: `#${homePath}` },
    })
  );
  article.append(actions);

  return article;
}
