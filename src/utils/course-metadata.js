// Course metadata validation (subject code + course name + term + year + semester max).
// Limits follow the GAS backend: subject code ≤ 20, title ≤ 120 characters.
import { validateSemesterMaxInput } from './validation.js';

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const VALID_COURSE_STATUSES = new Set(['active', 'archived']);
const COURSE_ID_PATTERN = /^[A-Za-z0-9_-]{1,24}$/;

export function validateCourseMetadataInput(input = {}) {
  const errors = {};
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  if (title.length === 0 || title.length > 120 || CONTROL_CHAR_PATTERN.test(title)) {
    errors.title = 'ชื่อรายวิชาต้องเป็นข้อความยาว 1–120 ตัวอักษร';
  }

  const subjectCode = typeof input?.subjectCode === 'string' ? input.subjectCode.trim() : '';
  if (subjectCode.length === 0 || subjectCode.length > 20 || CONTROL_CHAR_PATTERN.test(subjectCode)) {
    errors.subjectCode = 'รหัสวิชาต้องเป็นข้อความยาว 1–20 ตัวอักษร (เช่น ว33205)';
  }

  const academicYear = Number(input?.academicYear);
  if (!Number.isInteger(academicYear) || academicYear < 2000 || academicYear > 2700) {
    errors.academicYear = 'ปีการศึกษาต้องเป็นจำนวนเต็มที่ถูกต้อง (เช่น 2569)';
  }

  const term = Number(input?.term);
  if (!Number.isInteger(term) || term < 1 || term > 3) {
    errors.term = 'ภาคเรียนต้องเป็นจำนวนเต็ม 1, 2 หรือ 3';
  }

  const semMaxCheck = validateSemesterMaxInput(input?.semesterMax);
  if (!semMaxCheck.valid) {
    errors.semesterMax = semMaxCheck.error;
  }

  const status = typeof input?.status === 'string' ? input.status.trim() : 'active';
  if (!VALID_COURSE_STATUSES.has(status)) {
    errors.status = 'สถานะรายวิชาต้องเป็น "เปิดใช้งาน" หรือ "ปิดรายวิชา"';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, value: null, errors };
  }
  return {
    valid: true,
    value: { title, subjectCode, academicYear, term, semesterMax: semMaxCheck.value, status },
    errors: {},
  };
}

/** A short readable course id: subject code letters/digits + term + year, made unique. */
export function suggestCourseId({ subjectCode, term, academicYear }, existingIds = []) {
  const taken = new Set(existingIds);
  const ascii = String(subjectCode || '')
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9]/g, '')
    .toLowerCase()
    .slice(0, 10);
  const base = `${ascii || 'course'}-${term}-${academicYear}`.slice(0, 20);
  if (!taken.has(base)) return base;
  for (let n = 2; n < 100; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `c${Date.now().toString(36)}`.slice(0, 24);
}

export function isValidCourseId(id) {
  return typeof id === 'string' && COURSE_ID_PATTERN.test(id);
}
