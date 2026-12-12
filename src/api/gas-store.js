// GAS store adapter. The ported services were written against a per-course document store
// (list/get methods plus `runTransaction(fn)` with tx.getX/tx.setX). This adapter keeps that
// interface: reads come from the `admin.data` cache and writes collected in a transaction become
// GAS mutations (records.save, scores.save, roster.import, enrollments.set, assessments.scale ...).
// The server re-validates every write against the row versions, so a stale cache fails closed with
// VERSION_CONFLICT and the cache reloads.
import { ApiError, call, mutate } from './client.js';
import * as cache from './store.js';

export const TEACHER_UID = 'gas-teacher';
const MAX_SCORE_ENTRIES = 4000;

const clone = value => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
const sameJson = (left, right) => JSON.stringify(left) === JSON.stringify(right);
export const enrollmentOf = (student, courseId) => student?.enrollments?.find(entry => entry.courseId === courseId) ?? null;

// ---------- row mapping (GAS row -> shape the ported services expect) ----------

function toInt(value) {
  const number = Number(value);
  return Number.isInteger(number) ? number : value;
}

export function mapCourse(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    subjectCode: row.subjectCode,
    academicYear: toInt(row.academicYear),
    term: toInt(row.term),
    teacherUid: TEACHER_UID,
    semesterMax: row.semesterMax,
    status: row.active ? 'active' : 'archived',
    structureVersion: row.version,
    version: row.version,
  };
}

function sortedClassrooms() {
  return [...cache.rows('Classrooms')].sort((a, b) => a.name.localeCompare(b.name, 'th', { numeric: true }) ||
    a.id.localeCompare(b.id));
}

function mapClassroom(row, index) {
  return { id: row.id, name: row.name, sortOrder: index, active: row.active, version: row.version };
}

export function mapStudent(student, enrollment) {
  return {
    id: student.id,
    studentId: student.id,
    fullName: student.fullName,
    classroomId: student.classroomId,
    number: student.number,
    boundUid: null,
    active: Boolean(student.active && enrollment?.active),
    schoolActive: student.active,
    enrollmentActive: Boolean(enrollment?.active),
    enrollmentCount: student.enrollments.length,
    version: student.version,
  };
}

function mapChapter(row) {
  return { id: row.id, courseId: row.courseId, title: row.title, sortOrder: row.sortOrder, active: row.active,
    version: row.version };
}

function mapAssessment(row) {
  return { id: row.id, courseId: row.courseId, chapterId: row.chapterId, title: row.title, category: row.category,
    rawMax: row.rawMax, weightedMax: row.weightedMax, sortOrder: row.sortOrder, active: row.active,
    version: row.version };
}

function mapPolicy(row) {
  if (!row) return null;
  return { policyVersion: row.version, version: row.version, bands: clone(row.bands), rounding: row.rounding,
    missingPolicy: row.missingPolicy, exemptPolicy: row.exemptPolicy, confirmed: row.confirmed };
}

function mapPreset(row) {
  return { id: row.id, name: row.name, ownerUid: TEACHER_UID, columns: clone(row.columns), format: row.format,
    splitRooms: row.splitRooms, source: 'draft', version: row.version };
}

// ---------- score drafts (per student, synthesized from the Scores tab) ----------

let scoreIndexSource = null;
let scoreIndex = new Map();
function scoresByStudent() {
  const rows = cache.rows('Scores');
  if (rows !== scoreIndexSource) {
    scoreIndex = new Map();
    for (const row of rows) {
      if (!scoreIndex.has(row.studentId)) scoreIndex.set(row.studentId, new Map());
      scoreIndex.get(row.studentId).set(row.assessmentId, row);
    }
    scoreIndexSource = rows;
  }
  return scoreIndex;
}

function courseAssessmentIds(courseId) {
  return new Set(cache.rows('Assessments').filter(row => row.courseId === courseId).map(row => row.id));
}

function buildDraft(student, courseId, assessmentIds = courseAssessmentIds(courseId)) {
  const cells = scoresByStudent().get(student.id) ?? new Map();
  const scores = {};
  let version = 0;
  for (const [assessmentId, cell] of cells) {
    if (!assessmentIds.has(assessmentId)) continue;
    version += cell.version;
    scores[assessmentId] = cell.privateNote
      ? { rawScore: cell.rawScore, status: cell.status, privateNote: cell.privateNote }
      : { rawScore: cell.rawScore, status: cell.status };
  }
  const confirmation = enrollmentOf(student, courseId)?.confirmation ?? null;
  return {
    id: student.id,
    studentId: student.id,
    classroomId: student.classroomId,
    scores,
    version,
    updatedBy: TEACHER_UID,
    gradeConfirmation: confirmation
      ? { finalGrade: confirmation.grade, effectiveScore: confirmation.effectiveScore, confirmedAt: confirmation.at }
      : null,
  };
}

