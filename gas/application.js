import { sha256 } from '@noble/hashes/sha2.js';
import { tabs } from './database.js';
import {
  calculateGrade, courseByStudent, editable, entityData, exact, find, identifier, isExportField,
  isObject, scoreKey, studentIdentifier, summarize, validEntity, validGate, validScore, version,
} from './domain.js';

const success = data => ({ version: 1, ok: true, data });
export const denial = code => ({ version: 1, ok: false, error: { code } });
const operationId = value => typeof value === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(value);
const isOpen = gate => validGate(gate) && gate.portalEnabled && !gate.restoring;
const checksum = value => {
  const ascii = JSON.stringify(value).replace(/[^\x00-\x7f]/g,
    char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  return Array.from(sha256(Uint8Array.from(ascii, char => char.charCodeAt(0))),
    byte => byte.toString(16).padStart(2, '0')).join('');
};
const replace = (rows, next) => rows.some(row => row.id === next.id)
  ? rows.map(row => row.id === next.id ? next : row) : [...rows, next];
const gradeFor = (db, student) => {
  const courseId = courseByStudent(db, student);
  const course = find(db, 'Courses', courseId);
  const policy = find(db, 'GradingPolicy', courseId);
  const summary = summarize(db, student, courseId);
  const evaluation = calculateGrade(summary, course, policy);
  const fingerprint = checksum([course, policy, summary.items]);
  return { course, summary, evaluation, fingerprint,
    confirmed: student.confirmation?.fingerprint === fingerprint ? student.confirmation : null };
};
const sameScope = (db, tab, existing, fields) => {
  if (tab === 'Classrooms' && existing.courseId !== fields.courseId) {
    return !db.Students.some(student => student.classroomId === existing.id);
  }
  if (tab === 'Chapters' && existing.courseId !== fields.courseId) {
    return !db.Assessments.some(assessment => assessment.chapterId === existing.id);
  }
  if (tab === 'Assessments' && (existing.courseId !== fields.courseId || existing.rawMax !== fields.rawMax ||
      existing.weightedMax !== fields.weightedMax)) {
    return !db.Scores.some(score => score.assessmentId === existing.id);
  }
  if (tab === 'Students' && courseByStudent(db, existing) !== courseByStudent(db, fields)) {
    return !db.Scores.some(score => score.studentId === existing.id);
  }
  return true;
};

const backupTabs = tabs.filter(tab => tab !== 'AuditLogs');
function backup(db) {
  const data = Object.fromEntries(backupTabs.map(tab => [tab, db[tab]]));
  return { format: 'academic-score-system-gas', schemaVersion: 1, data, checksum: checksum(data) };
}

function validBackup(file) {
  if (!exact(file, ['format', 'schemaVersion', 'data', 'checksum']) ||
      file.format !== 'academic-score-system-gas' || file.schemaVersion !== 1 ||
      !exact(file.data, backupTabs) || checksum(file.data) !== file.checksum) return false;
  const db = file.data;
  if (!backupTabs.every(tab => Array.isArray(db[tab]) &&
      db[tab].every(row => isObject(row) && typeof row.id === 'string' && version(row.version)) &&
      new Set(db[tab].map(row => row.id)).size === db[tab].length)) return false;
  return db.Settings.length === 1 && exact(db.Settings[0], ['id', 'schoolName', 'portalEnabled', 'restoring', 'version']) &&
    validGate(db.Settings[0]) &&
    editable.every(tab => db[tab].every(row => validEntity(tab, row.id, entityData(tab, row), db) &&
      exact(row, ['id', 'version', ...Object.keys(entityData(tab, row)),
        ...(Object.hasOwn(row, 'confirmation') ? ['confirmation'] : [])]) &&
      (!Object.hasOwn(row, 'confirmation') || (tab === 'Students' && (row.confirmation === null ||
        (exact(row.confirmation, ['grade', 'effectiveScore', 'fingerprint', 'at']) &&
          typeof row.confirmation.grade === 'string' && Number.isFinite(row.confirmation.effectiveScore) &&
          typeof row.confirmation.fingerprint === 'string' && Number.isFinite(row.confirmation.at))))))) &&
    db.Scores.every(row => exact(row, ['id', 'studentId', 'assessmentId', 'status', 'rawScore', 'privateNote', 'version']) &&
      validScore(db, row));
}

function scopedStudents(db, payload) {
  return db.Students.filter(row => (!payload.classroomId || row.classroomId === payload.classroomId) &&
    (!payload.courseId || courseByStudent(db, row) === payload.courseId));
}

const mutationFields = {
  'settings.save': ['schoolName'], 'portal.set': ['enabled'],
  'records.save': ['tab', 'id', 'fields', 'expectedVersion'],
  'roster.import': ['rows'],
  'scores.save': ['entries', 'pendingOnly', 'confirmed'],
  'grades.confirm': ['studentId', 'confirmed'],
  'assessments.scale': ['id', 'fields', 'expectedVersion', 'confirmed'],
  'backup.restore': ['file', 'confirmed'],
};

function editRecord(db, gate, tab, id, fields, expectedVersion) {
  if (!validEntity(tab, id, fields, db) || !version(expectedVersion)) return 'INVALID_PAYLOAD';
  const previous = find(db, tab, id);
  if ((previous?.version ?? 0) !== expectedVersion) return 'VERSION_CONFLICT';
  if (previous && !sameScope(db, tab, previous, fields)) return 'SCOPE_CONFLICT';
  if (tab === 'Students' && previous?.active === false && fields.active && gate.portalEnabled) {
    return 'PORTAL_MUST_BE_OFF';
  }
  const row = { id, ...fields, version: expectedVersion + 1 };
  if (tab === 'Students') row.confirmation = previous?.classroomId === row.classroomId ? previous.confirmation ?? null : null;
  db[tab] = replace(db[tab], row);
  return null;
}

function saveScores(db, payload) {
  if (typeof payload.pendingOnly !== 'boolean' || typeof payload.confirmed !== 'boolean' ||
      !Array.isArray(payload.entries) || !payload.entries.length || payload.entries.length > 150) return 'INVALID_PAYLOAD';
  if (!payload.pendingOnly && !payload.confirmed) return 'CONFIRMATION_REQUIRED';
  const seen = new Set();
  const updated = new Set();
  let affected = 0;
  for (const row of payload.entries) {
    if (!exact(row, ['studentId', 'assessmentId', 'status', 'rawScore', 'privateNote', 'expectedVersion']) ||
        !version(row.expectedVersion)) return 'INVALID_PAYLOAD';
    const { expectedVersion, ...fields } = row;
    const id = scoreKey(row.studentId, row.assessmentId);
    const next = { id, ...fields, version: expectedVersion + 1 };
    if (seen.has(id) || !validScore(db, next) || !find(db, 'Students', row.studentId)?.active ||
        !find(db, 'Assessments', row.assessmentId)?.active) return 'INVALID_PAYLOAD';
    seen.add(id);
    const prior = find(db, 'Scores', id);
    if (payload.pendingOnly && prior && prior.status !== 'pending') continue;
    if ((prior?.version ?? 0) !== expectedVersion) return 'VERSION_CONFLICT';
    db.Scores = replace(db.Scores, next);
    updated.add(row.studentId);
    affected++;
  }
  db.Students = db.Students.map(student => updated.has(student.id) && student.confirmation
    ? { ...student, confirmation: null, version: student.version + 1 } : student);
  return { affected, skipped: seen.size - affected };
}

function applyMutation(action, db, gate, payload, now) {
  switch (action) {
    case 'settings.save':
      if (!validGate({ ...gate, schoolName: payload.schoolName })) return 'INVALID_PAYLOAD';
      gate.schoolName = payload.schoolName;
      return {};
    case 'portal.set':
      if (typeof payload.enabled !== 'boolean') return 'INVALID_PAYLOAD';
      gate.portalEnabled = payload.enabled;
      return {};
    case 'records.save': {
      const error = editRecord(db, gate, payload.tab, payload.id, payload.fields, payload.expectedVersion);
      return error || { id: payload.id };
    }
    case 'assessments.scale': {
      const { id, fields, expectedVersion, confirmed } = payload;
      if (confirmed !== true) return 'CONFIRMATION_REQUIRED';
      if (!version(expectedVersion) || !validEntity('Assessments', id, fields, db)) return 'INVALID_PAYLOAD';
      const before = find(db, 'Assessments', id);
      if (!before || before.version !== expectedVersion) return 'VERSION_CONFLICT';
      if (before.courseId !== fields.courseId) return 'SCOPE_CONFLICT';
      const recorded = db.Scores.filter(row => row.assessmentId === id);
      if (recorded.some(row => row.status === 'graded' && row.rawScore > fields.rawMax)) return 'INCOMPATIBLE_SCALE';
      db.Assessments = replace(db.Assessments, { id, ...fields, version: expectedVersion + 1 });
      const course = find(db, 'Courses', fields.courseId);
      const planned = db.Assessments.filter(row => row.active && row.courseId === course.id)
        .reduce((sum, row) => sum + row.weightedMax, 0);
      const policy = find(db, 'GradingPolicy', course.id);
      if (policy?.confirmed && Math.abs(planned - course.semesterMax) > 1e-9) {
        db.GradingPolicy = replace(db.GradingPolicy, { ...policy, confirmed: false, version: policy.version + 1 });
      }
      return { affected: recorded.length };
    }
    case 'roster.import': {
      const { rows } = payload;
      if (!Array.isArray(rows) || !rows.length || rows.length > 150) return 'INVALID_PAYLOAD';
      for (const row of rows) {
        if (!exact(row, ['id', 'fields']) || find(db, 'Students', row.id)) return 'INVALID_PAYLOAD';
        const error = editRecord(db, gate, 'Students', row.id, row.fields, 0);
        if (error) return error;
      }
      return { affected: rows.length };
    }
    case 'scores.save':
      return saveScores(db, payload);
    case 'grades.confirm': {
      const student = find(db, 'Students', payload.studentId);
      if (!student?.active || typeof payload.confirmed !== 'boolean') return 'INVALID_PAYLOAD';
      const { evaluation, fingerprint } = gradeFor(db, student);
      if (payload.confirmed && !evaluation) return 'GRADE_NOT_READY';
      const confirmation = payload.confirmed ? { ...evaluation, fingerprint, at: now() } : null;
      db.Students = replace(db.Students, { ...student, confirmation, version: student.version + 1 });
      return { id: student.id };
    }
    case 'backup.restore':
      if (payload.confirmed !== true || !validBackup(payload.file)) return 'INVALID_BACKUP';
      for (const tab of backupTabs) {
        if (tab !== 'Settings') db[tab] = payload.file.data[tab].map(row =>
          tab === 'Students' ? { ...row, confirmation: null } : row);
      }
      gate.schoolName = payload.file.data.Settings[0].schoolName;
      gate.portalEnabled = false;
      return { restored: true };
  }
}

function publicLookup(store, studentId) {
  if (!studentIdentifier(studentId)) return denial('INVALID_PAYLOAD');
  const db = store.read(['Settings', 'Students', 'Classrooms', 'Courses', 'Chapters', 'Assessments', 'Scores']);
  const initial = db.Settings[0];
  if (db.Settings.length !== 1 || !isOpen(initial)) return denial('PORTAL_CLOSED');
  const student = find(db, 'Students', studentId);
  const classroom = student && find(db, 'Classrooms', student.classroomId);
  const course = classroom && find(db, 'Courses', classroom.courseId);
  if (student?.active !== true || classroom?.active !== true || course?.active !== true) return denial('NOT_FOUND');
  if (![['Students', student], ['Classrooms', classroom], ['Courses', course]].every(([tab, row]) =>
    validEntity(tab, row.id, entityData(tab, row), db)) ||
    !db.Assessments.filter(row => row.active && row.courseId === course.id).every(row =>
      validEntity('Assessments', row.id, entityData('Assessments', row), db)) ||
    !db.Scores.filter(row => row.studentId === studentId).every(row => version(row.version) && validScore(db, row))) {
    return denial('UNAVAILABLE');
  }
  const { earned, assessedMax, items } = summarize(db, student, course.id);
  const settings = store.read(['Settings']).Settings;
  const final = settings[0];
  if (settings.length !== 1 || !isOpen(final) || final.version !== initial.version) return denial('PORTAL_CLOSED');
  return success({
    student: { id: studentId, number: student.number, classroom: classroom.name },
    course: { schoolName: initial.schoolName, title: course.title, term: course.term, academicYear: course.academicYear, semesterMax: course.semesterMax },
    result: { earned, assessedMax, items: items.map(({ title, category, rawScore, rawMax, status }) =>
      ({ title, category, rawScore, rawMax, status })) },
  });
}

export function createApplication({ store, auth, now = Date.now, transportOnly = false }) {
  return request => {
    if (!isObject(request) || request.version !== 1 || typeof request.action !== 'string' ||
        !Object.keys(request).every(key => ['version', 'action', 'payload', 'token'].includes(key)) ||
        !isObject(request.payload)) return denial('INVALID_REQUEST');
    const { action, payload, token } = request;
    try {
      if (action === 'app.info') return exact(payload, [])
        ? success({ apiVersion: 1, transportOnly }) : denial('INVALID_PAYLOAD');
      if (transportOnly) return denial('TRANSPORT_ONLY');
      if (action === 'student.lookup') {
        return exact(payload, ['studentId']) ? publicLookup(store, payload.studentId) : denial('INVALID_PAYLOAD');
      }
      if (action === 'admin.login') {
        if (!exact(payload, ['password']) || typeof payload.password !== 'string' ||
            !payload.password.length || payload.password.length > 128) return denial('INVALID_PAYLOAD');
        const result = auth.login(payload.password);
        return result.error ? denial(result.error) : success(result);
      }
      if (!auth.valid(token)) return denial('UNAUTHORIZED');
      if (action === 'admin.session' && exact(payload, [])) return success({ active: true });
      if (action === 'admin.logout' && exact(payload, [])) {
        auth.logout();
        return success({ active: false });
      }
      if (action === 'backup.preview' && exact(payload, ['file'])) {
        return validBackup(payload.file) ? success({ counts: Object.fromEntries(backupTabs.map(tab =>
          [tab, payload.file.data[tab].length])) }) : denial('INVALID_BACKUP');
      }
      if (Object.hasOwn(mutationFields, action)) {
        if (!exact(payload, [...mutationFields[action], 'operationId', 'revision']) ||
            !operationId(payload.operationId) || !version(payload.revision)) return denial('INVALID_PAYLOAD');
        const before = store.read(tabs);
        const db = { ...before, Settings: before.Settings.map(gate => ({ ...gate })) };
        const gate = db.Settings[0];
        if (db.Settings.length !== 1 || !validGate(gate) || gate.restoring) return denial('INVALID_STATE');
        const fingerprint = checksum([action, payload]);
        const prior = find(db, 'AuditLogs', payload.operationId);
        if (prior) return prior.fingerprint === fingerprint
          ? success({ ...prior.result, reconciled: true }) : denial('DUPLICATE_OPERATION');
        if (payload.revision !== gate.version || !version(gate.version + 1)) return denial('VERSION_CONFLICT');
        const result = applyMutation(action, db, gate, payload, now);
        if (typeof result === 'string') return denial(result);
        gate.version++;
        result.revision = gate.version;
        db.AuditLogs = [...db.AuditLogs, { id: payload.operationId, action, fingerprint, result, at: now() }];
        store.commit(before, db);
        return success({ ...result, reconciled: false });
      }
      if (action === 'admin.data' && exact(payload, [])) {
        const db = store.read(tabs.filter(tab => tab !== 'AuditLogs'));
        return success({ ...db, Students: db.Students.map(student => ({ ...student,
          confirmation: student.confirmation ? gradeFor(db, student).confirmed : null,
        })) });
      }
      if (action === 'backup.download' && exact(payload, [])) return success(backup(store.read(backupTabs)));
      if (action === 'audit.list' && exact(payload, [])) return success({ entries: store.read(['AuditLogs']).AuditLogs
        .slice(-100).reverse().map(({ action, at }) => ({ action, at })) });
      if (['reports.get', 'exports.data'].includes(action) && exact(payload,
        action === 'reports.get' ? ['courseId', 'classroomId'] : ['courseId', 'classroomId', 'fields'])) {
        if (![payload.courseId, payload.classroomId].every(id => id === '' || identifier(id))) return denial('INVALID_PAYLOAD');
        if (action === 'exports.data' && (!Array.isArray(payload.fields) || !payload.fields.length ||
          payload.fields.length > 120 ||
          new Set(payload.fields).size !== payload.fields.length)) return denial('INVALID_PAYLOAD');
        const db = store.read(['Courses', 'Classrooms', 'Students', 'Chapters', 'Assessments', 'Scores', 'GradingPolicy']);
        if (action === 'exports.data' && !payload.fields.every(field => isExportField(field, db))) return denial('INVALID_PAYLOAD');
        const rows = scopedStudents(db, payload).map(student => {
          const { summary, evaluation, confirmed } = gradeFor(db, student);
          return { id: student.id, number: student.number, fullName: student.fullName,
            classroom: find(db, 'Classrooms', student.classroomId).name,
            earned: summary.earned, assessedMax: summary.assessedMax, grade: confirmed?.grade ?? null,
            proposedGrade: evaluation?.grade ?? null,
            statuses: Object.fromEntries(summary.items.map(item => [item.id, item.status])),
            items: summary.items };
        });
        if (action === 'reports.get') return success({ rows });
        return success({ fields: payload.fields, rows: rows.map(row => payload.fields.map(field => {
          if (Object.hasOwn(row, field)) return row[field];
          const [type, id] = field.split(':');
          if (type === 'chapter') {
            const cells = row.items.filter(item => item.chapterId === id && item.status === 'graded');
            return cells.length ? cells.reduce((sum, item) => sum + item.weightedScore, 0) : null;
          }
          const item = row.items.find(entry => entry.id === id);
          return item?.[{ raw: 'rawScore', weighted: 'weightedScore', status: 'status' }[type]] ?? null;
        })) });
      }
      return denial('UNKNOWN_ACTION');
    } catch {
      return denial('UNAVAILABLE');
    }
  };
}
