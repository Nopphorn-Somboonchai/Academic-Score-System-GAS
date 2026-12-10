import { button, categoryLabels, checkbox, element, form, input, panel, score, select, statusLabels, table, textbox } from './ui.js';
import { scorePage } from './workbench.js';
import { download, exportFile, parseRoster } from './files.js';

const pages = [
  ['', 'ภาพรวม'], ['/courses', 'รายวิชา'], ['/students', 'ห้องเรียนและนักเรียน'],
  ['/assessments', 'รายการประเมิน'], ['/scores', 'กรอกคะแนน'],
  ['/reports', 'รายงาน'], ['/exports', 'ส่งออก'], ['/settings', 'ตั้งค่า'],
];
const text = (value, max = 120) => ({ value, maxlength: max, required: true });
const numeric = (value, min = '0', step = 'any') => ({ value, type: 'number', min, step, required: true });
const json = (raw, type) => {
  try { return JSON.parse(raw); } catch { throw new Error('รูปแบบ' + type + 'ไม่ถูกต้อง'); }
};
const recordOptions = (rows, label = 'title') => rows.map(row => [row.id, row[label]]);
const typeLabels = { Courses: 'รายวิชา', Classrooms: 'ห้องเรียน', Students: 'นักเรียน', Chapters: 'บทเรียน',
  Assessments: 'รายการประเมิน', GradingPolicy: 'เกณฑ์การให้เกรด', ExportPresets: 'รูปแบบส่งออก' };
const exportLabels = { id: 'รหัสนักเรียน', number: 'เลขที่', fullName: 'ชื่อและนามสกุล', classroom: 'ห้องเรียน',
  earned: 'คะแนนที่ได้', assessedMax: 'คะแนนเต็มที่ประเมิน', grade: 'เกรดที่ยืนยัน' };
let pending;

function entityEditor(tab, ctx, renderFields) {
  const db = ctx.db;
  const editor = element('div', { class: 'editor' });
  const show = prior => {
    const unit = renderFields(prior ?? {});
    const preview = element('div');
    editor.replaceChildren(form([
      ...(tab === 'GradingPolicy' ? [] : [input('รหัส', 'id', { ...text(prior?.id, 40), readonly: Boolean(prior),
        pattern: tab === 'Students' ? '[0-9]{1,20}' : '[A-Za-z0-9_-]{1,40}' })]),
      ...unit.fields,
      ...(unit.active ? [checkbox('เปิดใช้งาน', 'active', prior?.active ?? true)] : []),
    ], async data => {
      preview.replaceChildren();
      const id = prior?.id ?? data.get('id');
      const fields = { ...unit.values(data), ...(unit.active ? { active: data.has('active') } : {}) };
      const expectedVersion = prior?.version ?? 0;
      if (tab === 'Assessments' && prior && (fields.rawMax !== prior.rawMax || fields.weightedMax !== prior.weightedMax)) {
        const existing = db.Scores.filter(row => row.assessmentId === id);
        if (existing.length) {
          const graded = existing.filter(row => row.status === 'graded');
          const max = graded.length ? Math.max(...graded.map(row => row.rawScore)) : null;
          if (max !== null && max > fields.rawMax) throw new Error('คะแนนดิบเต็มใหม่ต่ำกว่าคะแนนสูงสุดที่บันทึกไว้ ' + max);
          preview.append(element('p', {}, 'เปลี่ยนคะแนนเต็ม ' + prior.title + ' กระทบคะแนน ' + existing.length +
            ' รายการ คะแนนดิบที่บันทึกจะคงเดิม และระบบจะคำนวณคะแนนถ่วงน้ำหนักใหม่'),
          button('ยืนยันเปลี่ยนคะแนนเต็ม', () => ctx.run(() => ctx.mutate('assessments.scale',
            { id, fields, expectedVersion, confirmed: true })), 'primary'));
          return;
        }
      }
      await ctx.mutate('records.save', { tab, id, fields, expectedVersion });
    }, prior ? 'บันทึก' : 'เพิ่มรายการ', ctx.run), preview);
  };
  const entries = db[tab].map(row => [row.id, row.title ?? row.name ?? row.fullName ?? row.id,
    row.active === false ? 'เก็บประวัติ' : row.active === true ? 'ใช้งาน' : '—',
    button('แก้ไข ' + row.id, () => show(row))]);
  show(null);
  return panel(element('h2', {}, typeLabels[tab]), table(['รหัส', 'ชื่อ', 'สถานะ', 'จัดการ'], entries, typeLabels[tab]),
    button('เพิ่ม' + typeLabels[tab], () => show(null)), editor);
}

