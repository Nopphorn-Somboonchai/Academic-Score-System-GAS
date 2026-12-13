// GAS API client: request envelope, session token, mutation queue and Thai error messages.
// Every mutation carries the latest global revision and a fresh operationId; a lost response is
// retried once with the same operationId so the server can reconcile it instead of writing twice.
import { REQUEST_TIMEOUT_MS, applicationEnabled, isGasApp, isLocal, localEndpoint, transportUrl } from './config.js';

export const API_ERROR_MESSAGES = Object.freeze({
  UNAVAILABLE: 'ไม่สามารถเชื่อมต่อระบบได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง',
  NETWORK: 'ไม่สามารถเชื่อมต่อระบบได้ในขณะนี้ กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่อีกครั้ง',
  TIMEOUT: 'ระบบตอบกลับช้าเกินกำหนด กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่อีกครั้ง',
  UNAUTHORIZED: 'เซสชันหมดอายุหรือยังไม่ได้เข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่',
  INVALID_CREDENTIALS: 'รหัสผ่านไม่ถูกต้อง',
  COOLDOWN: 'ใส่รหัสผ่านไม่ถูกต้องหลายครั้ง กรุณารอ 30 วินาทีแล้วลองใหม่',
  VERSION_CONFLICT: 'ข้อมูลถูกเปลี่ยนจากหน้าต่างหรืออุปกรณ์อื่น ระบบโหลดข้อมูลล่าสุดแล้ว กรุณาตรวจสอบและทำรายการอีกครั้ง',
  DUPLICATE_ID: 'มีรหัสนี้อยู่ในระบบแล้ว กรุณาใช้รหัสอื่น',
  DUPLICATE_OPERATION: 'คำขอนี้ถูกส่งไปแล้ว กรุณาโหลดข้อมูลล่าสุดก่อนทำรายการอีกครั้ง',
  INVALID_PAYLOAD: 'ข้อมูลไม่ถูกต้องตามเงื่อนไขของระบบ กรุณาตรวจสอบอีกครั้ง',
  INVALID_REQUEST: 'คำขอไม่ถูกต้อง กรุณาโหลดหน้าใหม่แล้วลองอีกครั้ง',
  INVALID_RESPONSE: 'ระบบตอบกลับในรูปแบบที่ไม่ถูกต้อง กรุณาลองใหม่อีกครั้ง',
  UNKNOWN_ACTION: 'ระบบไม่รองรับคำสั่งนี้',
  SCOPE_CONFLICT: 'ไม่สามารถเปลี่ยนแปลงได้ เพราะมีข้อมูลคะแนนผูกกับรายการนี้แล้ว',
  PORTAL_MUST_BE_OFF: 'กรุณาปิดระบบตรวจคะแนนของนักเรียนก่อนเปิดใช้งานนักเรียนอีกครั้ง เพื่อให้ครูตรวจคะแนนก่อนเปิดระบบ',
  PORTAL_CLOSED: 'ระบบตรวจคะแนนยังปิดอยู่ กรุณาติดต่อครูผู้สอน',
  NOT_FOUND: 'ไม่พบข้อมูลที่ต้องการ',
  CONFIRMATION_REQUIRED: 'ต้องยืนยันก่อนเขียนทับคะแนนที่บันทึกไว้แล้ว',
  GRADE_NOT_READY: 'ยังยืนยันเกรดไม่ได้ เพราะคะแนนยังไม่ครบหรือยังไม่ได้ยืนยันเกณฑ์ตัดเกรด',
  INCOMPATIBLE_SCALE: 'มีคะแนนที่บันทึกแล้วเกินคะแนนเต็มใหม่ กรุณาแก้คะแนนเหล่านั้นก่อน',
  INVALID_BACKUP: 'ไฟล์สำรองข้อมูลไม่ถูกต้อง ไม่ใช่รูปแบบของระบบนี้ หรือถูกแก้ไขหลังสำรอง',
  INVALID_STATE: 'ระบบอยู่ระหว่างกู้คืนข้อมูล กรุณารอสักครู่แล้วลองใหม่',
  ROSTER_CONFLICT: 'ข้อมูลนักเรียนบางคนไม่ตรงกับทะเบียนเดิม (ห้อง เลขที่ หรือชื่อ) กรุณาตรวจสอบก่อนนำเข้า',
  ENROLLMENT_LIMIT: 'นักเรียนลงทะเบียนครบจำนวนรายวิชาสูงสุดแล้ว',
  HAS_SCORES: 'ถอนออกจากวิชาไม่ได้ เพราะมีคะแนนในวิชานี้แล้ว กรุณาใช้ “ปิดในวิชา” แทน',
  TRANSPORT_ONLY: 'ระบบยังไม่เปิดใช้งานบนเว็บไซต์นี้',
});

const RECOVERABLE = new Set(['UNAVAILABLE', 'NETWORK', 'TIMEOUT', 'VERSION_CONFLICT', 'INVALID_STATE']);

