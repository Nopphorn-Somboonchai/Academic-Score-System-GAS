export const initialSettings = () => ({ enabled: false, restoring: false, gateVersion: 0 });
export const initialScore = () => ({ active: true, score: 0, version: 0 });

const studentId = '0007';
const fields = {
  'app.info': [], 'admin.login': ['password'], 'admin.session': [], 'admin.logout': [],
  'portal.get': [], 'portal.set': ['enabled'], 'student.lookup': ['studentId'],
  'score.read': [], 'score.write': ['score', 'expectedVersion', 'operationId'],
  'student.setActive': ['active'],
};
const publicActions = new Set(['app.info', 'admin.login', 'portal.get', 'student.lookup']);
const validVersion = value => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
const validScore = score => score === null || (typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 100);
const validSettings = settings => settings && typeof settings.enabled === 'boolean' &&
  typeof settings.restoring === 'boolean' && validVersion(settings.gateVersion);
const validRecord = record => record && typeof record.active === 'boolean' &&
  validVersion(record.version) && validScore(record.score);
const open = settings => validSettings(settings) && settings.enabled && !settings.restoring;
export const failure = code => ({ version: 1, ok: false, error: { code } });
const success = data => ({ version: 1, ok: true, data });
const isObject = item => item !== null && typeof item === 'object' && !Array.isArray(item);

export function createDispatcher({ store, auth }) {
  return function dispatch(request) {
    if (!isObject(request) || request.version !== 1 ||
        !Object.keys(request).every(key => ['version', 'action', 'payload', 'token'].includes(key))) {
      return failure('INVALID_REQUEST');
    }
    const { action, token, payload } = request;
    if (typeof action !== 'string' || !Object.hasOwn(fields, action)) return failure('UNKNOWN_ACTION');
    if (!isObject(payload) || Object.keys(payload).length !== fields[action].length ||
        !fields[action].every(key => Object.hasOwn(payload, key))) return failure('INVALID_PAYLOAD');

    try {
      if (!publicActions.has(action) && !auth.valid(token)) return failure('UNAUTHORIZED');
      switch (action) {
        case 'app.info':
          return success({ synthetic: true });
        case 'admin.login': {
          if (typeof payload.password !== 'string' || !payload.password || payload.password.length > 128) {
            return failure('INVALID_PAYLOAD');
          }
          const result = auth.login(payload.password);
          return result.error ? failure(result.error) : success(result);
        }
        case 'admin.session':
          return success({ active: true });
        case 'admin.logout':
          auth.logout();
          return success({ active: false });
        case 'portal.get':
          return success({ enabled: Boolean(open(store.settings())) });
        case 'portal.set': {
          if (typeof payload.enabled !== 'boolean') return failure('INVALID_PAYLOAD');
          const gate = store.settings();
          if (!validSettings(gate) || gate.restoring || !validVersion(gate.gateVersion + 1)) {
            return failure('INVALID_STATE');
          }
          store.saveSettings({ ...gate, enabled: payload.enabled, gateVersion: gate.gateVersion + 1 });
          return success({ enabled: payload.enabled });
        }
        case 'student.lookup': {
          if (typeof payload.studentId !== 'string' || !/^\d{4}$/.test(payload.studentId)) {
            return failure('INVALID_PAYLOAD');
          }
          const firstGate = store.settings();
          if (!open(firstGate)) return failure('PORTAL_CLOSED');
          if (payload.studentId !== studentId) return failure('NOT_FOUND');
          const row = store.score();
          if (!validRecord(row) || !row.active) return failure('NOT_FOUND');
          const response = { student: { id: studentId, result: { score: row.score } } };
          const finalRow = store.score();
          const finalGate = store.settings();
          if (!open(finalGate) || finalGate.gateVersion !== firstGate.gateVersion) return failure('PORTAL_CLOSED');
          if (!validRecord(finalRow) || !finalRow.active || finalRow.version !== row.version ||
              finalRow.score !== row.score) return failure('STALE_READ');
          return success(response);
        }
        case 'student.setActive': {
          if (typeof payload.active !== 'boolean') return failure('INVALID_PAYLOAD');
          const gate = store.settings();
          const row = store.score();
          if (!validSettings(gate) || gate.restoring || !validRecord(row) || !validVersion(row.version + 1)) {
            return failure('INVALID_STATE');
          }
          if (payload.active && gate.enabled) return failure('PORTAL_MUST_BE_OFF');
          store.saveScore({ ...row, active: payload.active, version: row.version + 1 });
          return success({ active: payload.active });
        }
        case 'score.read': {
          const row = store.score();
          if (!validRecord(row)) return failure('INVALID_STATE');
          return success({ score: row.score, scoreVersion: row.version });
        }
        case 'score.write': {
          const { score, expectedVersion, operationId } = payload;
          if (!validScore(score) || !validVersion(expectedVersion) || typeof operationId !== 'string' ||
              !/^[A-Za-z0-9-]{8,64}$/.test(operationId)) return failure('INVALID_PAYLOAD');
          const gate = store.settings();
          if (!validSettings(gate) || gate.restoring) return failure('INVALID_STATE');
          const receipts = store.receipts();
          const prior = receipts.find(receipt => receipt.operationId === operationId);
          if (prior) {
            if (prior.score !== score || prior.expectedVersion !== expectedVersion) return failure('DUPLICATE_OPERATION');
            return success({ score: prior.score, scoreVersion: prior.scoreVersion, reconciled: true });
          }
          const row = store.score();
          if (!validRecord(row) || !validVersion(row.version + 1)) return failure('INVALID_STATE');
          if (row.version !== expectedVersion) return failure('VERSION_CONFLICT');
          if (receipts.length >= 100) return failure('RECEIPT_LIMIT');
          const scoreVersion = row.version + 1;
          store.commitScore({ ...row, score, version: scoreVersion },
            [...receipts, { operationId, expectedVersion, score, scoreVersion }]);
          return success({ score, scoreVersion, reconciled: false });
        }
      }
    } catch {
      return failure('UNAVAILABLE');
    }
  };
}