function enrolledStudents(courseId) {
  return cache.rows('Students').filter(student => enrollmentOf(student, courseId));
}

/** Diff a draft against the cached cells and return the `scores.save` entries it needs. */
function draftEntries(courseId, studentId, scores) {
  const cells = scoresByStudent().get(studentId) ?? new Map();
  const assessmentIds = courseAssessmentIds(courseId);
  const entries = [];
  for (const [assessmentId, entry] of Object.entries(scores ?? {})) {
    if (!assessmentIds.has(assessmentId)) continue;
    const status = entry?.status ?? 'pending';
    const rawScore = status === 'graded' ? entry.rawScore : null;
    const privateNote = typeof entry?.privateNote === 'string' ? entry.privateNote : '';
    const cell = cells.get(assessmentId);
    if (cell) {
      if (cell.status === status && cell.rawScore === rawScore && cell.privateNote === privateNote) continue;
    } else if (status === 'pending' && privateNote === '') {
      continue;
    }
    entries.push({ studentId, assessmentId, status, rawScore, privateNote, expectedVersion: cell?.version ?? 0 });
  }
  return entries;
}

// ---------- local application of confirmed mutations ----------

function clearConfirmations(predicate) {
  const changed = [];
  for (const student of cache.rows('Students')) {
    if (!student.enrollments.some(entry => entry.confirmation && predicate(student, entry))) continue;
    changed.push({ ...student, enrollments: student.enrollments.map(entry =>
      entry.confirmation && predicate(student, entry) ? { ...entry, confirmation: null } : entry) });
  }
  cache.replaceRows('Students', changed);
}

function applyRecord(tab, id, fields, expectedVersion) {
  const previous = cache.find(tab, id);
  const row = { id, ...clone(fields), version: expectedVersion + 1 };
  if (tab === 'Students') row.enrollments = previous?.enrollments ?? [];
  cache.upsert(tab, row);
  const courseId = tab === 'Courses' || tab === 'GradingPolicy' ? id : tab === 'Assessments' ? fields.courseId : null;
  if (courseId) clearConfirmations((_, entry) => entry.courseId === courseId);
}

function applyScores(entries) {
  const assessments = new Map(cache.rows('Assessments').map(row => [row.id, row.courseId]));
  cache.replaceRows('Scores', entries.map(({ expectedVersion, ...fields }) => ({
    id: fields.studentId + ':' + fields.assessmentId, ...fields, version: expectedVersion + 1,
  })));
  const touched = new Set(entries.map(entry => entry.studentId + '\n' + assessments.get(entry.assessmentId)));
  clearConfirmations((student, entry) => touched.has(student.id + '\n' + entry.courseId));
}

function updateEnrollment(student, courseId, update) {
  return { ...student, enrollments: update(student.enrollments), version: student.version + 1 };
}

function applyEnrollments(courseId, studentIds, mode) {
  const changed = [];
  let removedScores = null;
  const courseAssessments = courseAssessmentIds(courseId);
  for (const id of studentIds) {
    const student = cache.find('Students', id);
    const current = enrollmentOf(student, courseId);
    if (!student) continue;
    if (mode === 'enroll') {
      if (current?.active) continue;
      changed.push(updateEnrollment(student, courseId, list => current
        ? list.map(entry => entry.courseId === courseId ? { ...entry, active: true } : entry)
        : [...list, { courseId, active: true, confirmation: null }]));
    } else if (mode === 'deactivate') {
      if (!current?.active) continue;
      changed.push(updateEnrollment(student, courseId, list =>
        list.map(entry => entry.courseId === courseId ? { ...entry, active: false } : entry)));
    } else if (current) {
      removedScores ??= new Set();
      removedScores.add(id);
      changed.push(updateEnrollment(student, courseId, list => list.filter(entry => entry.courseId !== courseId)));
    }
  }
  cache.replaceRows('Students', changed);
  if (removedScores) {
    for (const row of cache.rows('Scores').filter(score => removedScores.has(score.studentId) &&
      courseAssessments.has(score.assessmentId))) cache.remove('Scores', row.id);
  }
}

