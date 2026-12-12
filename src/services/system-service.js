// System-wide teacher settings that are not tied to one course: school name, the student Portal
// switch (one switch for every course), and creating or cloning courses.
import { gas, mapCourse } from '../api/gas-store.js';
import * as cache from '../api/store.js';
import { isValidCourseId, suggestCourseId, validateCourseMetadataInput } from '../utils/course-metadata.js';

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;

function invalid(message, fieldErrors = null) {
  const error = new Error(message);
  error.name = 'SystemServiceError';
  error.code = 'validation/invalid-input';
  error.recoverable = true;
  error.fieldErrors = fieldErrors;
  error.isSystemServiceError = true;
  return error;
}

export function mapSystemServiceError(error) {
  if (error?.isApiError || error?.isSystemServiceError) {
    return { code: error.code, message: error.message, recoverable: error.recoverable !== false,
      fieldErrors: error.fieldErrors ?? null };
  }
  return { code: 'system/unknown', message: 'ไม่สามารถบันทึกการตั้งค่าได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
    recoverable: true, fieldErrors: null };
}

function courseFields(value) {
  return {
    subjectCode: value.subjectCode,
    title: value.title,
    term: String(value.term),
    academicYear: String(value.academicYear),
    semesterMax: value.semesterMax,
    active: value.status !== 'archived',
  };
}

export async function loadSystemOverview() {
  await cache.ensureLoaded();
  const settings = cache.settings();
  const courses = cache.rows('Courses').map(mapCourse);
  const enrolledStudents = (courseId) => cache.rows('Students').filter((student) => student.active &&
    student.enrollments.some((entry) => entry.courseId === courseId && entry.active));
  const enrolled = (courseId) => enrolledStudents(courseId).length;
  const scoreById = new Map(cache.rows('Scores').map((row) => [row.id, row]));
  // Cells still waiting for a score: no row yet, or status pending/resubmitted.
  const pendingCells = (courseId) => {
    const items = cache.rows('Assessments').filter((row) => row.courseId === courseId && row.active);
    let count = 0;
    for (const student of enrolledStudents(courseId)) {
      for (const item of items) {
        const status = scoreById.get(`${student.id}:${item.id}`)?.status ?? 'pending';
        if (status === 'pending' || status === 'resubmitted') count += 1;
      }
    }
    return count;
  };
  return {
    schoolName: settings?.schoolName ?? '',
    portalEnabled: settings?.portalEnabled === true,
    revision: settings?.version ?? 0,
    courses: courses.map((course) => ({
      ...course,
      activeStudents: enrolled(course.id),
      assessmentCount: cache.rows('Assessments').filter((row) => row.courseId === course.id && row.active).length,
      pendingCells: pendingCells(course.id),
    })),
    totals: {
      students: cache.rows('Students').filter((student) => student.active).length,
      classrooms: cache.rows('Classrooms').filter((room) => room.active).length,
    },
  };
}

export async function saveSchoolName(rawName) {
  const schoolName = typeof rawName === 'string' ? rawName.trim() : '';
  if (schoolName.length === 0 || schoolName.length > 120 || CONTROL_CHAR_PATTERN.test(schoolName)) {
    throw invalid('ชื่อโรงเรียนต้องเป็นข้อความยาว 1–120 ตัวอักษร', { schoolName: 'กรุณากรอกชื่อโรงเรียน 1–120 ตัวอักษร' });
  }
  await gas.saveSchoolName(schoolName);
  return schoolName;
}

export async function setPortalEnabled(enabled) {
  if (typeof enabled !== 'boolean') throw invalid('สถานะระบบตรวจคะแนนไม่ถูกต้อง');
  await gas.setPortal(enabled);
  return enabled;
}

function validatedCourse(input) {
  const validation = validateCourseMetadataInput(input);
  if (!validation.valid) {
    throw invalid(Object.values(validation.errors)[0], validation.errors);
  }
  return validation.value;
}

function newCourseId(value) {
  return suggestCourseId(value, cache.rows('Courses').map((row) => row.id));
}

/** Creates an empty course. Its grading policy and structure are set on the assessments page. */
export async function createCourse(input = {}) {
  await cache.ensureLoaded();
  const value = validatedCourse({ ...input, status: 'active' });
  const id = isValidCourseId(input.courseId) ? input.courseId : newCourseId(value);
  await gas.saveRecord('Courses', id, courseFields(value));
  return mapCourse(cache.find('Courses', id));
}

/**
 * Copies chapters, active assessments and the grading policy of an existing course into a new
 * course (e.g. the same subject next term). Students and scores are never copied.
 */
export async function cloneCourse(sourceCourseId, input = {}) {
  await cache.ensureLoaded();
  if (!cache.find('Courses', sourceCourseId)) throw invalid('ไม่พบรายวิชาต้นแบบ');
  const value = validatedCourse({ ...input, status: 'active' });
  const id = newCourseId(value);
  const result = await gas.cloneCourse(sourceCourseId, id, courseFields(value));
  return { course: mapCourse(cache.find('Courses', id)), ...result };
}
