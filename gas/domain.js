export const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export const version = value => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
export const identifier = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(value);
export const studentIdentifier = value => typeof value === 'string' && /^\d{1,20}$/.test(value);
const number = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1_000_000;
const label = (value, max = 120) => typeof value === 'string' && value.trim().length > 0 &&
  value.length <= max && !/[\u0000-\u001f\u007f]/.test(value);
const note = value => value === '' || label(value, 500);
const bool = value => typeof value === 'boolean';
export const categories = ['work', 'quiz', 'midterm', 'final'];
export const statuses = ['pending', 'graded', 'missing', 'absent', 'exempt', 'resubmitted'];
export const roundingModes = ['none', 'display_2dp', 'round_half_up_2dp', 'round_half_up_int'];
export const missingPolicies = ['pending_review', 'block_final_grade', 'zero_at_final'];
export const exemptPolicies = ['exclude_max', 'scale_to_semester_max'];
export const exportFormats = ['xlsx', 'csv'];
export const exportFields = ['id', 'number', 'fullName', 'classroom', 'earned', 'assessedMax', 'grade'];
export const isExportField = (field, db) => {
  if (exportFields.includes(field)) return true;
  if (typeof field !== 'string') return false;
  const [type, id, extra] = field.split(':');
  if (extra !== undefined || !identifier(id)) return false;
  if (type === 'chapter') return Boolean(find(db, 'Chapters', id));
  return ['raw', 'weighted', 'status'].includes(type) && Boolean(find(db, 'Assessments', id));
};
const pick = (row, fields) => Object.fromEntries(fields.map(field => [field, row[field]]));
export const find = (db, tab, id) => db[tab].find(row => row.id === id);
export const exact = (value, fields) => isObject(value) && Object.keys(value).length === fields.length &&
  fields.every(field => hasOwn(value, field));

const entityFields = {
  Courses: ['subjectCode', 'title', 'term', 'academicYear', 'semesterMax', 'active'],
  Classrooms: ['name', 'active'],
  Students: ['classroomId', 'number', 'fullName', 'active'],
  Chapters: ['courseId', 'title', 'sortOrder', 'active'],
  Assessments: ['courseId', 'chapterId', 'title', 'category', 'rawMax', 'weightedMax', 'sortOrder', 'active'],
  GradingPolicy: ['rounding', 'missingPolicy', 'exemptPolicy', 'bands', 'confirmed'],
  ExportPresets: ['courseId', 'name', 'format', 'splitRooms', 'columns'],
};
export const editable = Object.keys(entityFields);
const ordered = n => Number.isSafeInteger(n) && n >= 0 && n <= 9999;

function bandsValid(bands, semesterMax, confirmed) {
  return Array.isArray(bands) && bands.length <= 30 &&
    bands.every(band => exact(band, ['grade', 'minScore']) && label(band.grade, 16) &&
      number(band.minScore) && band.minScore <= semesterMax) &&
    new Set(bands.map(band => band.grade)).size === bands.length &&
    new Set(bands.map(band => band.minScore)).size === bands.length &&
    (!confirmed || bands.some(band => band.minScore === 0));
}

export function validEntity(tab, id, fields, db) {
  if (!hasOwn(entityFields, tab) || !exact(fields, entityFields[tab])) return false;
  if (tab === 'Students' ? !studentIdentifier(id) : !identifier(id)) return false;
  if (hasOwn(fields, 'active') && !bool(fields.active)) return false;
  const course = hasOwn(fields, 'courseId') && find(db, 'Courses', fields.courseId);
  switch (tab) {
    case 'Courses':
      return label(fields.subjectCode, 20) && label(fields.title) && label(fields.term, 20) &&
        label(fields.academicYear, 10) && number(fields.semesterMax) && fields.semesterMax > 0;
    case 'Classrooms':
      return label(fields.name);
    case 'Students':
      return Boolean(find(db, 'Classrooms', fields.classroomId)) && ordered(fields.number) &&
        fields.number > 0 && label(fields.fullName);
    case 'Chapters':
      return Boolean(course) && label(fields.title) && ordered(fields.sortOrder);
    case 'Assessments': {
      const chapter = find(db, 'Chapters', fields.chapterId);
      const exam = fields.category === 'midterm' || fields.category === 'final';
      return Boolean(course) && (fields.chapterId === null ? exam : chapter?.courseId === fields.courseId) &&
        label(fields.title) && categories.includes(fields.category) &&
        number(fields.rawMax) && fields.rawMax > 0 && number(fields.weightedMax) && ordered(fields.sortOrder);
    }
    case 'GradingPolicy': {
      const owner = find(db, 'Courses', id);
      return Boolean(owner) && roundingModes.includes(fields.rounding) &&
        missingPolicies.includes(fields.missingPolicy) && exemptPolicies.includes(fields.exemptPolicy) &&
        bool(fields.confirmed) && bandsValid(fields.bands, owner.semesterMax, fields.confirmed);
    }
    case 'ExportPresets':
      return Boolean(course) && label(fields.name, 80) && exportFormats.includes(fields.format) &&
        bool(fields.splitRooms) && (fields.format === 'xlsx' || !fields.splitRooms) &&
        Array.isArray(fields.columns) && fields.columns.length > 0 && fields.columns.length <= 200 &&
        fields.columns.every(column => exact(column, ['fieldId', 'variant', 'label']) && label(column.fieldId, 120) &&
          label(column.variant, 40) && (column.label === '' || label(column.label, 80)));
  }
}