function courses(ctx) {
  return entityEditor('Courses', ctx, row => ({
    active: true,
    fields: [input('ชื่อวิชา', 'title', text(row.title)), input('ภาคเรียน', 'term', text(row.term, 20)),
      input('ปีการศึกษา', 'academicYear', text(row.academicYear, 10)),
      input('คะแนนเต็มภาคเรียน', 'semesterMax', numeric(row.semesterMax, '0.01'))],
    values: data => ({ title: data.get('title'), term: data.get('term'), academicYear: data.get('academicYear'),
      semesterMax: Number(data.get('semesterMax')) }),
  }));
}

function roster(ctx) {
  const { db, run, mutate } = ctx;
  const classmates = recordOptions(db.Classrooms, 'name');
  const preview = element('div');
  return element('div', { class: 'stack' },
    entityEditor('Classrooms', ctx, row => ({
      active: true,
      fields: [select('รายวิชา', 'courseId', recordOptions(db.Courses), row.courseId, { required: true }),
        input('ชื่อห้องเรียน', 'name', text(row.name))],
      values: data => ({ courseId: data.get('courseId'), name: data.get('name') }),
    })),
    entityEditor('Students', ctx, row => ({
      active: true,
      fields: [select('ห้องเรียน', 'classroomId', classmates, row.classroomId, { required: true }),
        input('เลขที่', 'number', numeric(row.number, '1', '1')), input('ชื่อและนามสกุล', 'fullName', text(row.fullName))],
      values: data => ({ classroomId: data.get('classroomId'), number: Number(data.get('number')), fullName: data.get('fullName') }),
    })),
    panel(element('h2', {}, 'นำเข้ารายชื่อนักเรียน'),
      element('p', {}, 'วางข้อมูลหรือเลือกไฟล์ CSV โดยเรียงคอลัมน์เป็นรหัสนักเรียน เลขที่ และชื่อพร้อมนามสกุล'),
      form([select('ห้องเรียนปลายทาง', 'classroomId', classmates, undefined, { required: true }),
        input('ไฟล์ CSV', 'file', { type: 'file', accept: '.csv,text/csv' }),
        textbox('ข้อมูลรายชื่อ', 'roster')], async data => {
        preview.replaceChildren();
        const file = data.get('file');
        if (file?.size > 250_000) throw new Error('ไฟล์รายชื่อมีขนาดเกิน 250 กิโลไบต์');
        const rows = parseRoster(file?.size ? await file.text() : data.get('roster'), data.get('classroomId'));
        preview.append(table(['รหัส', 'เลขที่', 'ชื่อ'], rows.map(row => [row.id, row.fields.number, row.fields.fullName]), 'ตรวจรายชื่อ'),
          button('ยืนยันนำเข้ารายชื่อ', () => run(() => mutate('roster.import', { rows })), 'primary'));
      }, 'ตรวจรายชื่อก่อนนำเข้า', run), preview));
}