function applyRoster(courseId, rows) {
  const changed = [];
  for (const row of rows) {
    const existing = cache.find('Students', row.id);
    if (!existing) {
      changed.push({ id: row.id, classroomId: row.classroomId, number: row.number, fullName: row.fullName,
        active: true, version: 1, enrollments: [{ courseId, active: true, confirmation: null }] });
      continue;
    }
    const current = enrollmentOf(existing, courseId);
    if (current?.active) continue;
    changed.push(updateEnrollment(existing, courseId, list => current
      ? list.map(entry => entry.courseId === courseId ? { ...entry, active: true } : entry)
      : [...list, { courseId, active: true, confirmation: null }]));
  }
  cache.replaceRows('Students', changed);
}

async function run(action, fields, applyLocal) {
  await cache.ensureLoaded();
  const result = await mutate(action, fields);
  cache.updateSettings({ version: result.revision });
  if (applyLocal) applyLocal(result);
  else await cache.ensureLoaded({ force: true });
  return result;
}

// ---------- mutation helpers used by services and pages ----------

export const gas = Object.freeze({
  saveRecord(tab, id, fields) {
    const expectedVersion = cache.find(tab, id)?.version ?? 0;
    return run('records.save', { tab, id, fields, expectedVersion },
      () => applyRecord(tab, id, fields, expectedVersion));
  },
  deletePreset(id) {
    const existing = cache.find('ExportPresets', id);
    if (!existing) throw new ApiError('NOT_FOUND');
    return run('records.delete', { tab: 'ExportPresets', id, expectedVersion: existing.version },
      () => cache.remove('ExportPresets', id));
  },
  async saveScores(entries) {
    let affected = 0;
    for (let start = 0; start < entries.length; start += MAX_SCORE_ENTRIES) {
      const chunk = entries.slice(start, start + MAX_SCORE_ENTRIES);
      const result = await run('scores.save', { entries: chunk, pendingOnly: false, confirmed: true },
        () => applyScores(chunk));
      affected += result.affected;
    }
    return { affected };
  },
  scaleAssessment(id, fields) {
    const expectedVersion = cache.find('Assessments', id)?.version ?? 0;
    return run('assessments.scale', { id, fields, expectedVersion, confirmed: true });
  },
  importRoster(courseId, rows) {
    return run('roster.import', { courseId, rows }, () => applyRoster(courseId, rows));
  },
  setEnrollments(courseId, studentIds, mode) {
    return run('enrollments.set', { courseId, studentIds, mode }, () => applyEnrollments(courseId, studentIds, mode));
  },
  confirmGrades(courseId, studentIds, confirmed) {
    return run('grades.confirm', { courseId, studentIds, confirmed });
  },
  cloneCourse(sourceCourseId, courseId, fields) {
    return run('course.clone', { sourceCourseId, courseId, fields });
  },
  setPortal(enabled) {
    return run('portal.set', { enabled }, () => cache.updateSettings({ portalEnabled: enabled }));
  },
  saveSchoolName(schoolName) {
    return run('settings.save', { schoolName }, () => cache.updateSettings({ schoolName }));
  },
  restoreBackup(file) {
    return run('backup.restore', { file, confirmed: true });
  },
});

// ---------- write translation for runTransaction ----------

function courseFields(data) {
  return {
    subjectCode: String(data.subjectCode ?? '').trim(),
    title: String(data.title ?? '').trim(),
    term: String(data.term ?? '').trim(),
    academicYear: String(data.academicYear ?? '').trim(),
    semesterMax: data.semesterMax,
    active: data.status !== 'archived',
  };
}

function rowFields(row, fields) {
  return Object.fromEntries(Object.keys(fields).map(key => [key, row?.[key]]));
}

async function saveIfChanged(tab, id, fields) {
  const existing = cache.find(tab, id);
  if (existing && sameJson(rowFields(existing, fields), fields)) return;
  await gas.saveRecord(tab, id, fields);
}

