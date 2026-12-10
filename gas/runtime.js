import { createAuth } from './auth.js';
import { createDispatcher, failure } from './dispatcher.js';

function gasStore(sheetId) {
  function read(tab) {
    const result = Sheets.Spreadsheets.Values.get(sheetId, tab + '!A1');
    return JSON.parse(result.values?.[0]?.[0] ?? 'null');
  }
  function write(cells) {
    const requests = cells.map(([sheetId, value]) => ({
      updateCells: {
        start: { sheetId, rowIndex: 0, columnIndex: 0 },
        rows: [{ values: [{ userEnteredValue: { stringValue: JSON.stringify(value) } }] }],
        fields: 'userEnteredValue',
      },
    }));
    Sheets.Spreadsheets.batchUpdate({ requests }, sheetId);
  }
  const tabs = Object.fromEntries(Sheets.Spreadsheets.get(sheetId, {
    fields: 'sheets(properties(sheetId,title))',
  }).sheets.map(({ properties }) => [properties.title, properties.sheetId]));

  return {
    settings: () => read('Settings'),
    score: () => read('Scores'),
    receipts: () => {
      const receipts = read('AuditLogs');
      if (!Array.isArray(receipts) || receipts.length > 100) throw new Error('Invalid receipt state');
      return receipts;
    },
    saveSettings: value => write([[tabs.Settings, value]]),
    saveScore: value => write([[tabs.Scores, value]]),
    commitScore: (row, receipts) => write([[tabs.Scores, row], [tabs.AuditLogs, receipts]]),
  };
}

export function handle(event) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return failure('UNAVAILABLE');
  try {
    const raw = event?.postData?.contents;
    if (typeof raw !== 'string' || raw.length > 4096) return failure('INVALID_REQUEST');
    let request;
    try {
      request = JSON.parse(raw);
    } catch {
      return failure('INVALID_REQUEST');
    }
    const props = PropertiesService.getScriptProperties();
    const read = () => {
      const state = JSON.parse(props.getProperty('POC_AUTH_STATE') ?? 'null');
      if (!state || !Number.isSafeInteger(state.counter)) throw new Error('Missing auth state');
      return state;
    };
    const auth = createAuth({
      verifier: props.getProperty('POC_VERIFIER') ?? '',
      salt: props.getProperty('POC_SALT') ?? '',
      key: props.getProperty('POC_SESSION_KEY') ?? '',
      read,
      write: state => props.setProperty('POC_AUTH_STATE', JSON.stringify(state)),
    });
    return createDispatcher({ store: gasStore(props.getProperty('POC_SHEET_ID')), auth })(request);
  } catch {
    return failure('UNAVAILABLE');
  } finally {
    lock.releaseLock();
  }
}