function assessments(ctx) {
  const { db, run, mutate } = ctx;
  const policyOutput = element('div');
  const draw = id => {
    const prior = db.GradingPolicy.find(row => row.id === id);
    if (!id) { policyOutput.replaceChildren(); return; }
    policyOutput.replaceChildren(form([
      select('การปัดเศษ', 'rounding', [['none', 'ใช้ค่าจริง'], ['display_2dp', 'แสดงสองตำแหน่ง'],
        ['round_half_up_2dp', 'ปัดสองตำแหน่ง'], ['round_half_up_int', 'ปัดเป็นจำนวนเต็ม']], prior?.rounding),
      select('งานค้างและขาดสอบ', 'missingPolicy', [['block_final_grade', 'ระงับการยืนยันเกรด'],
        ['pending_review', 'รอการตรวจสอบ'], ['zero_at_final', 'คิดเป็นศูนย์เมื่อยืนยันเกรด']], prior?.missingPolicy),
      select('รายการยกเว้น', 'exemptPolicy', [['exclude_max', 'ตัดคะแนนเต็มรายการยกเว้น'],
        ['scale_to_semester_max', 'เทียบสัดส่วนกลับเป็นคะแนนเต็มภาคเรียน']], prior?.exemptPolicy),
      textbox('เกณฑ์เกรด บรรทัดละ เกรด,คะแนนขั้นต่ำ', 'bands',
        (prior?.bands ?? []).map(band => band.grade + ',' + band.minScore).join('\n')),
      checkbox('ยืนยันเกณฑ์ที่ตรวจแล้ว', 'confirmed', prior?.confirmed),
    ], data => mutate('records.save', { tab: 'GradingPolicy', id, expectedVersion: prior?.version ?? 0,
      fields: { rounding: data.get('rounding'), missingPolicy: data.get('missingPolicy'), exemptPolicy: data.get('exemptPolicy'),
        confirmed: data.has('confirmed'), bands: data.get('bands').trim().split(/\r?\n/).filter(Boolean).map(line => {
          const [grade, minScore, extra] = line.split(',');
          if (!grade?.trim() || !minScore?.trim() || extra !== undefined) throw new Error('กรอกเกณฑ์เกรดบรรทัดละสองค่า');
          return { grade: grade.trim(), minScore: Number(minScore) };
        }) },
    }), 'บันทึกเกณฑ์', run));
  };
  const course = select('รายวิชาสำหรับเกณฑ์', 'course', recordOptions(db.Courses), db.Courses[0]?.id,
    { onchange: event => draw(event.target.value) });
  draw(db.Courses[0]?.id);
  return element('div', { class: 'stack' },
    entityEditor('Chapters', ctx, row => ({
      active: true, fields: [select('รายวิชา', 'courseId', recordOptions(db.Courses), row.courseId, { required: true }),
        input('ชื่อบท', 'title', text(row.title)), input('ลำดับ', 'sortOrder', numeric(row.sortOrder ?? 0, '0', '1'))],
      values: data => ({ courseId: data.get('courseId'), title: data.get('title'), sortOrder: Number(data.get('sortOrder')) }),
    })),
    entityEditor('Assessments', ctx, row => ({
      active: true,
      fields: [select('รายวิชา', 'courseId', recordOptions(db.Courses), row.courseId, { required: true }),
        select('บทเรียน', 'chapterId', [['', 'สอบระดับรายวิชา'], ...recordOptions(db.Chapters)], row.chapterId ?? ''),
        input('ชื่อรายการ', 'title', text(row.title)),
        select('ประเภท', 'category', Object.entries(categoryLabels), row.category),
        input('คะแนนดิบเต็ม', 'rawMax', numeric(row.rawMax, '0.01')),
        input('คะแนนถ่วงน้ำหนักเต็ม', 'weightedMax', numeric(row.weightedMax)),
        input('ลำดับ', 'sortOrder', numeric(row.sortOrder ?? 0, '0', '1'))],
      values: data => ({ courseId: data.get('courseId'), chapterId: data.get('chapterId') || null,
        title: data.get('title'), category: data.get('category'), rawMax: Number(data.get('rawMax')),
        weightedMax: Number(data.get('weightedMax')), sortOrder: Number(data.get('sortOrder')) }),
    })), panel(element('h2', {}, 'เกณฑ์การให้เกรด'), course, policyOutput));
}

