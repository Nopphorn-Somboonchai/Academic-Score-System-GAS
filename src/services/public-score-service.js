// Public student lookup (no login). One `student.lookup` call returns the student's classroom,
// number and the scores of every active course they are enrolled in, only while the teacher has
// the Portal switched on. Names, teacher notes and grades never leave the server (D009/D021).
import { call } from '../api/client.js';
import { validateStudentLookupId } from '../utils/validation.js';

const LOOKUP_ERROR_TABLE = Object.freeze({
  'validation/invalid-input': Object.freeze({
    message: 'รูปแบบเลขประจำตัวนักเรียนไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง',
    recoverable: true,
  }),
  PORTAL_CLOSED: Object.freeze({
    message: 'ระบบตรวจคะแนนปิดอยู่ในขณะนี้ กรุณาติดต่อครูผู้สอน',
    recoverable: true,
  }),
  TRANSPORT_ONLY: Object.freeze({
    message: 'ระบบตรวจคะแนนยังไม่เปิดใช้งานบนเว็บไซต์นี้',
    recoverable: false,
  }),
  UNAVAILABLE: Object.freeze({
    message: 'ไม่สามารถเชื่อมต่อระบบได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่',
    recoverable: true,
  }),
  NETWORK: Object.freeze({
    message: 'ไม่สามารถเชื่อมต่อระบบได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่',
    recoverable: true,
  }),
  TIMEOUT: Object.freeze({
    message: 'ระบบตอบกลับช้าเกินกำหนด กรุณาลองใหม่อีกครั้ง',
    recoverable: true,
  }),
});

const FALLBACK_LOOKUP_ERROR = Object.freeze({
  code: 'lookup/unknown',
  message: 'ไม่สามารถตรวจสอบคะแนนได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง',
  recoverable: true,
});

function createDomainError(code, customMessage = null) {
  const mapped = LOOKUP_ERROR_TABLE[code] || FALLBACK_LOOKUP_ERROR;
  const err = new Error(customMessage || mapped.message);
  err.name = 'PublicScoreLookupError';
  err.code = code;
  err.recoverable = mapped.recoverable;
  err.isLookupError = true;
  return err;
}

export function mapPublicScoreLookupError(error) {
  if (error?.isLookupError) {
    return { code: error.code, message: error.message, recoverable: Boolean(error.recoverable) };
  }
  const rawCode = typeof error?.code === 'string' ? error.code.trim() : '';
  const entry = LOOKUP_ERROR_TABLE[rawCode];
  if (entry) {
    return { code: rawCode, message: entry.message, recoverable: entry.recoverable };
  }
  return { ...FALLBACK_LOOKUP_ERROR };
}

export function createPublicStudentScoreService({ request = call } = {}) {
  async function lookupPublicScore(studentId) {
    const check = validateStudentLookupId(studentId);
    if (!check.valid) {
      throw createDomainError('validation/invalid-input', check.error);
    }
    const loadedAt = new Date().toISOString();
    try {
      const result = await request('student.lookup', { studentId: check.value });
      return { found: Array.isArray(result?.courses) && result.courses.length > 0, portalClosed: false,
        result, loadedAt };
    } catch (error) {
      if (error?.code === 'NOT_FOUND') {
        return { found: false, portalClosed: false, result: null, loadedAt };
      }
      if (error?.code === 'PORTAL_CLOSED') {
        return { found: false, portalClosed: true, result: null, loadedAt };
      }
      throw error;
    }
  }

  return { lookupPublicScore };
}

export function createDefaultPublicStudentScoreService() {
  return createPublicStudentScoreService();
}
