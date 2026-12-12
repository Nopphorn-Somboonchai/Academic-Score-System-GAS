const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const RESERVED_DOC_ID_PATTERN = /^__.*__$/;
const WHITESPACE_PATTERN = /\s/;
const NON_NEGATIVE_INT_PATTERN = /^\d+$/;
const NON_NEGATIVE_DECIMAL_PATTERN = /^\d+(?:\.\d+)?$/;

const MAX_STUDENT_ID_LENGTH = 40;
const MAX_STUDENT_LOOKUP_ID_LENGTH = 20;
const NUMERIC_STUDENT_ID_PATTERN = /^\d{1,20}$/;
const MAX_CLASSROOM_ID_LENGTH = 60;
const MAX_CLASSROOM_NAME_LENGTH = 60;
const MAX_FULL_NAME_LENGTH = 120;
const MAX_CHAPTER_ID_LENGTH = 60;
const MAX_CHAPTER_TITLE_LENGTH = 120;
const MAX_ASSESSMENT_TITLE_LENGTH = 120;
const MAX_SORT_ORDER = 9999;
const MAX_STUDENT_NUMBER = 9999;
const MAX_SCORE_LIMIT = 10000;
const VALID_ASSESSMENT_CATEGORIES = new Set(['work', 'quiz', 'midterm', 'final']);
const EXAM_CATEGORIES = new Set(['midterm', 'final']);

function parseBoundedInteger(raw, { min, max }) {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < min || raw > max) {
      return null;
    }
    return raw;
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!NON_NEGATIVE_INT_PATTERN.test(trimmed)) {
      return null;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
      return null;
    }
    return parsed;
  }

  return null;
}

export function normalizeClassroomNameKey(name) {
  if (typeof name !== 'string') {
    return '';
  }
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function isSafeDocId(value, maxLen = MAX_CLASSROOM_ID_LENGTH) {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > maxLen) {
    return false;
  }
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('/')) {
    return false;
  }
  if (RESERVED_DOC_ID_PATTERN.test(trimmed)) {
    return false;
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed) || WHITESPACE_PATTERN.test(trimmed)) {
    return false;
  }
  return true;
}

function validateSafeStringId(raw, { maxLen, requiredMessage, typeMessage, formatMessage }) {
  if (typeof raw !== 'string') {
    return { error: typeMessage };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { error: requiredMessage };
  }
  if (!isSafeDocId(trimmed, maxLen)) {
    return { error: formatMessage };
  }
  return { value: trimmed };
}

function validateSafeText(raw, { maxLen, requiredMessage, formatMessage, lengthMessage }) {
  if (typeof raw !== 'string') {
    return { error: requiredMessage };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { error: requiredMessage };
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    return { error: formatMessage };
  }
  if (trimmed.length > maxLen) {
    return { error: lengthMessage };
  }
  return { value: trimmed };
}

export function validateClassroomInput(input = {}) {
  const errors = {};

  const nameResult = validateSafeText(input?.name, {
    maxLen: MAX_CLASSROOM_NAME_LENGTH,
    requiredMessage: 'กรุณาระบุชื่อห้องเรียน',
    formatMessage: 'ชื่อห้องเรียนมีอักขระควบคุมที่ไม่อนุญาต',
    lengthMessage: `ชื่อห้องเรียนต้องไม่เกิน ${MAX_CLASSROOM_NAME_LENGTH} ตัวอักษร`,
  });
  if (nameResult.error) {
    errors.name = nameResult.error;
  }

  const sortOrder = parseBoundedInteger(input?.sortOrder, { min: 0, max: MAX_SORT_ORDER });
  if (sortOrder === null) {
    errors.sortOrder = `ลำดับการแสดงผลต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง ${MAX_SORT_ORDER}`;
  }

  const active = input?.active === undefined ? true : input.active;
  if (typeof active !== 'boolean') {
    errors.active = 'สถานะห้องเรียนต้องเป็นค่าจริงหรือเท็จ';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, value: null, errors };
  }

  return {
    valid: true,
    value: {
      name: nameResult.value,
      sortOrder,
      active,
    },
    errors: {},
  };
}