async function commitStudent(courseId, id, data) {
  const existing = cache.find('Students', id);
  const row = { id, classroomId: data.classroomId, number: data.number, fullName: data.fullName };
  if (!existing) {
    await gas.importRoster(courseId, [row]);
    return;
  }
  const enrollment = enrollmentOf(existing, courseId);
  if (!enrollment) {
    if (!existing.active || existing.classroomId !== row.classroomId || existing.number !== row.number ||
        existing.fullName !== row.fullName) throw new ApiError('ROSTER_CONFLICT');
    await gas.importRoster(courseId, [row]);
    return;
  }
  const wantActive = data.active !== false;
  await saveIfChanged('Students', id, { classroomId: row.classroomId, number: row.number, fullName: row.fullName,
    active: existing.active || wantActive });
  if (wantActive && !enrollment.active) await gas.setEnrollments(courseId, [id], 'enroll');
  if (!wantActive && enrollment.active) await gas.setEnrollments(courseId, [id], 'deactivate');
}

async function commitAssessment(courseId, id, data) {
  const fields = { courseId, chapterId: data.chapterId ?? null, title: data.title, category: data.category,
    rawMax: data.rawMax, weightedMax: data.weightedMax, sortOrder: data.sortOrder, active: data.active };
  const existing = cache.find('Assessments', id);
  if (existing && sameJson(rowFields(existing, fields), fields)) return;
  const scaled = existing && (existing.rawMax !== fields.rawMax || existing.weightedMax !== fields.weightedMax);
  if (scaled && cache.rows('Scores').some(row => row.assessmentId === id)) {
    await gas.scaleAssessment(id, fields);
    return;
  }
  await gas.saveRecord('Assessments', id, fields);
}

async function commitWrites(writes) {
  const scoreEntries = [];
  const ordered = [];
  for (const write of writes) {
    if (write.kind === 'draft') {
      if (!scoreEntries.length) ordered.push({ kind: 'scores' });
      scoreEntries.push(...write.entries);
    } else {
      ordered.push(write);
    }
  }
  for (const write of ordered) {
    switch (write.kind) {
      case 'scores':
        if (scoreEntries.length) await gas.saveScores(scoreEntries);
        break;
      case 'course':
        await saveIfChanged('Courses', write.id, courseFields(write.data));
        break;
      case 'classroom':
        await saveIfChanged('Classrooms', write.id, { name: write.data.name, active: write.data.active !== false });
        break;
      case 'student':
        await commitStudent(write.courseId, write.id, write.data);
        break;
      case 'chapter':
        await saveIfChanged('Chapters', write.id, { courseId: write.courseId, title: write.data.title,
          sortOrder: write.data.sortOrder, active: write.data.active });
        break;
      case 'assessment':
        await commitAssessment(write.courseId, write.id, write.data);
        break;
      case 'policy':
        // Always written: the services return policyVersion + 1 and the page sends it back next time.
        await gas.saveRecord('GradingPolicy', write.courseId, {
          rounding: write.data.rounding, missingPolicy: write.data.missingPolicy, exemptPolicy: write.data.exemptPolicy,
          bands: (write.data.bands ?? []).map(band => ({ grade: band.grade, minScore: band.minScore })),
          confirmed: write.data.confirmed === true,
        });
        break;
      case 'preset':
        await saveIfChanged('ExportPresets', write.id, { courseId: write.courseId, name: write.data.name,
          format: write.data.format, splitRooms: Boolean(write.data.splitRooms),
          columns: write.data.columns.map(column => ({ fieldId: column.fieldId, variant: column.variant ?? '',
            label: column.label ?? '' })) });
        break;
      case 'deletePreset':
        await gas.deletePreset(write.id);
        break;
    }
  }
}

// ---------- the storeClient ----------

