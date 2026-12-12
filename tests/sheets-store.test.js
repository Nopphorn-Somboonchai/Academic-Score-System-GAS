import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { diagnose } from '../gas/diagnostics.js';
import { createSheetStore, initialDatabase, tabs } from '../gas/database.js';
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

test('owner diagnostics exercise the contracts and restore the empty synthetic fixture', () => {
  const store = createMemoryStore(initialDatabase());
  const facts = diagnose(store, randomBytes(32).toString('hex'), randomBytes(16).toString('hex'));
  assert.equal(facts.syntheticChecksPassed, true);
  assert.deepEqual(store.state(), initialDatabase());
});