export function validateStudentInput(input = {}) {
  const errors = {};

  const studentIdResult = validateSafeStringId(input?.studentId, {
    maxLen: MAX_STUDENT_ID_LENGTH,
    requiredMessage: 'กรุณาระบุรหัสนักเรียน',
    typeMessage: 'รหัสนักเรียนต้องเป็นข้อความเพื่อคงเลข 0 นำหน้า',
    formatMessage: `รหัสนักเรียนต้องยาวไม่เกิน ${MAX_STUDENT_ID_LENGTH} ตัวอักษร และไม่มีช่องว่างหรือเครื่องหมาย /`,
  });
  if (studentIdResult.error) {
    errors.studentId = studentIdResult.error;
  } else if (!NUMERIC_STUDENT_ID_PATTERN.test(studentIdResult.value)) {
    // The GAS backend stores student IDs as 1–20 digits (leading zeros kept as text).
    errors.studentId = 'รหัสนักเรียนต้องเป็นตัวเลข 1–20 หลัก (ไม่มีช่องว่างหรือตัวอักษร)';
  }

  const fullNameResult = validateSafeText(input?.fullName, {
    maxLen: MAX_FULL_NAME_LENGTH,
    requiredMessage: 'กรุณาระบุชื่อ-นามสกุลนักเรียน',
    formatMessage: 'ชื่อ-นามสกุลมีอักขระควบคุมที่ไม่อนุญาต',
    lengthMessage: `ชื่อ-นามสกุลต้องไม่เกิน ${MAX_FULL_NAME_LENGTH} ตัวอักษร`,
  });
  if (fullNameResult.error) {
    errors.fullName = fullNameResult.error;
  }

  const classroomIdResult = validateSafeStringId(input?.classroomId, {
    maxLen: MAX_CLASSROOM_ID_LENGTH,
    requiredMessage: 'กรุณาเลือกห้องเรียน',
    typeMessage: 'รหัสห้องเรียนไม่ถูกต้อง',
    formatMessage: 'รหัสห้องเรียนไม่ถูกต้อง',
  });
  if (classroomIdResult.error) {
    errors.classroomId = classroomIdResult.error;
  }

  const number = parseBoundedInteger(input?.number, { min: 1, max: MAX_STUDENT_NUMBER });
  if (number === null) {
    errors.number = `เลขที่ต้องเป็นจำนวนเต็มตั้งแต่ 1 ถึง ${MAX_STUDENT_NUMBER}`;
  }

  const active = input?.active === undefined ? true : input.active;
  if (typeof active !== 'boolean') {
    errors.active = 'สถานะนักเรียนต้องเป็นค่าจริงหรือเท็จ';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, value: null, errors };
  }

  return {
    valid: true,
    value: {
      studentId: studentIdResult.value,
      fullName: fullNameResult.value,
      classroomId: classroomIdResult.value,
      number,
      active,
    },
    errors: {},
  };
}

export function validateStudentLookupId(raw) {
  if (typeof raw !== 'string') {
    return {
      valid: false,
      value: null,
      error: 'กรุณากรอกเลขประจำตัวนักเรียนเป็นตัวเลขเท่านั้น',
    };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      valid: false,
      value: null,
      error: 'กรุณากรอกเลขประจำตัวนักเรียน',
    };
  }
  if (!NUMERIC_STUDENT_ID_PATTERN.test(trimmed) || !isSafeDocId(trimmed, MAX_STUDENT_LOOKUP_ID_LENGTH)) {
    return {
      valid: false,
      value: null,
      error: `เลขประจำตัวนักเรียนต้องเป็นตัวเลขเท่านั้น (1–${MAX_STUDENT_LOOKUP_ID_LENGTH} หลัก ไม่มีช่องว่างหรือตัวอักษร)`,
    };
  }
  return {
    valid: true,
    value: trimmed,
    error: null,
  };
}

function parseBoundedDecimal(raw, { min, minExclusive = false, max }) {
  let parsed = null;
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      return null;
    }
    parsed = Object.is(raw, -0) ? 0 : raw;
  } else if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!NON_NEGATIVE_DECIMAL_PATTERN.test(trimmed)) {
      return null;
    }
    parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      return null;
    }
  } else {
    return null;
  }

  const meetsMin = minExclusive ? parsed > min : parsed >= min;
  if (!meetsMin || parsed > max) {
    return null;
  }
  return parsed;
}

