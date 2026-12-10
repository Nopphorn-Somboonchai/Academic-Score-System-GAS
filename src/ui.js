export function element(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (name.startsWith('on')) node.addEventListener(name.slice(2), value);
    else if (typeof value === 'boolean') node.toggleAttribute(name, value);
    else if (value !== undefined) node.setAttribute(name, value);
  }
  node.append(...children.flat().filter(child => child !== null && child !== undefined));
  return node;
}
export const button = (name, onclick, variant = 'quiet') => element('button', { type: 'button', class: variant, onclick }, name);
export const panel = (...children) => element('section', { class: 'panel' }, ...children);
export const input = (label, name, options = {}) => element('label', { class: 'field' }, label,
  element('input', { name, type: 'text', ...options }));
export const select = (label, name, options, selected, attributes = {}) => element('label', { class: 'field' }, label,
  element('select', { name, ...attributes }, options.map(([value, text]) =>
    element('option', { value, selected: value === selected }, text))));
export const checkbox = (label, name, checked = false) => element('label', { class: 'check' },
  element('input', { type: 'checkbox', name, checked }), label);
export const textbox = (label, name, value = '', attributes = {}) => element('label', { class: 'field' }, label,
  element('textarea', { name, rows: 4, ...attributes }, value));

export function form(fields, action, label, run) {
  return element('form', { class: 'field-grid', onsubmit: event => {
    event.preventDefault();
    const node = event.currentTarget;
    const values = new FormData(node);
    run(() => action(values, node));
  } }, ...fields, element('div', {}, element('button', { class: 'primary' }, label)));
}

export function table(columns, rows, caption) {
  return element('div', { class: 'table-frame', tabindex: '0', role: 'region', 'aria-label': caption },
    element('table', {}, element('caption', { class: 'visually-hidden' }, caption),
      element('thead', {}, element('tr', {}, columns.map(label => element('th', { scope: 'col' }, label)))),
      element('tbody', {}, rows.length ?
        rows.map(row => element('tr', {}, row.map(cell => element('td', {}, cell ?? '—')))) :
        element('tr', {}, element('td', { colspan: columns.length }, 'ยังไม่มีข้อมูล')))));
}

export const score = value => value === null || value === undefined ? '—' :
  new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 }).format(value);
export const statusLabels = { pending: 'รอตรวจ', graded: 'ให้คะแนนแล้ว', missing: 'งานค้าง',
  absent: 'ขาดสอบ', exempt: 'ยกเว้น', resubmitted: 'ส่งใหม่' };
export const categoryLabels = { work: 'งาน', quiz: 'แบบทดสอบ', midterm: 'กลางภาค', final: 'ปลายภาค' };
export const errorText = {
  PORTAL_CLOSED: 'ระบบตรวจคะแนนยังปิดอยู่', NOT_FOUND: 'ไม่พบคะแนนสำหรับรหัสนี้',
  UNAUTHORIZED: 'เซสชันหมดอายุ กรุณาเข้าสู่ระบบอีกครั้ง', INVALID_CREDENTIALS: 'รหัสผ่านไม่ถูกต้อง',
  INVALID_PAYLOAD: 'ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบค่าที่กรอก', COOLDOWN: 'ลองหลายครั้งเกินไป กรุณารอ 30 วินาที',
  VERSION_CONFLICT: 'ข้อมูลเปลี่ยนแล้ว กรุณาโหลดข้อมูลล่าสุดและตรวจรายการก่อนบันทึก',
  PORTAL_MUST_BE_OFF: 'ปิดระบบตรวจคะแนนก่อนเปิดใช้งานนักเรียนอีกครั้ง',
  INCOMPATIBLE_SCALE: 'คะแนนดิบเต็มใหม่ต่ำกว่าคะแนนที่มีอยู่',
  CONFIRMATION_REQUIRED: 'กรุณายืนยันรายการก่อนบันทึก', INVALID_BACKUP: 'ไฟล์สำรองไม่ผ่านการตรวจสอบ',
  GRADE_NOT_READY: 'ยังยืนยันเกรดไม่ได้ กรุณาตรวจเกณฑ์และคะแนนของนักเรียน',
  SCOPE_CONFLICT: 'รายการมีคะแนนหรือข้อมูลที่อ้างอิงอยู่ จึงเปลี่ยนขอบเขตหรือคะแนนเต็มไม่ได้',
  TRANSPORT_ONLY: 'ปลายทางนี้เปิดสำหรับทดสอบการเชื่อมต่อเท่านั้น',
  INVALID_RESPONSE: 'ปลายทางส่งคำตอบในรูปแบบที่ระบบอ่านไม่ได้',
  UNAVAILABLE: 'ยังยืนยันผลไม่ได้ กรุณาลองซ้ำด้วยรายการเดิม',
};