function filters(db) {
  return [select('รายวิชา', 'courseId', [['', 'ทุกวิชา'], ...recordOptions(db.Courses)], ''),
    select('ห้องเรียน', 'classroomId', [['', 'ทุกห้อง'], ...recordOptions(db.Classrooms, 'name')], '')];
}
const scope = data => ({ courseId: data.get('courseId'), classroomId: data.get('classroomId') });

function reports(ctx) {
  const target = element('div', { class: 'output' });
  return panel(form(filters(ctx.db), async data => {
    const { rows } = await ctx.api('reports.get', scope(data));
    const assessed = rows.filter(row => row.earned !== null);
    const byClass = new Map();
    const byTitle = new Map();
    const byGrade = new Map();
    for (const row of rows) {
      const classroom = byClass.get(row.classroom) ?? { total: 0, scores: [] };
      classroom.total++;
      if (row.earned !== null) classroom.scores.push(row.earned);
      byClass.set(row.classroom, classroom);
      byGrade.set(row.grade ?? 'ยังไม่ยืนยัน', (byGrade.get(row.grade ?? 'ยังไม่ยืนยัน') ?? 0) + 1);
      for (const item of row.items) {
        const group = byTitle.get(item.id) ?? { title: item.title, total: 0, raw: [], weighted: [] };
        group.total++;
        if (item.rawScore !== null) {
          group.raw.push(item.rawScore);
          group.weighted.push(item.weightedScore);
        }
        byTitle.set(item.id, group);
      }
    }
    const mean = series => series.length ? series.reduce((sum, value) => sum + value, 0) / series.length : null;
    const average = assessed.length ? assessed.reduce((sum, row) => sum + row.earned, 0) / assessed.length : null;
    const counts = Object.fromEntries(Object.entries(statusLabels).map(([key]) => [key, 0]));
    for (const row of rows) for (const state of Object.values(row.statuses)) counts[state]++;
    target.replaceChildren(element('div', { class: 'stat-grid' },
      element('div', {}, 'จำนวนนักเรียน', element('strong', {}, String(rows.length))),
      element('div', {}, 'คะแนนเฉลี่ยของผู้ได้รับการประเมิน', element('strong', {}, score(average)))),
      element('h2', {}, 'สถานะของรายการประเมิน'),
      element('ul', { class: 'distribution' }, Object.entries(counts).map(([key, count]) =>
        element('li', {}, statusLabels[key], element('meter', { min: 0, max: Math.max(1, ...Object.values(counts)), value: count }),
          String(count)))),
      element('h2', {}, 'แยกตามห้องเรียน'),
      table(['ห้องเรียน', 'นักเรียน', 'ผู้ได้รับการประเมิน', 'คะแนนเฉลี่ย'],
        [...byClass].map(([name, group]) => [name, group.total, group.scores.length, score(mean(group.scores))]), 'สรุปตามห้องเรียน'),
      element('h2', {}, 'แยกตามรายการประเมิน'),
      table(['รายการ', 'ให้คะแนนแล้ว', 'ทั้งหมด', 'เฉลี่ยคะแนนดิบ', 'เฉลี่ยคะแนนถ่วงน้ำหนัก'],
        [...byTitle.values()].map(group => [group.title, group.raw.length, group.total, score(mean(group.raw)),
          score(mean(group.weighted))]), 'สรุปตามรายการประเมิน'),
      element('h2', {}, 'เกรดที่ยืนยัน'),
      table(['เกรด', 'จำนวนนักเรียน'], [...byGrade], 'สรุปเกรด'),
      table(['รหัส', 'นักเรียน', 'ห้องเรียน', 'คะแนนที่ได้', 'คะแนนเต็มที่ประเมิน', 'เกรด'],
        rows.map(row => [row.id, row.fullName, row.classroom, score(row.earned), score(row.assessedMax), row.grade]), 'รายงานคะแนน'));
  }, 'แสดงรายงาน', ctx.run), target);
}

