// Synthetic data at the approved maximum size (GAS-OD14): 4 courses, 200 students, at most 150 per course,
// 25 assessments per course. Names and identifiers are invented; no real student data is used.
import { initialDatabase } from '../gas/database.js';

const rooms = ['ม.6/1', 'ม.6/2', 'ม.6/3', 'ม.6/4', 'ม.6/5'];
const perRoom = 40;
export const seedCourses = [
  { id: 'phy5', subjectCode: 'ว33205', title: 'ฟิสิกส์ 5', confirmed: true },
  { id: 'phyx', subjectCode: 'ว30205', title: 'ฟิสิกส์เพิ่มเติม', confirmed: true },
  { id: 'sci', subjectCode: 'ว33102', title: 'วิทยาศาสตร์ทั่วไป', confirmed: false },
  { id: 'is2', subjectCode: 'I30202', title: 'การสื่อสารและการนำเสนอ', confirmed: false },
];
const chaptersPerCourse = ['การเคลื่อนที่', 'แรงและกฎการเคลื่อนที่', 'งานและพลังงาน', 'โมเมนตัม', 'คลื่น'];
const bands = [['4', 80], ['3.5', 75], ['3', 70], ['2.5', 65], ['2', 60], ['1.5', 55], ['1', 50], ['0', 0]]
  .map(([grade, minScore]) => ({ grade, minScore }));

export const studentId = index => String(10001 + index);

// Which course each synthetic student studies: overlapping groups so that most students study 2–3 courses.
function memberships(roomIndex, number) {
  const list = [];
  if (roomIndex <= 2 || (roomIndex === 3 && number <= 30)) list.push('phy5');
  if (roomIndex >= 2 || (roomIndex === 0 && number <= 30)) list.push('phyx');
  if (roomIndex <= 1) list.push('sci');
  if (number % 2 === 1) list.push('is2');
  return list;
}

function random(seed) {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

/** @param {{ fill?: 'demo' | 'full' }} options demo leaves pending and follow-up cells; full grades every cell. */
export function syntheticDatabase({ fill = 'demo' } = {}) {
  const db = initialDatabase();
  const next = random(20261210);
  db.Settings[0] = { ...db.Settings[0], schoolName: 'โรงเรียนสาธิตข้อมูลสมมติ' };
  db.Classrooms = rooms.map((name, index) => ({ id: 'm6-' + (index + 1), name, active: true, version: 1 }));
  db.Courses = seedCourses.map(({ id, subjectCode, title }) => ({ id, subjectCode, title, term: '1',
    academicYear: '2569', semesterMax: 100, active: true, version: 1 }));
  for (const course of seedCourses) {
    chaptersPerCourse.forEach((title, index) => db.Chapters.push({ id: course.id + '-ch' + (index + 1),
      courseId: course.id, title, sortOrder: index + 1, active: true, version: 1 }));
    let order = 0;
    const add = (id, chapterId, title, category, rawMax, weightedMax) => db.Assessments.push({ id: course.id + '-' + id,
      courseId: course.id, chapterId, title, category, rawMax, weightedMax, sortOrder: ++order, active: true, version: 1 });
    chaptersPerCourse.forEach((_, chapter) => {
      for (let work = 1; work <= 4; work++) {
        add('w' + (chapter + 1) + work, course.id + '-ch' + (chapter + 1), 'ใบงาน ' + (chapter + 1) + '.' + work, 'work', 10, 2);
      }
      if (chapter < 3) add('q' + (chapter + 1), course.id + '-ch' + (chapter + 1), 'แบบทดสอบบทที่ ' + (chapter + 1), 'quiz', 20, 5);
    });
    add('mid', null, 'สอบกลางภาค', 'midterm', 40, 20);
    add('fin', null, 'สอบปลายภาค', 'final', 50, 25);
    db.GradingPolicy.push({ id: course.id, rounding: 'round_half_up_2dp', missingPolicy: 'block_final_grade',
      exemptPolicy: 'exclude_max', bands, confirmed: course.confirmed, version: 1 });
  }
  rooms.forEach((_, roomIndex) => {
    for (let number = 1; number <= perRoom; number++) {
      const index = roomIndex * perRoom + number - 1;
      db.Students.push({ id: studentId(index), classroomId: 'm6-' + (roomIndex + 1), number,
        fullName: 'นักเรียนสมมติ ' + String(index + 1).padStart(3, '0'), active: true, version: 1,
        enrollments: memberships(roomIndex, number).map(courseId => ({ courseId, active: true, confirmation: null })) });
    }
  });
  for (const student of db.Students) {
    for (const { courseId } of student.enrollments) {
      for (const assessment of db.Assessments.filter(row => row.courseId === courseId)) {
        const roll = next();
        let status = 'graded';
        if (fill === 'demo') {
          if (assessment.category === 'final' || (assessment.category === 'work' && assessment.sortOrder > 18)) continue;
          if (roll < 0.04) status = 'missing';
          else if (roll < 0.06) status = 'absent';
          else if (roll < 0.08) status = 'pending';
        }
        const rawScore = status === 'graded'
          ? Math.round(assessment.rawMax * (0.45 + next() * 0.55) * 2) / 2 : null;
        db.Scores.push({ id: student.id + ':' + assessment.id, studentId: student.id, assessmentId: assessment.id,
          status, rawScore, privateNote: '', version: 1 });
      }
    }
  }
  return db;
}
