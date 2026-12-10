import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { diagnose } from '../gas/diagnostics.js';
import { createSheetStore, initialDatabase, tabs } from '../gas/database.js';
import { csvText, parseRoster, xlsxBytes } from '../src/files.js';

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
  const before = store.read(['Settings', 'Scores', 'AuditLogs']);
  const after = {
    Settings: [{ ...before.Settings[0], version: 1 }],
    Scores: [{ id: '0007:item', rawScore: 0, version: 1 }],
    AuditLogs: [{ id: 'operation-1' }],
  };
  store.commit(before, after);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1].map(({ updateCells }) => metadata.find(sheet => sheet.sheetId === updateCells.start.sheetId).title),
    ['Settings', 'Scores', 'AuditLogs']);
});

function excelWorksheet(bytes) {
  const view = new DataView(bytes.buffer);
  const decoder = new TextDecoder();
  let start = 0;
  while (view.getUint32(start, true) === 0x04034b50) {
    const length = view.getUint32(start + 18, true);
    const names = view.getUint16(start + 26, true);
    const data = start + 30 + names;
    const name = decoder.decode(bytes.subarray(start + 30, data));
    if (name === 'xl/worksheets/sheet1.xml') return decoder.decode(bytes.subarray(data, data + length));
    start = data + length;
  }
  throw new Error('Worksheet missing');
}

test('CSV roster preserves leading zeroes and exports neutralize formulas and distinguish numeric zero', () => {
  const rows = parseRoster('รหัสนักเรียน,เลขที่,ชื่อ\n0007,1,"ชื่อ, ทดสอบ"', 'room');
  assert.equal(rows[0].id, '0007');
  assert.equal(rows[0].fields.fullName, 'ชื่อ, ทดสอบ');
  assert.throws(() => parseRoster('0007,1,One\n0007,2,Two', 'room'));
  assert.match(csvText(['ID', 'Score', 'Name'], [['0007', 0, '=2+3']]), /"0007","0","'=2\+3"/);
  const worksheet = excelWorksheet(xlsxBytes(['ID', 'Earned', 'Blank', 'Name'], [['0007', 0, null, '=2+3']]));
  assert.match(worksheet, /<c r="A2" t="inlineStr"><is><t xml:space="preserve">0007/);
  assert.match(worksheet, /<c r="B2"><v>0<\/v><\/c><c r="C2"\/>/);
  assert.match(worksheet, /<c r="D2" t="inlineStr"/);
  assert.doesNotMatch(worksheet, /<f>/);
});

test('owner diagnostics exercise the contracts and restore the empty synthetic fixture', () => {
  let state = initialDatabase();
  const store = {
    read: names => structuredClone(Object.fromEntries(names.map(tab => [tab, state[tab]]))),
    commit: (before, after) => { state = structuredClone(after); },
  };
  const facts = diagnose(store, randomBytes(32).toString('hex'), randomBytes(16).toString('hex'));
  assert.equal(facts.syntheticChecksPassed, true);
  assert.deepEqual(state, initialDatabase());
});