export class ApiError extends Error {
  constructor(code, message = null) {
    super(message || API_ERROR_MESSAGES[code] || API_ERROR_MESSAGES.UNAVAILABLE);
    this.name = 'ApiError';
    this.code = code;
    this.isApiError = true;
    this.recoverable = RECOVERABLE.has(code) || !['UNAUTHORIZED', 'TRANSPORT_ONLY'].includes(code);
  }
}

export function mapApiError(error) {
  if (error?.isApiError) {
    return { code: error.code, message: error.message, recoverable: error.recoverable, fieldErrors: null };
  }
  return null;
}

let token = null;
let revision = null;
let queue = Promise.resolve();
const sessionListeners = new Set();
const conflictListeners = new Set();

export const hasSession = () => typeof token === 'string';
export const setRevision = value => { revision = value; };
export const getRevision = () => revision;
export function onSessionLost(listener) {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}
export function onConflict(listener) {
  conflictListeners.add(listener);
  return () => conflictListeners.delete(listener);
}

export function requestViaHtmlService(runner, body, timeoutMs = REQUEST_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new ApiError('TIMEOUT')), timeoutMs);
    const success = envelope => {
      clearTimeout(timer);
      resolve(envelope);
    };
    const failure = () => {
      clearTimeout(timer);
      reject(new ApiError('NETWORK'));
    };
    try {
      runner.withSuccessHandler(success).withFailureHandler(failure).dispatchApplication(body);
    } catch {
      failure();
    }
  });
}

async function requestViaHttp(endpoint, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'omit',
      redirect: 'follow',
      cache: 'no-store',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body,
      signal: controller.signal,
    });
    if (!response.ok) throw new ApiError('UNAVAILABLE');
    try {
      return await response.json();
    } catch (error) {
      if (controller.signal.aborted) throw error;
      return null;
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(controller.signal.aborted ? 'TIMEOUT' : 'NETWORK');
  } finally {
    clearTimeout(timer);
  }
}

async function post(action, payload, requestToken = applicationEnabled ? token : null) {
  if (!applicationEnabled && action !== 'app.info') throw new ApiError('TRANSPORT_ONLY');
  const endpoint = isLocal ? localEndpoint : transportUrl;
  if (!isGasApp && !endpoint) throw new ApiError('TRANSPORT_ONLY');
  const body = JSON.stringify({ version: 1, action, payload, ...(requestToken ? { token: requestToken } : {}) });
  const envelope = isGasApp
    ? await requestViaHtmlService(globalThis.google?.script?.run, body)
    : await requestViaHttp(endpoint, body);
  if (envelope?.version !== 1 || typeof envelope.ok !== 'boolean' ||
      (envelope.ok ? !envelope.data || typeof envelope.data !== 'object' : typeof envelope.error?.code !== 'string')) {
    throw new ApiError('INVALID_RESPONSE');
  }
  if (!envelope.ok) {
    if (envelope.error.code === 'UNAUTHORIZED' && requestToken && token === requestToken) {
      token = null;
      revision = null;
      for (const listener of sessionListeners) listener();
    }
    throw new ApiError(envelope.error.code);
  }
  return envelope.data;
}

/** Read-only or session action. */
export function call(action, payload = {}) {
  return post(action, payload);
}

export async function login(password) {
  const data = await post('admin.login', { password }, null);
  if (typeof data.token !== 'string' || !/^[a-f0-9]{64}$/.test(data.token)) {
    throw new ApiError('INVALID_RESPONSE');
  }
  token = data.token;
  return data;
}

export async function logout() {
  if (!token) return;
  try {
    await post('admin.logout', {});
  } finally {
    token = null;
    revision = null;
  }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function runMutation(action, fields, requestToken) {
  if (token !== requestToken) throw new ApiError('UNAUTHORIZED');
  if (!Number.isSafeInteger(revision)) throw new ApiError('INVALID_STATE');
  const payload = { ...fields, operationId: globalThis.crypto.randomUUID(), revision };
  let result;
  try {
    try {
      result = await post(action, payload, requestToken);
    } catch (error) {
      if (!['NETWORK', 'TIMEOUT', 'UNAVAILABLE', 'INVALID_RESPONSE'].includes(error.code)) throw error;
      await wait(1500);
      // The original request may have committed after the client stopped waiting.
      if (token !== requestToken) throw error;
      result = await post(action, payload, requestToken);
    }
  } catch (error) {
    if (error.code === 'VERSION_CONFLICT' && token === requestToken) {
      for (const listener of conflictListeners) listener(error);
    }
    throw error;
  }
  if (token === requestToken && Number.isSafeInteger(result.revision)) revision = result.revision;
  return result;
}

/** Mutations run one at a time because each one advances the global revision. */
export function mutate(action, fields) {
  const requestToken = token;
  const next = queue.then(() => runMutation(action, fields, requestToken));
  queue = next.catch(() => {});
  return next;
}
