import { diagnose } from './diagnostics.js';
import { createApplication, denial } from './application.js';
import { createAuth, initialAuth } from './auth.js';
import { createSheetStore } from './database.js';

function sheetStore(props) {
  const sheetId = props.getProperty('SHEET_ID') ?? '';
  if (!/^[\w-]{20,}$/.test(sheetId)) throw new Error('Missing SHEET_ID');
  return createSheetStore(Sheets, sheetId);
}

export function initialize() {
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const props = PropertiesService.getScriptProperties();
    const store = sheetStore(props);
    if (props.getProperty('AUTH_STATE') === null) {
      props.setProperty('AUTH_STATE', JSON.stringify(initialAuth()));
    }
    store.initialize();
  } finally {
    lock.releaseLock();
  }
}

export function handle(event, { isolatedOnly = false } = {}) {
  try {
    const raw = event?.postData?.contents;
    if (typeof raw !== 'string' || raw.length > 2_000_000) return denial('INVALID_REQUEST');
    let request;
    try {
      request = JSON.parse(raw);
    } catch {
      return denial('INVALID_REQUEST');
    }
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty('TEST_MODE') !== 'isolated') {
      return isolatedOnly ? denial('TRANSPORT_ONLY') : createApplication({ transportOnly: true })(request);
    }
    if (request?.action === 'app.info') return createApplication({})(request);
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(5000)) return denial('UNAVAILABLE');
    try {
      const auth = createAuth({
        verifier: props.getProperty('PASSWORD_VERIFIER') ?? '',
        salt: props.getProperty('PASSWORD_SALT') ?? '',
        key: props.getProperty('SESSION_KEY') ?? '',
        read: () => {
          const state = JSON.parse(props.getProperty('AUTH_STATE') ?? 'null');
          if (!state || !Number.isSafeInteger(state.counter) || state.counter < 0 ||
              !Number.isSafeInteger(state.failures) || state.failures < 0 || state.failures >= 3 ||
              !Number.isFinite(state.blockedUntil) || !(state.session === null ||
                (Number.isFinite(state.session?.expiresAt) && /^[a-f0-9]{64}$/.test(state.session?.digest)))) {
            throw new Error('Invalid AUTH_STATE');
          }
          return state;
        },
        write: state => props.setProperty('AUTH_STATE', JSON.stringify(state)),
      });
      return createApplication({ store: sheetStore(props), auth })(request);
    } finally {
      lock.releaseLock();
    }
  } catch {
    return denial('UNAVAILABLE');
  }
}

export function diagnostics() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('TEST_MODE') !== 'isolated') throw new Error('Use a separate isolated test project');
  const lock = LockService.getScriptLock();
  const start = Date.now();
  lock.waitLock(5000);
  const waitedMs = Date.now() - start;
  try {
    const result = diagnose(sheetStore(props), props.getProperty('SESSION_KEY') ?? '', props.getProperty('PASSWORD_SALT') ?? '');
    console.log(JSON.stringify({ ...result, waitedMs, lockHeldMs: Date.now() - start - waitedMs }));
  } finally {
    lock.releaseLock();
  }
}