export function normalizeChapterTitleKey(title) {
  if (typeof title !== 'string') {
    return '';
  }
  return title.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function validateSemesterMaxInput(raw) {
  const value = parseBoundedDecimal(raw, { min: 0, minExclusive: true, max: MAX_SCORE_LIMIT });
  if (value === null) {
    return {
      valid: false,
      value: null,
      error: `คะแนนเต็มตลอดภาคเรียนต้องเป็นตัวเลขมากกว่า 0 และไม่เกิน ${MAX_SCORE_LIMIT}`,
    };
  }
  return {
    valid: true,
    value,
    error: null,
  };
}

export function validateChapterInput(input = {}) {
  const errors = {};

  const titleResult = validateSafeText(input?.title, {
    maxLen: MAX_CHAPTER_TITLE_LENGTH,
    requiredMessage: 'กรุณาระบุชื่อบทเรียน',
    formatMessage: 'ชื่อบทเรียนมีอักขระควบคุมที่ไม่อนุญาต',
    lengthMessage: `ชื่อบทเรียนต้องไม่เกิน ${MAX_CHAPTER_TITLE_LENGTH} ตัวอักษร`,
  });
  if (titleResult.error) {
    errors.title = titleResult.error;
  }

  const sortOrder = parseBoundedInteger(input?.sortOrder, { min: 0, max: MAX_SORT_ORDER });
  if (sortOrder === null) {
    errors.sortOrder = `ลำดับบทเรียนต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง ${MAX_SORT_ORDER}`;
  }

  const active = input?.active === undefined ? true : input.active;
  if (typeof active !== 'boolean') {
    errors.active = 'สถานะบทเรียนต้องเป็นค่าจริงหรือเท็จ';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, value: null, errors };
  }

  return {
    valid: true,
    value: {
      title: titleResult.value,
      sortOrder,
      active,
    },
    errors: {},
  };
}

export function validateAssessmentInput(input = {}) {
  const errors = {};

  const titleResult = validateSafeText(input?.title, {
    maxLen: MAX_ASSESSMENT_TITLE_LENGTH,
    requiredMessage: 'กรุณาระบุชื่อรายการประเมิน',
    formatMessage: 'ชื่อรายการประเมินมีอักขระควบคุมที่ไม่อนุญาต',
    lengthMessage: `ชื่อรายการประเมินต้องไม่เกิน ${MAX_ASSESSMENT_TITLE_LENGTH} ตัวอักษร`,
  });
  if (titleResult.error) {
    errors.title = titleResult.error;
  }

  const category = typeof input?.category === 'string' ? input.category.trim() : '';
  if (!VALID_ASSESSMENT_CATEGORIES.has(category)) {
    errors.category = 'กรุณาเลือกหมวดรายการประเมินที่ถูกต้อง (work, quiz, midterm, final)';
  }

  let chapterId = null;
  const rawChapterId = input?.chapterId;
  const isChapterEmpty =
    rawChapterId === null ||
    rawChapterId === undefined ||
    (typeof rawChapterId === 'string' && rawChapterId.trim() === '');

  if (isChapterEmpty) {
    if (category && !EXAM_CATEGORIES.has(category)) {
      errors.chapterId = 'รายการงานเก็บและสอบย่อยต้องเลือกบทเรียน';
    }
  } else if (typeof rawChapterId !== 'string' || !isSafeDocId(rawChapterId.trim(), MAX_CHAPTER_ID_LENGTH)) {
    errors.chapterId = 'รหัสบทเรียนไม่ถูกต้อง';
  } else {
    chapterId = rawChapterId.trim();
  }

  const rawMax = parseBoundedDecimal(input?.rawMax, {
    min: 0,
    minExclusive: true,
    max: MAX_SCORE_LIMIT,
  });
  if (rawMax === null) {
    errors.rawMax = `คะแนนดิบเต็มต้องเป็นตัวเลขมากกว่า 0 และไม่เกิน ${MAX_SCORE_LIMIT}`;
  }

  const weightedMax = parseBoundedDecimal(input?.weightedMax, {
    min: 0,
    minExclusive: false,
    max: MAX_SCORE_LIMIT,
  });
  if (weightedMax === null) {
    errors.weightedMax = `คะแนนถ่วงน้ำหนักเต็มต้องเป็นตัวเลขตั้งแต่ 0 ถึง ${MAX_SCORE_LIMIT}`;
  }

  const sortOrder = parseBoundedInteger(input?.sortOrder, { min: 0, max: MAX_SORT_ORDER });
  if (sortOrder === null) {
    errors.sortOrder = `ลำดับรายการต้องเป็นจำนวนเต็มตั้งแต่ 0 ถึง ${MAX_SORT_ORDER}`;
  }

  const active = input?.active === undefined ? true : input.active;
  if (typeof active !== 'boolean') {
    errors.active = 'สถานะรายการประเมินต้องเป็นค่าจริงหรือเท็จ';
  }

  if (Object.keys(errors).length > 0) {
    return { valid: false, value: null, errors };
  }

  return {
    valid: true,
    value: {
      chapterId,
      title: titleResult.value,
      category,
      rawMax,
      weightedMax,
      sortOrder,
      active,
    },
    errors: {},
  };
}
