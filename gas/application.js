import { sha256 } from '@noble/hashes/sha2.js';
import { recentReceipts, tabs } from './database.js';
import {
  calculateGrade, editable, enrollmentOf, entityData, exact, find, hasOwn, identifier, isExportField,
  isObject, maxEnrollments, scoreKey, studentIdentifier, summarize, validEnrollments, validEntity, validGate,
  validScore, version,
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
const uniqueList = (value, max) => Array.isArray(value) && value.length > 0 && value.length <= max &&
  new Set(value).size === value.length;
const bySort = (left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id);

export const maxScoreEntries = 4000;
export const maxRosterRows = 150;
export const maxGradeBatch = 150;
export const maxEnrollmentBatch = 200;

const gradeFor = (db, student, courseId) => {
  const course = find(db, 'Courses', courseId);
  const policy = find(db, 'GradingPolicy', courseId);
  const summary = summarize(db, student, courseId);
  const evaluation = course ? calculateGrade(summary, course, policy) : null;
  const fingerprint = checksum([course, policy, summary.items]);
  const confirmation = enrollmentOf(student, courseId)?.confirmation;
  return { course, summary, evaluation, fingerprint,
    confirmed: confirmation?.fingerprint === fingerprint ? confirmation : null };
};
const withEnrollments = (student, update) => ({ ...student, enrollments: update(student.enrollments), version: student.version + 1 });
const sameScope = (db, tab, existing, fields) => {
  if (tab === 'Chapters' && existing.courseId !== fields.courseId) {
    return !db.Assessments.some(assessment => assessment.chapterId === existing.id);
  }
  if (tab === 'Assessments' && (existing.courseId !== fields.courseId || existing.rawMax !== fields.rawMax ||
      existing.weightedMax !== fields.weightedMax)) {
    return !db.Scores.some(score => score.assessmentId === existing.id);
  }
  return true;
};

const backupFormat = 'academic-score-system-gas';
const backupSchema = 2;
const backupTabs = tabs.filter(tab => tab !== 'AuditLogs');
function backup(db) {
  const data = Object.fromEntries(backupTabs.map(tab => [tab, db[tab]]));
  return { format: backupFormat, schemaVersion: backupSchema, data, checksum: checksum(data) };
}

function validBackup(file) {
  if (!exact(file, ['format', 'schemaVersion', 'data', 'checksum']) ||
      file.format !== backupFormat || file.schemaVersion !== backupSchema ||
      !exact(file.data, backupTabs) || checksum(file.data) !== file.checksum) return false;
  const db = file.data;
  if (!backupTabs.every(tab => Array.isArray(db[tab]) &&
      db[tab].every(row => isObject(row) && typeof row.id === 'string' && version(row.version)) &&
      new Set(db[tab].map(row => row.id)).size === db[tab].length)) return false;
  return db.Settings.length === 1 && exact(db.Settings[0], ['id', 'schoolName', 'portalEnabled', 'restoring', 'version']) &&
    validGate(db.Settings[0]) &&
    editable.every(tab => db[tab].every(row => validEntity(tab, row.id, entityData(tab, row), db) &&
      exact(row, ['id', 'version', ...Object.keys(entityData(tab, row)), ...(tab === 'Students' ? ['enrollments'] : [])]) &&
      (tab !== 'Students' || validEnrollments(row.enrollments, db)))) &&
    db.Scores.every(row => exact(row, ['id', 'studentId', 'assessmentId', 'status', 'rawScore', 'privateNote', 'version']) &&
      validScore(db, row));
}

function courseStudents(db, courseId, classroomId) {
  return db.Students.filter(student => student.active && enrollmentOf(student, courseId)?.active &&
    (!classroomId || student.classroomId === classroomId));
}

const mutationFields = {
  'settings.save': ['schoolName'], 'portal.set': ['enabled'],
  'records.save': ['tab', 'id', 'fields', 'expectedVersion'],
  'records.delete': ['tab', 'id', 'expectedVersion'],
  'roster.import': ['courseId', 'rows'],
  'enrollments.set': ['courseId', 'studentIds', 'mode'],
  'scores.save': ['entries', 'pendingOnly', 'confirmed'],
  'grades.confirm': ['courseId', 'studentIds', 'confirmed'],
  'assessments.scale': ['id', 'fields', 'expectedVersion', 'confirmed'],
  'course.clone': ['sourceCourseId', 'courseId', 'fields'],
  'backup.restore': ['file', 'confirmed'],
};

// Each action reads only the tabs it validates or changes (B9). Settings is always read for the revision gate.
const recordTabs = {
  Courses: ['Courses'],
  Classrooms: ['Classrooms'],
  Students: ['Classrooms', 'Students'],
  Chapters: ['Courses', 'Chapters', 'Assessments'],
  Assessments: ['Courses', 'Chapters', 'Assessments', 'Scores'],
  GradingPolicy: ['Courses', 'GradingPolicy'],
  ExportPresets: ['Courses', 'ExportPresets'],
};
const gradeTabs = ['Courses', 'Students', 'Assessments', 'Scores', 'GradingPolicy'];
function mutationTabs(action, payload) {
  switch (action) {
    case 'records.save': return hasOwn(recordTabs, payload.tab) ? recordTabs[payload.tab] : [];
    case 'records.delete': return ['ExportPresets'];
    case 'roster.import': return ['Courses', 'Classrooms', 'Students'];
    case 'enrollments.set': return ['Courses', 'Students', 'Assessments', 'Scores'];
    case 'scores.save': case 'grades.confirm': return gradeTabs;
    case 'assessments.scale': return ['Courses', 'Chapters', 'Assessments', 'Scores', 'GradingPolicy'];
    case 'course.clone': return ['Courses', 'Chapters', 'Assessments', 'GradingPolicy'];
    case 'backup.restore': return backupTabs;
    default: return [];
  }
}

function editRecord(db, gate, tab, id, fields, expectedVersion) {
  if (!validEntity(tab, id, fields, db) || !version(expectedVersion)) return 'INVALID_PAYLOAD';
  const previous = find(db, tab, id);
  if (previous && expectedVersion === 0) return 'DUPLICATE_ID';
  if ((previous?.version ?? 0) !== expectedVersion) return 'VERSION_CONFLICT';
  if (previous && !sameScope(db, tab, previous, fields)) return 'SCOPE_CONFLICT';
  if (tab === 'Students' && previous?.active === false && fields.active && gate.portalEnabled) {
    return 'PORTAL_MUST_BE_OFF';
  }
  const row = { id, ...fields, version: expectedVersion + 1 };
  if (tab === 'Students') row.enrollments = previous?.enrollments ?? [];
  db[tab] = replace(db[tab], row);
  return null;
}

function saveScores(db, payload) {
  if (typeof payload.pendingOnly !== 'boolean' || typeof payload.confirmed !== 'boolean' ||
      !Array.isArray(payload.entries) || !payload.entries.length || payload.entries.length > maxScoreEntries) {
    return 'INVALID_PAYLOAD';
  }
  if (!payload.pendingOnly && !payload.confirmed) return 'CONFIRMATION_REQUIRED';
  const existing = new Map(db.Scores.map(row => [row.id, row]));
  const writes = new Map();
  const seen = new Set();
  const touched = new Set();
  for (const row of payload.entries) {
    if (!exact(row, ['studentId', 'assessmentId', 'status', 'rawScore', 'privateNote', 'expectedVersion']) ||
        !version(row.expectedVersion)) return 'INVALID_PAYLOAD';
    const { expectedVersion, ...fields } = row;
    const id = scoreKey(row.studentId, row.assessmentId);
    const next = { id, ...fields, version: expectedVersion + 1 };
    const student = find(db, 'Students', row.studentId);
    const assessment = find(db, 'Assessments', row.assessmentId);
    if (seen.has(id) || !validScore(db, next) || !student?.active || !assessment?.active ||
        !enrollmentOf(student, assessment.courseId)?.active) return 'INVALID_PAYLOAD';
    seen.add(id);
    const prior = existing.get(id);
    if (payload.pendingOnly && prior && prior.status !== 'pending') continue;
    if ((prior?.version ?? 0) !== expectedVersion) return 'VERSION_CONFLICT';
    writes.set(id, next);
    touched.add(row.studentId + '\n' + assessment.courseId);
  }
  db.Scores = [...db.Scores.map(row => writes.get(row.id) ?? row),
    ...[...writes.values()].filter(row => !existing.has(row.id))];
  db.Students = db.Students.map(student => student.enrollments.some(entry => entry.confirmation &&
    touched.has(student.id + '\n' + entry.courseId))
    ? withEnrollments(student, list => list.map(entry => touched.has(student.id + '\n' + entry.courseId)
      ? { ...entry, confirmation: null } : entry))
    : student);
  return { affected: writes.size, skipped: seen.size - writes.size };
}

function importRoster(db, gate, { courseId, rows }) {
  if (!find(db, 'Courses', courseId) || !Array.isArray(rows) || !rows.length || rows.length > maxRosterRows) {
    return 'INVALID_PAYLOAD';
  }
  const seen = new Set();
  const counts = { created: 0, enrolled: 0, unchanged: 0 };
  for (const row of rows) {
    if (!exact(row, ['id', 'classroomId', 'number', 'fullName']) || seen.has(row.id)) return 'INVALID_PAYLOAD';
    seen.add(row.id);
    const fields = { classroomId: row.classroomId, number: row.number, fullName: row.fullName, active: true };
    if (!validEntity('Students', row.id, fields, db)) return 'INVALID_PAYLOAD';
    const existing = find(db, 'Students', row.id);
    if (!existing) {
      db.Students = [...db.Students, { id: row.id, ...fields, version: 1,
        enrollments: [{ courseId, active: true, confirmation: null }] }];
      counts.created++;
      continue;
    }
    if (!existing.active || existing.classroomId !== row.classroomId || existing.number !== row.number ||
        existing.fullName !== row.fullName) return 'ROSTER_CONFLICT';
    const current = enrollmentOf(existing, courseId);
    if (current?.active) {
      counts.unchanged++;
      continue;
    }
    if (current && gate.portalEnabled) return 'PORTAL_MUST_BE_OFF';
    if (!current && existing.enrollments.length >= maxEnrollments) return 'ENROLLMENT_LIMIT';
    db.Students = replace(db.Students, withEnrollments(existing, list => current
      ? list.map(entry => entry.courseId === courseId ? { ...entry, active: true } : entry)
      : [...list, { courseId, active: true, confirmation: null }]));
    counts.enrolled++;
  }
  return counts;
}

function setEnrollments(db, gate, { courseId, studentIds, mode }) {
  if (!find(db, 'Courses', courseId) || !['enroll', 'deactivate', 'withdraw'].includes(mode) ||
      !uniqueList(studentIds, maxEnrollmentBatch)) return 'INVALID_PAYLOAD';
  const courseAssessments = new Set(db.Assessments.filter(row => row.courseId === courseId).map(row => row.id));
  let affected = 0;
  for (const id of studentIds) {
    const student = find(db, 'Students', id);
    if (!student) return 'INVALID_PAYLOAD';
    const current = enrollmentOf(student, courseId);
    let update;
    if (mode === 'enroll') {
      if (!student.active) return 'INVALID_PAYLOAD';
      if (current?.active) continue;
      if (current && gate.portalEnabled) return 'PORTAL_MUST_BE_OFF';
      if (!current && student.enrollments.length >= maxEnrollments) return 'ENROLLMENT_LIMIT';
      update = list => current
        ? list.map(entry => entry.courseId === courseId ? { ...entry, active: true } : entry)
        : [...list, { courseId, active: true, confirmation: null }];
    } else if (mode === 'deactivate') {
      if (!current) return 'INVALID_PAYLOAD';
      if (!current.active) continue;
      update = list => list.map(entry => entry.courseId === courseId ? { ...entry, active: false } : entry);
    } else {
      if (!current) continue;
      const recorded = db.Scores.filter(row => row.studentId === id && courseAssessments.has(row.assessmentId));
      if (recorded.some(row => row.status !== 'pending' || row.privateNote !== '')) return 'HAS_SCORES';
      if (recorded.length) {
        const removed = new Set(recorded.map(row => row.id));
        db.Scores = db.Scores.filter(row => !removed.has(row.id));
      }
      update = list => list.filter(entry => entry.courseId !== courseId);
    }
    db.Students = replace(db.Students, withEnrollments(student, update));
    affected++;
  }
  return { affected };
}

function confirmGrades(db, { courseId, studentIds, confirmed }, now) {
  if (!find(db, 'Courses', courseId) || typeof confirmed !== 'boolean' || !uniqueList(studentIds, maxGradeBatch)) {
    return 'INVALID_PAYLOAD';
  }
  for (const id of studentIds) {
    const student = find(db, 'Students', id);
    if (!student?.active || !enrollmentOf(student, courseId)?.active) return 'INVALID_PAYLOAD';
    const { evaluation, fingerprint } = gradeFor(db, student, courseId);
    if (confirmed && !evaluation) return 'GRADE_NOT_READY';
    const confirmation = confirmed ? { ...evaluation, fingerprint, at: now() } : null;
    db.Students = replace(db.Students, withEnrollments(student, list =>
      list.map(entry => entry.courseId === courseId ? { ...entry, confirmation } : entry)));
  }
  return { affected: studentIds.length };
}

function cloneCourse(db, gate, { sourceCourseId, courseId, fields }) {
  if (!find(db, 'Courses', sourceCourseId) || typeof courseId !== 'string' || courseId.length > 24) {
    return 'INVALID_PAYLOAD';
  }
  const error = editRecord(db, gate, 'Courses', courseId, fields, 0);
  if (error) return error;
  const chapterIds = new Map();
  const chapters = db.Chapters.filter(row => row.courseId === sourceCourseId).sort(bySort);
  for (const [index, chapter] of chapters.entries()) {
    const id = courseId + '-ch' + (index + 1);
    if (find(db, 'Chapters', id)) return 'DUPLICATE_ID';
    chapterIds.set(chapter.id, id);
    db.Chapters = [...db.Chapters, { ...chapter, id, courseId, version: 1 }];
  }
  const assessments = db.Assessments.filter(row => row.courseId === sourceCourseId && row.active).sort(bySort);
  for (const [index, assessment] of assessments.entries()) {
    const id = courseId + '-as' + (index + 1);
    if (find(db, 'Assessments', id)) return 'DUPLICATE_ID';
    const copy = { ...assessment, id, courseId, chapterId: assessment.chapterId === null ? null : chapterIds.get(assessment.chapterId),
      version: 1 };
    if (!validEntity('Assessments', id, entityData('Assessments', copy), db)) return 'INVALID_PAYLOAD';
    db.Assessments = [...db.Assessments, copy];
  }
  const policy = find(db, 'GradingPolicy', sourceCourseId);
  let policyCopied = false;
  if (policy) {
    for (const confirmed of [policy.confirmed, false]) {
      const copy = { ...policy, id: courseId, confirmed, version: 1 };
      if (validEntity('GradingPolicy', courseId, entityData('GradingPolicy', copy), db)) {
        db.GradingPolicy = [...db.GradingPolicy, copy];
        policyCopied = true;
        break;
      }
    }
  }
  return { id: courseId, chapters: chapters.length, assessments: assessments.length, policyCopied };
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
    case 'records.delete': {
      const { tab, id, expectedVersion } = payload;
      if (tab !== 'ExportPresets' || !identifier(id) || !version(expectedVersion)) return 'INVALID_PAYLOAD';
      const existing = find(db, tab, id);
      if (!existing) return 'NOT_FOUND';
      if (existing.version !== expectedVersion) return 'VERSION_CONFLICT';
      db[tab] = db[tab].filter(row => row.id !== id);
      return { id };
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
    case 'roster.import':
      return importRoster(db, gate, payload);
    case 'enrollments.set':
      return setEnrollments(db, gate, payload);
    case 'scores.save':
      return saveScores(db, payload);
    case 'grades.confirm':
      return confirmGrades(db, payload, now);
    case 'course.clone':
      return cloneCourse(db, gate, payload);
    case 'backup.restore':
      if (payload.confirmed !== true || !validBackup(payload.file)) return 'INVALID_BACKUP';
      for (const tab of backupTabs) {
        if (tab !== 'Settings') db[tab] = payload.file.data[tab].map(row => tab === 'Students'
          ? { ...row, enrollments: row.enrollments.map(entry => ({ ...entry, confirmation: null })) } : row);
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
  if (student?.active !== true || classroom?.active !== true) return denial('NOT_FOUND');
  if (!validEntity('Students', student.id, entityData('Students', student), db) ||
      !validEntity('Classrooms', classroom.id, entityData('Classrooms', classroom), db) ||
      !validEnrollments(student.enrollments, db)) return denial('UNAVAILABLE');
  const courses = student.enrollments.filter(entry => entry.active)
    .map(entry => find(db, 'Courses', entry.courseId)).filter(course => course.active === true)
    .sort((left, right) => left.subjectCode.localeCompare(right.subjectCode) || left.id.localeCompare(right.id));
  if (!courses.length) return denial('NOT_FOUND');
  const courseIds = new Set(courses.map(course => course.id));
  if (!courses.every(course => validEntity('Courses', course.id, entityData('Courses', course), db)) ||
    !db.Assessments.filter(row => row.active && courseIds.has(row.courseId)).every(row =>
      validEntity('Assessments', row.id, entityData('Assessments', row), db)) ||
    !db.Scores.filter(row => row.studentId === studentId).every(row => version(row.version) && validScore(db, row))) {
    return denial('UNAVAILABLE');
  }
  const results = courses.map(course => {
    const { earned, assessedMax, items } = summarize(db, student, course.id);
    // An archived chapter still titles the active assessments it holds, as on the teacher pages.
    const shown = new Set(items.map(item => item.chapterId));
    return {
      subjectCode: course.subjectCode, title: course.title, term: course.term, academicYear: course.academicYear,
      semesterMax: course.semesterMax,
      chapters: db.Chapters.filter(row => row.courseId === course.id && (row.active || shown.has(row.id))).sort(bySort)
        .map(({ id, title }) => ({ id, title })),
      result: { earned, assessedMax, items: items.map(({ title, category, chapterId, rawScore, rawMax, weightedScore,
        weightedMax, status }) => ({ title, category, chapterId, rawScore, rawMax, weightedScore, weightedMax, status })) },
    };
  });
  const settings = store.read(['Settings']).Settings;
  const final = settings[0];
  if (settings.length !== 1 || !isOpen(final) || final.version !== initial.version) return denial('PORTAL_CLOSED');
  return success({
    schoolName: initial.schoolName,
    student: { id: studentId, number: student.number, classroom: classroom.name },
    courses: results,
  });
}

function reportRows(db, payload) {
  return courseStudents(db, payload.courseId, payload.classroomId).map(student => {
    const { summary, evaluation, confirmed } = gradeFor(db, student, payload.courseId);
    return { id: student.id, number: student.number, fullName: student.fullName, classroomId: student.classroomId,
      classroom: find(db, 'Classrooms', student.classroomId)?.name ?? '',
      earned: summary.earned, assessedMax: summary.assessedMax, grade: confirmed?.grade ?? null,
      proposedGrade: evaluation?.grade ?? null, effectiveScore: evaluation?.effectiveScore ?? null,
      statuses: Object.fromEntries(summary.items.map(item => [item.id, item.status])),
      items: summary.items };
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
      if (hasOwn(mutationFields, action)) {
        if (!exact(payload, [...mutationFields[action], 'operationId', 'revision']) ||
            !operationId(payload.operationId) || !version(payload.revision)) return denial('INVALID_PAYLOAD');
        const before = store.read(['Settings', ...mutationTabs(action, payload).filter(tab => tab !== 'Settings')]);
        const db = { ...before, Settings: before.Settings.map(gate => ({ ...gate })) };
        const gate = db.Settings[0];
        if (db.Settings.length !== 1 || !validGate(gate) || gate.restoring) return denial('INVALID_STATE');
        const fingerprint = checksum([action, payload]);
        const prior = store.recent('AuditLogs', recentReceipts).find(row => row.id === payload.operationId);
        if (prior) return prior.fingerprint === fingerprint
          ? success({ ...prior.result, reconciled: true }) : denial('DUPLICATE_OPERATION');
        if (payload.revision !== gate.version || !version(gate.version + 1)) return denial('VERSION_CONFLICT');
        const result = applyMutation(action, db, gate, payload, now);
        if (typeof result === 'string') return denial(result);
        gate.version++;
        result.revision = gate.version;
        store.commit(before, db, { AuditLogs: [{ id: payload.operationId, action, fingerprint, result, at: now() }] });
        return success({ ...result, reconciled: false });
      }
      if (action === 'admin.data' && exact(payload, [])) {
        const db = store.read(backupTabs);
        return success({ ...db, Students: db.Students.map(student => ({ ...student,
          enrollments: student.enrollments.map(entry => ({ ...entry,
            confirmation: entry.confirmation ? gradeFor(db, student, entry.courseId).confirmed : null })),
        })) });
      }
      if (action === 'backup.download' && exact(payload, [])) return success(backup(store.read(backupTabs)));
      if (action === 'audit.list' && exact(payload, [])) return success({ entries: store.recent('AuditLogs', 100)
        .reverse().map(({ action, at }) => ({ action, at })) });
      if (['reports.get', 'exports.data'].includes(action) && exact(payload,
        action === 'reports.get' ? ['courseId', 'classroomId'] : ['courseId', 'classroomId', 'fields'])) {
        if (!identifier(payload.courseId) || !(payload.classroomId === '' || identifier(payload.classroomId))) {
          return denial('INVALID_PAYLOAD');
        }
        if (action === 'exports.data' && !uniqueList(payload.fields, 120)) return denial('INVALID_PAYLOAD');
        const db = store.read(['Courses', 'Classrooms', 'Students', 'Chapters', 'Assessments', 'Scores', 'GradingPolicy']);
        if (!find(db, 'Courses', payload.courseId)) return denial('NOT_FOUND');
        if (action === 'exports.data' && !payload.fields.every(field => isExportField(field, db))) return denial('INVALID_PAYLOAD');
        const rows = reportRows(db, payload);
        if (action === 'reports.get') return success({ rows });
        return success({ fields: payload.fields, rows: rows.map(row => payload.fields.map(field => {
          if (hasOwn(row, field)) return row[field];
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