function exportsPage(ctx) {
  const { db, run, api } = ctx;
  const catalog = {
    ...exportLabels,
    ...Object.fromEntries(db.Chapters.map(row => ['chapter:' + row.id, 'รวมบท ' + row.title])),
    ...Object.fromEntries(db.Assessments.flatMap(row => [
      ['raw:' + row.id, 'คะแนนดิบ ' + row.title],
      ['weighted:' + row.id, 'คะแนนถ่วงน้ำหนัก ' + row.title],
      ['status:' + row.id, 'สถานะ ' + row.title],
    ])),
  };
  const preset = select('รูปแบบที่บันทึก', 'preset', [['', 'กำหนดเอง'], ...recordOptions(db.ExportPresets, 'name')], '',
    { onchange: event => {
      const fields = db.ExportPresets.find(row => row.id === event.target.value)?.fields;
      if (fields) for (const input of event.target.form.querySelectorAll('[name="fields"]')) input.checked = fields.includes(input.value);
    } });
  const fieldControls = Object.entries(catalog).map(([key, label]) => element('label', { class: 'check' },
    element('input', { type: 'checkbox', name: 'fields', value: key, checked: Object.hasOwn(exportLabels, key) }), label));
  return element('div', { class: 'stack' },
    panel(form([...filters(db), preset, element('fieldset', {}, element('legend', {}, 'คอลัมน์ส่งออก'), fieldControls),
      select('ประเภทไฟล์', 'format', [['csv', 'CSV'], ['xlsx', 'Excel']], 'csv')], async data => {
      const result = await api('exports.data', { ...scope(data), fields: data.getAll('fields') });
      exportFile(data.get('format'), result.fields.map(key => catalog[key]), result.rows.map(row =>
        row.map((cell, index) => result.fields[index].startsWith('status:') ? statusLabels[cell] ?? cell : cell)));
    }, 'ดาวน์โหลดรายงาน', run)),
    entityEditor('ExportPresets', ctx, row => ({
      fields: [input('ชื่อรูปแบบ', 'name', text(row.name)),
        ...Object.entries(catalog).map(([key, label]) => checkbox(label, key, row.fields?.includes(key) ?? Object.hasOwn(exportLabels, key)))],
      values: data => ({ name: data.get('name'), fields: Object.keys(catalog).filter(key => data.has(key)) }),
    })));
}

function settings(ctx) {
  const { db, api, run, mutate } = ctx;
  const gate = db.Settings[0];
  const audit = element('div');
  const target = element('div');
  return element('div', { class: 'stack' },
    panel(element('h2', {}, 'ข้อมูลโรงเรียน'),
      form([input('ชื่อโรงเรียน', 'schoolName', { value: gate.schoolName, maxlength: 120 })],
        data => mutate('settings.save', { schoolName: data.get('schoolName') }), 'บันทึกชื่อโรงเรียน', run)),
    panel(element('h2', {}, 'ระบบตรวจคะแนนนักเรียน'),
      element('p', {}, gate.portalEnabled ? 'สถานะ เปิด' : 'สถานะ ปิด'),
      button(gate.portalEnabled ? 'ปิดระบบตรวจคะแนน' : 'เปิดระบบตรวจคะแนน',
        () => run(() => mutate('portal.set', { enabled: !gate.portalEnabled })), 'primary')),
    panel(element('h2', {}, 'สำรองและกู้คืนข้อมูล'),
      button('ดาวน์โหลดข้อมูลสำรอง', () => run(async () => {
        const file = await api('backup.download');
        download('academic-score-backup.json', JSON.stringify(file), 'application/json');
      })),
      form([input('ไฟล์สำรอง JSON', 'file', { type: 'file', accept: '.json,application/json', required: true })], async data => {
        target.replaceChildren();
        const upload = data.get('file');
        if (upload.size > 1_750_000) throw new Error('ไฟล์สำรองเกินขนาดที่รองรับ');
        const file = json(await upload.text(), 'ไฟล์สำรอง');
        const { counts } = await api('backup.preview', { file });
        target.append(table(['แท็บ', 'จำนวนรายการ'], Object.entries(counts), 'ผลตรวจไฟล์สำรอง'),
          form([checkbox('ยืนยันแทนที่ข้อมูล และปิดระบบตรวจคะแนน', 'confirm')],
            values => mutate('backup.restore', { file, confirmed: values.has('confirm') }), 'กู้คืนข้อมูล', run));
      }, 'ตรวจไฟล์ก่อนกู้คืน', run), target),
    panel(element('h2', {}, 'ประวัติการเปลี่ยนแปลง'),
      button('โหลดประวัติ', () => run(async () => {
        const { entries } = await api('audit.list');
        audit.replaceChildren(table(['เวลา', 'รายการ'], entries.map(row => [
          new Date(row.at).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok' }),
          auditLabels[row.action] ?? 'ปรับปรุงข้อมูล',
        ]), 'ประวัติการเปลี่ยนแปลง'));
      })), audit));
}

