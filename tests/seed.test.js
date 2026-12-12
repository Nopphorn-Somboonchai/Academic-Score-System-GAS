import assert from 'node:assert/strict';
import test from 'node:test';
import { createApplication } from '../gas/application.js';
import { createMemoryStore } from './memory-store.js';
import { syntheticDatabase } from './synthetic-seed.js';

for (const fill of ['demo', 'full']) {
  test('synthetic ' + fill + ' seed is valid at the approved maximum size', () => {
    const db = syntheticDatabase({ fill });
    const app = createApplication({ store: createMemoryStore(db), auth: { valid: () => true } });
    const call = (action, payload = {}) => app({ version: 1, action, payload, token: 'stub' });
    assert.equal(db.Courses.length, 4);
    assert.equal(db.Students.length, 200);
    for (const course of db.Courses) {
      const members = db.Students.filter(student => student.enrollments.some(entry => entry.courseId === course.id));
      assert.ok(members.length <= 150, course.id);
      assert.equal(db.Assessments.filter(row => row.courseId === course.id).length, 25);
      const planned = db.Assessments.filter(row => row.courseId === course.id).reduce((sum, row) => sum + row.weightedMax, 0);
      assert.equal(planned, 100);
    }
    assert.ok(db.Students.some(student => student.enrollments.length >= 3));
    const file = call('backup.download');
    assert.equal(file.ok, true);
    assert.equal(call('backup.preview', { file: file.data }).ok, true, 'seed passes backup validation');
    const report = call('reports.get', { courseId: 'phy5', classroomId: '' });
    assert.equal(report.data.rows.length, 150);
    if (fill === 'full') {
      assert.equal(db.Scores.length, 12000);
      assert.ok(report.data.rows.every(row => row.proposedGrade !== null));
    }
  });
}
