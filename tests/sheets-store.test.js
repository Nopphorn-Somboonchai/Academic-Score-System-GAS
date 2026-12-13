import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { diagnose } from '../gas/diagnostics.js';
import { createSheetStore, initialDatabase, tabs } from '../gas/database.js';
import { createApplication } from '../gas/application.js';
import { createAuth, initialAuth, passwordVerifier } from '../gas/auth.js';
import { createSyntheticSheetStore } from './fake-sheets-service.js';
import { createMemoryStore } from './memory-store.js';

test('Sheets service adapter initializes all tabs and writes score, revision and audit together', () => {
  const calls = [];
  let metadata = [{ sheetId: 0, title: 'Sheet1', gridProperties: { rowCount: 200 } }];
  const initial = initialDatabase();
  const service = {
    Spreadsheets: {
      get: () => ({ sheets: metadata.map(properties => ({ properties })) }),
      Values: {
        get: () => ({}),
        batchGet: (_id, { ranges }) => ({ valueRanges: ranges.map(range => ({
          values: [['id', 'record'], ...initial[range.split('!')[0]].map(item => [item.id, JSON.stringify(item)])],
        })) }),
      },
      batchUpdate: ({ requests }) => calls.push(requests),
    },
  };
  const store = createSheetStore(service, 'private-synthetic-id');
  store.initialize();
  const created = calls[0].filter(item => item.addSheet).map(item => item.addSheet.properties);
  assert.deepEqual(created.map(item => item.title), tabs);
  assert.equal(calls[0].at(-1).deleteSheet.sheetId, 0);
  metadata = created;
  assert.throws(store.initialize, /already exist/);
  const before = store.read(['Settings', 'Scores']);
  const after = {
    Settings: [{ ...before.Settings[0], version: 1 }],
    Scores: [{ id: '0007:item', rawScore: 0, version: 1 }],
  };
  store.commit(before, after, { AuditLogs: [{ id: 'operation-1' }] });
  assert.equal(calls.length, 2);
  const title = sheetId => metadata.find(sheet => sheet.sheetId === sheetId).title;
  assert.deepEqual(calls[1].filter(item => item.updateCells).map(({ updateCells }) => title(updateCells.start.sheetId)),
    ['Settings', 'Scores']);
  const [append] = calls[1].filter(item => item.appendCells);
  assert.equal(title(append.appendCells.sheetId), 'AuditLogs');
  assert.deepEqual(append.appendCells.rows[0].values.map(value => value.userEnteredValue.stringValue),
    ['operation-1', JSON.stringify({ id: 'operation-1' })]);
});

test('recent receipts read only the last rows of the grid and skip blank rows', () => {
  const ranges = [];
  const rows = Array.from({ length: 700 }, (_, index) => ({ id: 'op-' + index }));
  const service = {
    Spreadsheets: {
      get: () => ({ sheets: [{ properties: { sheetId: 9, title: 'AuditLogs', gridProperties: { rowCount: 701 } } }] }),
      Values: {
        get: (_id, range) => {
          ranges.push(range);
          const [, first, last] = range.match(/A(\d+):B(\d+)/).map(Number);
          return { values: [...rows.slice(first - 2, last - 1).map(row => [row.id, JSON.stringify(row)]), ['', '']] };
        },
      },
    },
  };
  const recent = createSheetStore(service, 'private-synthetic-id').recent('AuditLogs', 500);
  assert.deepEqual(ranges, ['AuditLogs!A202:B701']);
  assert.equal(recent.length, 500);
  assert.equal(recent.at(-1).id, 'op-699');
});

// GAS-BUG-001: initialize() creates 200-row grids and appendCells writes after the last row with data,
// so the grid end is not the last record until the log outgrows the grid.
test('recent rows come from the last data rows when the grid is larger than the log', () => {
  const store = createSyntheticSheetStore(initialDatabase());
  const append = count => {
    const settings = store.read(['Settings']);
    for (let index = 0; index < count; index++) {
      const id = 'op-' + String(store.service.grid('AuditLogs').dataRows).padStart(5, '0');
      store.commit(settings, settings, { AuditLogs: [{ id, action: 'portal.set' }] });
    }
  };
  append(30);
  assert.deepEqual(store.service.grid('AuditLogs'), { rowCount: 200, dataRows: 31 });
  assert.deepEqual(store.recent('AuditLogs', 100).map(row => row.id).slice(0, 2), ['op-00001', 'op-00002']);
  assert.equal(store.recent('AuditLogs', 100).length, 30);
  assert.equal(store.recent('AuditLogs', 500).length, 30);
  assert.equal(store.recent('AuditLogs', 10).at(-1).id, 'op-00030');

  append(220);
  assert.deepEqual(store.service.grid('AuditLogs'), { rowCount: 251, dataRows: 251 });
  assert.deepEqual(store.recent('AuditLogs', 100).map(row => row.id).slice(0, 1), ['op-00151']);
  assert.equal(store.recent('AuditLogs', 100).at(-1).id, 'op-00250');

  store.service.extendGrid('AuditLogs', 800); // e.g. rows added by hand in the Sheets editor
  const receipts = store.recent('AuditLogs', 500);
  assert.equal(receipts.length, 250);
  assert.deepEqual([receipts[0].id, receipts.at(-1).id], ['op-00001', 'op-00250']);
  assert.equal(store.recent('AuditLogs', 100).at(-1).id, 'op-00250');
});

test('audit.list and retried writes read receipts from a fresh 200-row Sheets grid', () => {
  const store = createSyntheticSheetStore(initialDatabase());
  let state = initialAuth();
  const salt = randomBytes(16).toString('hex');
  const password = randomBytes(12).toString('hex');
  const auth = createAuth({
    verifier: passwordVerifier(password, salt), salt, key: randomBytes(32).toString('hex'),
    read: () => state, write: next => { state = next; },
  });
  const dispatch = createApplication({ store, auth });
  const token = dispatch({ version: 1, action: 'admin.login', payload: { password } }).data.token;
  const call = (action, payload = {}) => dispatch({ version: 1, action, payload, token });
  const portal = { enabled: true, operationId: 'synthetic-op-0001', revision: 0 };
  assert.equal(call('portal.set', portal).data.reconciled, false);
  assert.equal(call('portal.set', { enabled: false, operationId: 'synthetic-op-0002', revision: 1 }).ok, true);
  assert.deepEqual(call('audit.list').data.entries.map(entry => entry.action), ['portal.set', 'portal.set']);
  assert.equal(call('portal.set', portal).data.reconciled, true);
  assert.equal(store.read(['Settings']).Settings[0].version, 2);
  assert.equal(dispatch({ version: 1, action: 'audit.list', payload: {} }).error.code, 'UNAUTHORIZED');
});

test('owner diagnostics exercise the contracts and restore the empty synthetic fixture', () => {
  const store = createMemoryStore(initialDatabase());
  const facts = diagnose(store, randomBytes(32).toString('hex'), randomBytes(16).toString('hex'));
  assert.equal(facts.syntheticChecksPassed, true);
  assert.deepEqual(store.state(), initialDatabase());
});