export function createGasStoreClient() {
  const ready = () => cache.ensureLoaded();

  async function getCourse(courseId) {
    await ready();
    return mapCourse(cache.find('Courses', courseId));
  }
  async function listClassrooms() {
    await ready();
    return sortedClassrooms().map(mapClassroom);
  }
  async function getClassroom(_courseId, classroomId) {
    await ready();
    const index = sortedClassrooms().findIndex(row => row.id === classroomId);
    return index === -1 ? null : mapClassroom(sortedClassrooms()[index], index);
  }
  async function listStudents(courseId, { classroomId = null } = {}) {
    await ready();
    return enrolledStudents(courseId).filter(student => !classroomId || student.classroomId === classroomId)
      .map(student => mapStudent(student, enrollmentOf(student, courseId)));
  }
  async function getStudent(courseId, studentId) {
    await ready();
    const student = cache.find('Students', studentId);
    const enrollment = enrollmentOf(student, courseId);
    return enrollment ? mapStudent(student, enrollment) : null;
  }
  async function listChapters(courseId) {
    await ready();
    return cache.rows('Chapters').filter(row => row.courseId === courseId).map(mapChapter);
  }
  async function listAssessments(courseId) {
    await ready();
    return cache.rows('Assessments').filter(row => row.courseId === courseId).map(mapAssessment);
  }
  async function getGradingPolicy(courseId) {
    await ready();
    return mapPolicy(cache.find('GradingPolicy', courseId));
  }
  async function listScoreDrafts(courseId, { classroomId = null } = {}) {
    await ready();
    const assessmentIds = courseAssessmentIds(courseId);
    return enrolledStudents(courseId).filter(student => !classroomId || student.classroomId === classroomId)
      .map(student => buildDraft(student, courseId, assessmentIds));
  }
  async function getScoreDraft(courseId, studentId) {
    await ready();
    const student = cache.find('Students', studentId);
    return enrollmentOf(student, courseId) ? buildDraft(student, courseId) : null;
  }
  async function listExportPresets(courseId) {
    await ready();
    return cache.rows('ExportPresets').filter(row => row.courseId === courseId).map(mapPreset);
  }

  async function runTransaction(fn) {
    await ready();
    const writes = [];
    const tx = {
      getCourse,
      setCourse: (courseId, data) => writes.push({ kind: 'course', id: courseId, data: clone(data) }),
      getClassroom,
      setClassroom: (_courseId, id, data) => writes.push({ kind: 'classroom', id, data: clone(data) }),
      getStudent,
      setStudent: (courseId, id, data) => writes.push({ kind: 'student', courseId, id, data: clone(data) }),
      async getChapter(courseId, id) {
        const row = cache.find('Chapters', id);
        return row?.courseId === courseId ? mapChapter(row) : null;
      },
      setChapter: (courseId, id, data) => writes.push({ kind: 'chapter', courseId, id, data: clone(data) }),
      async getAssessment(courseId, id) {
        const row = cache.find('Assessments', id);
        return row?.courseId === courseId ? mapAssessment(row) : null;
      },
      setAssessment: (courseId, id, data) => writes.push({ kind: 'assessment', courseId, id, data: clone(data) }),
      getGradingPolicy,
      setGradingPolicy: (courseId, data) => writes.push({ kind: 'policy', courseId, data: clone(data) }),
      getScoreDraft,
      /** Queues the changed cells and returns the draft as it will read back after the save. */
      setScoreDraft(courseId, studentId, data) {
        const student = cache.find('Students', studentId);
        const previous = student ? buildDraft(student, courseId) : null;
        const entries = draftEntries(courseId, studentId, data.scores);
        writes.push({ kind: 'draft', entries });
        return { ...data, version: (previous?.version ?? 0) + entries.length,
          gradeConfirmation: entries.length ? null : previous?.gradeConfirmation ?? null };
      },
      async getExportPreset(courseId, id) {
        const row = cache.find('ExportPresets', id);
        return row?.courseId === courseId ? mapPreset(row) : null;
      },
      setExportPreset: (courseId, id, data) => writes.push({ kind: 'preset', courseId, id, data: clone(data) }),
      deleteExportPreset: (_courseId, id) => writes.push({ kind: 'deletePreset', id }),
      createAuditLog() {
        // The server writes an audit receipt for every mutation.
      },
    };
    const result = await fn(tx);
    await commitWrites(writes);
    return result;
  }

  return {
    getCourse,
    listClassrooms,
    listStudents,
    listStudentsByClassroom: (courseId, classroomId) => listStudents(courseId, { classroomId }),
    listChapters,
    listAssessments,
    getGradingPolicy,
    listScoreDrafts,
    listScoreDraftsByClassroom: (courseId, classroomId) => listScoreDrafts(courseId, { classroomId }),
    listExportPresets,
    async listAuditLogs() {
      const { entries } = await call('audit.list', {});
      return { entries, nextCursor: null };
    },
    async createAuditLog() {
      // Exports and downloads run in the browser; the server log records data changes only.
    },
    // Publishing was removed (OD03): scores are live once saved and the Portal switch controls access.
    listPublishedScores: async () => [],
    getPublishedStructure: async () => null,
    listPublicScores: async () => [],
    listEnrollments: async () => [],
    runTransaction,
  };
}

let shared = null;
export function getGasStoreClient() {
  shared ??= createGasStoreClient();
  return shared;
}
