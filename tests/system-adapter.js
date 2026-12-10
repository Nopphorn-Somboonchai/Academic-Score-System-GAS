import { randomBytes } from 'node:crypto';
import { createApplication } from '../gas/application.js';
import { createAuth, initialAuth, passwordVerifier } from '../gas/auth.js';
import { initialDatabase } from '../gas/database.js';

export function createSystemAdapter(password) {
  const salt = randomBytes(16).toString('hex');
  let authState = initialAuth();
  const auth = createAuth({
    verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
    read: () => authState, write: state => { authState = state; },
  });
  let db = initialDatabase();
  db.Courses = [{ id: 'phy', title: 'ฟิสิกส์', term: '1', academicYear: '2569', semesterMax: 20, active: true, version: 1 }];
  db.Classrooms = [{ id: 'room', courseId: 'phy', name: 'ม.6/1', active: true, version: 1 }];
  db.Chapters = [{ id: 'lab', courseId: 'phy', title: 'คลื่น', sortOrder: 1, active: true, version: 1 }];
  db.Assessments = [{ id: 'lab1', courseId: 'phy', chapterId: 'lab', title: 'ใบงานคลื่น', category: 'work',
    rawMax: 10, weightedMax: 20, sortOrder: 1, active: true, version: 1 }];
  db.Students = Array.from({ length: 150 }, (_, index) => ({
    id: String(index + 7).padStart(4, '0'), classroomId: 'room', number: index + 1,
    fullName: 'นักเรียนสมมติ ' + (index + 1), active: true, version: 1, confirmation: null,
  }));
  db.Scores = [{ id: '0007:lab1', studentId: '0007', assessmentId: 'lab1', rawScore: 0, status: 'graded',
    privateNote: '', version: 1 }];
  return createApplication({
    auth,
    store: {
      read: names => structuredClone(Object.fromEntries(names.map(tab => [tab, db[tab]]))),
      commit: (before, after) => { db = structuredClone(after); },
    },
  });
}