export function entityData(tab, row) {
  return pick(row, entityFields[tab]);
}

export function validGate(row) {
  return row && row.id === 'system' && (row.schoolName === '' || label(row.schoolName)) &&
    bool(row.portalEnabled) && bool(row.restoring) && version(row.version);
}

export const maxEnrollments = 12;
export const enrollmentOf = (student, courseId) => student?.enrollments?.find(entry => entry.courseId === courseId);
export const validConfirmation = value => value === null ||
  (exact(value, ['grade', 'effectiveScore', 'fingerprint', 'at']) && typeof value.grade === 'string' &&
    Number.isFinite(value.effectiveScore) && typeof value.fingerprint === 'string' && Number.isFinite(value.at));
export function validEnrollments(value, db) {
  return Array.isArray(value) && value.length <= maxEnrollments &&
    new Set(value.map(entry => entry?.courseId)).size === value.length &&
    value.every(entry => exact(entry, ['courseId', 'active', 'confirmation']) && bool(entry.active) &&
      Boolean(find(db, 'Courses', entry.courseId)) && validConfirmation(entry.confirmation));
}
export const scoreKey = (studentId, assessmentId) => studentId + ':' + assessmentId;
export function validScore(db, row) {
  const student = find(db, 'Students', row.studentId);
  const assessment = find(db, 'Assessments', row.assessmentId);
  return Boolean(student && assessment) && Boolean(enrollmentOf(student, assessment.courseId)) &&
    row.id === scoreKey(row.studentId, row.assessmentId) && statuses.includes(row.status) &&
    (row.status === 'graded' ? number(row.rawScore) && row.rawScore <= assessment.rawMax : row.rawScore === null) &&
    note(row.privateNote);
}

const scoreIndexes = new WeakMap();
function scoresOf(db, studentId) {
  let index = scoreIndexes.get(db.Scores);
  if (!index) {
    index = new Map();
    for (const row of db.Scores) {
      if (!index.has(row.studentId)) index.set(row.studentId, []);
      index.get(row.studentId).push(row);
    }
    scoreIndexes.set(db.Scores, index);
  }
  return index.get(studentId) ?? [];
}

export function summarize(db, student, courseId) {
  const byAssessment = new Map(scoresOf(db, student.id).map(row => [row.assessmentId, row]));
  const items = db.Assessments.filter(row => row.active && row.courseId === courseId)
    .sort((left, right) => left.sortOrder - right.sortOrder || left.id.localeCompare(right.id))
    .map(assessment => {
      const cell = byAssessment.get(assessment.id);
      const rawScore = cell?.rawScore ?? null;
      const status = cell?.status ?? 'pending';
      return {
        id: assessment.id, title: assessment.title, category: assessment.category, chapterId: assessment.chapterId,
        rawScore, status, rawMax: assessment.rawMax, weightedMax: assessment.weightedMax,
        weightedScore: status === 'graded' ? rawScore / assessment.rawMax * assessment.weightedMax : null,
      };
    });
  let earned = 0;
  let assessedMax = 0;
  let planned = 0;
  let exempt = 0;
  let graded = 0;
  for (const item of items) {
    planned += item.weightedMax;
    if (item.status === 'exempt') exempt += item.weightedMax;
    if (item.status === 'graded') {
      earned += item.weightedScore;
      assessedMax += item.weightedMax;
      graded++;
    }
  }
  return { earned: graded ? earned : null, assessedMax, planned, exempt, items };
}

export function calculateGrade(summary, course, policy) {
  if (!policy?.confirmed || !summary.items.length || Math.abs(summary.planned - course.semesterMax) > 1e-9 ||
      summary.items.some(item => item.status === 'pending' || item.status === 'resubmitted') ||
      (policy.missingPolicy !== 'zero_at_final' &&
       summary.items.some(item => item.status === 'missing' || item.status === 'absent'))) return null;
  const available = course.semesterMax - summary.exempt;
  if (available <= 0) return null;
  let effective = summary.earned ?? 0;
  if (policy.exemptPolicy === 'scale_to_semester_max') effective *= course.semesterMax / available;
  const factor = policy.rounding === 'round_half_up_int' ? 1 : 100;
  if (policy.rounding.startsWith('round_half_up')) effective = Math.round(Number((effective * factor).toPrecision(12))) / factor;
  const band = [...policy.bands].sort((left, right) => right.minScore - left.minScore)
    .find(item => effective >= item.minScore);
  return band ? { grade: band.grade, effectiveScore: effective } : null;
}
