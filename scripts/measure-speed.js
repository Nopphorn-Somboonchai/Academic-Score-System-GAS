// Speed check for PORTING-PLAN 8.4 on the synthetic maximum (OD14: 4 courses, 200 students,
// 150 per course, 25 assessments per course, every cell graded). Synthetic data only.
//
// Usage: node scripts/measure-speed.js
//
// Local timings are in-memory (no Sheets latency), so the script also reports what each action
// reads: tabs, rows and JSON bytes. On Apps Script the cost of a request is dominated by those reads,
// so "before B9" (every action reads all tabs) versus "after B9" (only the tabs it needs) is the
// figure that carries over. The Owner repeats the timings on the real deployment later.
import { randomBytes } from 'node:crypto';
import { createApplication } from '../gas/application.js';
import { createAuth, initialAuth, passwordVerifier } from '../gas/auth.js';
import { tabs } from '../gas/database.js';
import { createMemoryStore } from '../tests/memory-store.js';
import { syntheticDatabase } from '../tests/synthetic-seed.js';

const RUNS = 5;
const password = randomBytes(12).toString('hex');
const salt = randomBytes(16).toString('hex');
let authState = initialAuth();
const auth = createAuth({
  verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
  read: () => authState, write: (state) => { authState = state; },
});
const memory = createMemoryStore(syntheticDatabase({ fill: 'full' }));
let reads = [];
const store = {
  read(names) {
    const data = memory.read(names);
    reads.push(...names.map((tab) => ({ tab, rows: data[tab].length, bytes: JSON.stringify(data[tab]).length })));
    return data;
  },
  recent: memory.recent,
  commit: memory.commit,
};
const app = createApplication({ auth, store });

let token = null;
let revision = 0;
let op = 0;
function request(action, payload = {}) {
  const result = app({ version: 1, action, payload, token });
  if (!result.ok) throw new Error(`${action}: ${result.error.code}`);
  return result.data;
}
function mutate(action, payload) {
  const data = request(action, { ...payload, revision, operationId: `speed-op-${String(++op).padStart(4, "0")}` });
  revision = data.revision;
  return data;
}

token = request('admin.login', { password }).token;
revision = memory.state().Settings[0].version;

const allTabsCost = () => {
  const state = memory.state();
  return tabs.reduce((sum, tab) => ({
    rows: sum.rows + state[tab].length,
    bytes: sum.bytes + JSON.stringify(state[tab]).length,
  }), { rows: 0, bytes: 0 });
};

function measure(label, run) {
  const times = [];
  let cost = null;
  for (let index = 0; index < RUNS; index += 1) {
    reads = [];
    const start = performance.now();
    run(index);
    times.push(performance.now() - start);
    cost ??= {
      tabs: [...new Set(reads.map((read) => read.tab))].length,
      rows: reads.reduce((sum, read) => sum + read.rows, 0),
      bytes: reads.reduce((sum, read) => sum + read.bytes, 0),
    };
  }
  times.sort((a, b) => a - b);
  const all = allTabsCost();
  return {
    action: label,
    'median ms': times[Math.floor(times.length / 2)].toFixed(1),
    'max ms': times[times.length - 1].toFixed(1),
    'tabs read': cost.tabs,
    'rows read (B9)': cost.rows,
    'KB read (B9)': (cost.bytes / 1024).toFixed(0),
    'rows read (all tabs)': all.rows,
    'KB read (all tabs)': (all.bytes / 1024).toFixed(0),
  };
}

const db = () => memory.state();
const cell = (studentId, assessmentId) => db().Scores.find((row) => row.id === `${studentId}:${assessmentId}`);
const roomStudents = db().Students.filter((student) => student.classroomId === 'm6-1' &&
  student.enrollments.some((entry) => entry.courseId === 'phy5'));
const phy5Items = db().Assessments.filter((row) => row.courseId === 'phy5');
const phy5Students = db().Students.filter((student) => student.enrollments.some((entry) => entry.courseId === 'phy5'))
  .map((student) => student.id);

const header = `Synthetic maximum: ${db().Courses.length} courses · ${db().Students.length} students · ` +
  `${db().Scores.length} score cells · ${RUNS} runs each (in-memory, no Sheets latency)`;
const results = [];
results.push(measure('admin.data (all courses)', () => request('admin.data')));
results.push(measure('scores.save · 1 cell', (run) => {
  const prior = cell('10001', 'phy5-w11');
  mutate('scores.save', { pendingOnly: false, confirmed: true, entries: [{
    studentId: '10001', assessmentId: 'phy5-w11', status: 'graded', rawScore: 5 + (run % 4),
    privateNote: '', expectedVersion: prior.version }] });
}));
results.push(measure(`scores.save · 1 room (${roomStudents.length}×${phy5Items.length} cells)`, (run) => {
  const entries = roomStudents.flatMap((student) => phy5Items.map((item) => ({
    studentId: student.id, assessmentId: item.id, status: 'graded',
    rawScore: Math.min(item.rawMax, 4 + (run % 3)), privateNote: '',
    expectedVersion: cell(student.id, item.id)?.version ?? 0,
  })));
  mutate('scores.save', { pendingOnly: false, confirmed: true, entries });
}));
results.push(measure(`grades.confirm · ${phy5Students.length} students`, (run) =>
  mutate('grades.confirm', { courseId: 'phy5', studentIds: phy5Students, confirmed: run % 2 === 0 })));
results.push(measure('records.save · 1 chapter', (run) => {
  const chapter = db().Chapters.find((row) => row.id === 'phy5-ch1');
  mutate('records.save', { tab: 'Chapters', id: chapter.id, expectedVersion: chapter.version,
    fields: { courseId: 'phy5', title: `การเคลื่อนที่ ${run}`, sortOrder: 1, active: true } });
}));
results.push(measure('roster.import · 150 rows', (run) => {
  const courseId = `speed${run}`;
  mutate('records.save', { tab: 'Courses', id: courseId, expectedVersion: 0, fields: {
    subjectCode: 'ว00000', title: 'วัดความเร็ว', term: '1', academicYear: '2569', semesterMax: 100, active: false } });
  const rows = db().Students.slice(0, 150).map((student) => ({
    id: student.id, classroomId: student.classroomId, number: student.number, fullName: student.fullName }));
  mutate('roster.import', { courseId, rows });
}));

console.log(header);
console.table(results);