const auditLabels = { 'settings.save': 'บันทึกข้อมูลโรงเรียน', 'portal.set': 'เปลี่ยนสถานะระบบตรวจคะแนน',
  'records.save': 'บันทึกข้อมูล', 'assessments.scale': 'เปลี่ยนคะแนนเต็ม', 'roster.import': 'นำเข้ารายชื่อ', 'scores.save': 'บันทึกคะแนน',
  'grades.confirm': 'เปลี่ยนการยืนยันเกรด', 'backup.restore': 'กู้คืนข้อมูล' };

function overview({ db }) {
  const stats = [['รายวิชา', db.Courses.length], ['ห้องเรียน', db.Classrooms.length],
    ['นักเรียนที่ใช้งาน', db.Students.filter(row => row.active).length]];
  return panel(element('p', {}, db.Settings[0].portalEnabled ? 'ระบบตรวจคะแนนเปิดอยู่' : 'ระบบตรวจคะแนนปิดอยู่'),
    element('div', { class: 'stat-grid' }, stats.map(([label, value]) =>
      element('div', {}, label, element('strong', {}, String(value))))));
}

const views = [overview, courses, roster, assessments, scorePage, reports, exportsPage, settings];
export async function adminPage(path, ctx) {
  const { api, run, render, logout, message } = ctx;
  const db = await api('admin.data');
  const index = pages.findIndex(([url]) => '/admin' + url === path);
  async function send(payload) {
    let result;
    try {
      result = await api(payload.action, payload.data);
    } catch (error) {
      if (!(error instanceof TypeError) && !['UNAVAILABLE', 'INVALID_RESPONSE', 'UNAUTHORIZED'].includes(error.message)) pending = undefined;
      throw error;
    }
    pending = undefined;
    await render();
    message(result.skipped === undefined ? 'บันทึกแล้ว' : 'บันทึก ' + result.affected + ' รายการ ข้าม ' + result.skipped + ' รายการ');
  }
  async function mutate(action, data) {
    if (pending) throw new Error('ตรวจผลของรายการเดิมก่อนทำรายการใหม่');
    pending = { action, data: { ...data, revision: db.Settings[0].version, operationId: crypto.randomUUID() } };
    try { await send(pending); } catch (error) {
      if (pending) retry.hidden = false;
      throw error;
    }
  }
  const retry = button('ตรวจผลหรือส่งรายการเดิมซ้ำ', () => run(() => pending && send(pending)));
  retry.hidden = !pending;
  const anchors = pages.map(([url, name], page) => element('a', {
    href: '#/admin' + url, 'aria-current': page === index ? 'page' : undefined,
  }, name));
  return element('div', { class: 'admin-grid' },
    element('aside', {}, element('nav', { class: 'side-nav', 'aria-label': 'เมนูครูผู้สอน' }, anchors),
      button('ออกจากระบบ', () => run(logout))),
    element('div', { class: 'workspace stack' },
      element('h1', {}, index < 0 ? 'ไม่พบหน้านี้' : pages[index][1]), retry,
      index < 0 ? element('a', { href: '#/admin' }, 'กลับหน้าภาพรวม') : views[index]({ ...ctx, db, mutate })));
}
