import { button, checkbox, element, form, input, panel, score, select, statusLabels, table, textbox } from './ui.js';

let lastRoom;
let lastAssessment;
let lastUndo;

export function scorePage(ctx) {
  const { db, run, mutate } = ctx;
  const classroom = db.Classrooms.find(row => row.id === lastRoom && row.active) ?? db.Classrooms.find(row => row.active);
  const assessments = db.Assessments.filter(row => row.courseId === classroom?.courseId && row.active)
    .sort((left, right) => left.sortOrder - right.sortOrder);
  const assessment = assessments.find(row => row.id === lastAssessment) ?? assessments[0];
  let roomId = classroom?.id;
  let assessmentId = assessment?.id;
  const rows = element('div');
  const toolbar = element('div', { class: 'toolbar' });
  const bulk = element('div', { class: 'bulk' });
  const grade = element('div');
  const selected = new Set();
  let query = '';
  let visible = [];
  const lookup = new Map(db.Scores.map(row => [row.id, row]));
  const chooseAssessment = select('รายการประเมิน', 'assessmentId', [], assessmentId, { onchange: event => {
    assessmentId = lastAssessment = event.target.value;
    reset();
  } });
  function populateAssessments() {
    const course = db.Classrooms.find(row => row.id === roomId)?.courseId;
    const items = db.Assessments.filter(row => row.courseId === course && row.active).sort((a, b) => a.sortOrder - b.sortOrder);
    assessmentId = items.some(row => row.id === assessmentId) ? assessmentId : items[0]?.id;
    chooseAssessment.querySelector('select').replaceChildren(...items.map(row =>
      element('option', { value: row.id, selected: row.id === assessmentId }, row.title + ' · เต็ม ' + score(row.rawMax))));
  }
  function reset() {
    selected.clear();
    bulk.replaceChildren();
    grade.replaceChildren();
    draw();
  }
  function makeEntry(student, rawScore, status, privateNote) {
    const prior = lookup.get(student.id + ':' + assessmentId);
    return { studentId: student.id, assessmentId, rawScore, status, privateNote: privateNote ?? prior?.privateNote ?? '',
      expectedVersion: prior?.version ?? 0 };
  }
  function fields(data) {
    const status = data.get('status');
    const raw = data.get('raw');
    if (status === 'graded' && raw === '') throw new Error('กรอกคะแนนดิบสำหรับรายการที่ให้คะแนนแล้ว');
    return [status === 'graded' ? Number(raw) : null, status];
  }
  async function save(entries, pendingOnly, confirmed) {
    const changed = pendingOnly ? entries.filter(row =>
      (lookup.get(row.studentId + ':' + row.assessmentId)?.status ?? 'pending') === 'pending') : entries;
    if (!changed.length) throw new Error('ไม่มีรายการรอตรวจในกลุ่มที่เลือก');
    lastUndo = changed.map(row => {
      const previous = lookup.get(row.studentId + ':' + row.assessmentId);
      return { studentId: row.studentId, assessmentId: row.assessmentId, rawScore: previous?.rawScore ?? null,
        status: previous?.status ?? 'pending', privateNote: previous?.privateNote ?? '', expectedVersion: row.expectedVersion + 1 };
    });
    try { await mutate('scores.save', { entries: changed, pendingOnly, confirmed }); }
    catch (error) {
      if (!['UNAVAILABLE', 'INVALID_RESPONSE'].includes(error.message) && !(error instanceof TypeError)) lastUndo = undefined;
      throw error;
    }
  }
  function openBulk() {
    bulk.replaceChildren(element('h2', {}, 'กรอกคะแนนหลายรายการ'),
      form([
        select('กลุ่มเป้าหมาย', 'target', [['selected', 'นักเรียนที่เลือก'], ['visible', 'นักเรียนที่แสดงทั้งหมด']], 'selected'),
        select('วิธีบันทึก', 'policy', [['pending', 'เฉพาะรายการรอตรวจ'], ['overwrite', 'เขียนทับรายการเดิม']], 'pending'),
        select('สถานะ', 'status', Object.entries(statusLabels), 'graded'),
        input('คะแนนเดียวกันทั้งกลุ่ม', 'raw', { type: 'number', step: 'any', min: 0 }),
        textbox('หรือวางคะแนนบรรทัดละหนึ่งค่าตามลำดับนักเรียน', 'paste'),
      ], (data, node) => {
        const students = data.get('target') === 'visible' ? visible : visible.filter(row => selected.has(row.id));
        if (students.length < (data.get('target') === 'selected' ? 2 : 1)) {
          throw new Error('เลือกนักเรียนที่เห็นอย่างน้อยสองคน หรือเลือกนักเรียนที่แสดงทั้งหมด');
        }
        const pendingOnly = data.get('policy') === 'pending';
        const pasted = data.get('paste').trim();
        let entries;
        if (pasted) {
          const scores = pasted.split(/\r?\n/).map(line => line.trim());
          if (scores.length !== students.length || scores.some(value => !value || !Number.isFinite(Number(value)))) {
            throw new Error('กรอกคะแนนตัวเลขให้ครบตามจำนวนนักเรียนที่เลือก');
          }
          entries = students.map((student, index) => makeEntry(student, Number(scores[index]), 'graded'));
        } else entries = students.map(student => makeEntry(student, ...fields(data)));
        const previous = node.nextElementSibling;
        previous.replaceChildren(element('p', {}, (assessments.find(row => row.id === assessmentId)?.title ??
          db.Assessments.find(row => row.id === assessmentId)?.title) + ' · ' + students.length + ' คน'),
        button(pendingOnly ? 'ยืนยันบันทึกเฉพาะรายการรอตรวจ' : 'ยืนยันเขียนทับคะแนนกลุ่มที่เลือก',
          () => run(() => save(entries, pendingOnly, !pendingOnly)), 'primary'));
      }, 'ตรวจรายการก่อนบันทึก', run), element('div', { class: 'inline-actions' }),
    button('ปิดการกรอกหลายรายการ', reset));
  }
  function draw() {
    const all = db.Students.filter(row => row.active && row.classroomId === roomId).sort((a, b) => a.number - b.number);
    visible = all.filter(row => (row.id + ' ' + row.fullName).toLowerCase().includes(query));
    const current = db.Assessments.find(row => row.id === assessmentId);
    toolbar.replaceChildren();
    if (current) toolbar.append(button('กรอกคะแนนหลายรายการ', openBulk));
    if (lastUndo?.length) toolbar.append(button('คืนค่าก่อนบันทึกล่าสุด', () => {
      const prior = lastUndo;
      grade.replaceChildren(element('p', {}, 'ยืนยันคืนค่าคะแนน ' + prior.length + ' รายการ'),
        button('ยืนยันคืนค่า', () => run(async () => {
          lastUndo = undefined;
          await mutate('scores.save', { entries: prior, pendingOnly: false, confirmed: true });
        }), 'primary'));
    }));
    rows.replaceChildren(table(['เลือก', 'เลขที่', 'นักเรียน', 'คะแนนดิบ', 'สถานะ', 'จัดการคะแนน', 'เกรด'],
      visible.map(student => {
        const saved = lookup.get(student.id + ':' + assessmentId);
        const toggle = checkbox('เลือก ' + student.id, 'student', selected.has(student.id));
        toggle.querySelector('input').addEventListener('change', event => {
          if (event.target.checked) selected.add(student.id);
          else selected.delete(student.id);
          bulk.replaceChildren();
        });
        return [toggle, student.number, student.id + ' · ' + student.fullName, score(saved?.rawScore),
          statusLabels[saved?.status ?? 'pending'],
          current ? button('แก้ไข ' + student.id, () => {
            bulk.replaceChildren(element('h2', {}, student.fullName), form([
              input('คะแนนดิบ', 'raw', { value: saved?.rawScore, type: 'number', min: 0, max: current.rawMax, step: 'any' }),
              select('สถานะ', 'status', Object.entries(statusLabels), saved?.status ?? 'graded'),
              input('หมายเหตุสำหรับครู', 'privateNote', { value: saved?.privateNote, maxlength: 500 }),
            ], data => save([makeEntry(student, ...fields(data), data.get('privateNote'))], false, true), 'บันทึกคะแนน', run),
            button('ปิด', () => bulk.replaceChildren()));
          }) : '—',
          button(student.confirmation ? 'เกรด ' + student.confirmation.grade : 'ตรวจและยืนยันเกรด', () => run(async () => {
            const { rows } = await ctx.api('reports.get', { courseId: db.Classrooms.find(row => row.id === roomId)?.courseId ?? '', classroomId: roomId });
            const summary = rows.find(row => row.id === student.id);
            grade.replaceChildren(element('h2', {}, student.fullName),
              element('p', {}, 'คะแนนรวม ' + score(summary?.earned) + ' / ' + score(summary?.assessedMax) + ' · เกรดที่คำนวณได้ ' + (summary?.proposedGrade ?? '—')),
              form([checkbox(student.confirmation ? 'ยืนยันยกเลิกเกรด' : 'ตรวจผลแล้วและยืนยันเกรด', 'confirm')], data => {
                if (!data.has('confirm')) throw new Error('กรุณาเลือกยืนยันก่อนบันทึก');
                return mutate('grades.confirm', { studentId: student.id, confirmed: !student.confirmation });
              }, student.confirmation ? 'ยกเลิกการยืนยัน' : 'ยืนยันเกรด', run));
          }))];
      }), 'ตารางกรอกคะแนน'));
  }
  const room = select('ห้องเรียน', 'roomId',
    db.Classrooms.filter(row => row.active).map(row => [row.id, row.name]), roomId,
    { onchange: event => { roomId = lastRoom = event.target.value; populateAssessments(); reset(); } });
  const search = input('ค้นหานักเรียน', 'search', { type: 'search', placeholder: 'รหัสหรือชื่อ' });
  search.querySelector('input').addEventListener('input', event => {
    query = event.target.value.trim().toLowerCase();
    reset();
  });
  populateAssessments();
  draw();
  return panel(element('div', { class: 'toolbar' }, room, chooseAssessment, search,
    button('โหลดข้อมูลห้องใหม่', () => run(ctx.render))), toolbar, bulk, grade, rows);
}
