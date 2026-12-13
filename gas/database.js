export const tabs = Object.freeze([
  'Settings', 'Courses', 'Classrooms', 'Students', 'Chapters', 'Assessments',
  'Scores', 'GradingPolicy', 'ExportPresets', 'AuditLogs',
]);
export const headers = ['id', 'record'];
export const recentReceipts = 500;

export const initialDatabase = () => ({
  ...Object.fromEntries(tabs.map(tab => [tab, []])),
  Settings: [{ id: 'system', schoolName: '', portalEnabled: false, restoring: false, version: 0 }],
});

export function decodeRows(values, tab) {
  if (values?.[0]?.[0] !== headers[0] || values[0][1] !== headers[1]) {
    throw new Error('Missing schema: ' + tab);
  }
  return decodeRecords(values.slice(1), tab);
}

function decodeRecords(values, tab, skipBlank = false) {
  const seen = new Set();
  return values.filter(row => !skipBlank || row?.[0] !== undefined && row[0] !== '').map(([id, entry]) => {
    const row = JSON.parse(entry);
    if (typeof id !== 'string' || !id || seen.has(id) || !row || row.id !== id) {
      throw new Error('Invalid row: ' + tab);
    }
    seen.add(id);
    return row;
  });
}

const cell = stringValue => ({ userEnteredValue: { stringValue } });
const recordCells = record => ({ values: [cell(record.id), cell(JSON.stringify(record))] });
export function sheetUpdates(sheetId, before, after) {
  const requests = [];
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (JSON.stringify(before[index]) === JSON.stringify(after[index])) continue;
    const record = after[index];
    requests.push({
      updateCells: {
        start: { sheetId, rowIndex: index + 1, columnIndex: 0 },
        rows: [record ? recordCells(record) : { values: [{}, {}] }],
        fields: 'userEnteredValue',
      },
    });
  }
  return requests;
}

export function createSheetStore(sheets, spreadsheetId) {
  function properties() {
    return sheets.Spreadsheets.get(spreadsheetId, {
      fields: 'sheets(properties(sheetId,title,gridProperties(rowCount)))',
    }).sheets.map(sheet => sheet.properties);
  }

  return {
    read(names) {
      const result = sheets.Spreadsheets.Values.batchGet(spreadsheetId, {
        ranges: names.map(tab => tab + '!A:B'),
        valueRenderOption: 'UNFORMATTED_VALUE',
      });
      return Object.fromEntries(names.map((tab, index) => [
        tab, decodeRows(result.valueRanges[index]?.values, tab),
      ]));
    },
    // Reads only the last rows of an append-only tab, so receipts do not slow every request as they grow.
    // The grid can end below the data (tabs start at 200 rows and appendCells writes after the last row
    // with data), so windows of `count` rows are read back from the grid end until `count` records are found.
    recent(tab, count) {
      const sheet = properties().find(item => item.title === tab);
      if (!sheet) throw new Error('Missing schema: ' + tab);
      const windows = [];
      let found = 0;
      for (let last = sheet.gridProperties.rowCount; last >= 2 && found < count;) {
        const first = Math.max(2, last - count + 1);
        const values = sheets.Spreadsheets.Values.get(spreadsheetId, tab + '!A' + first + ':B' + last, {
          valueRenderOption: 'UNFORMATTED_VALUE',
        }).values ?? [];
        windows.unshift(values);
        found += values.filter(row => row?.[0] !== undefined && row[0] !== '').length;
        last = first - 1;
      }
      return decodeRecords(windows.flat(), tab, true).slice(-count);
    },
    commit(before, after, appended = {}) {
      const changed = Object.keys(after).filter(tab => JSON.stringify(before[tab]) !== JSON.stringify(after[tab]));
      const appendTabs = Object.keys(appended).filter(tab => appended[tab].length);
      if (!changed.length && !appendTabs.length) return;
      const grid = new Map(properties().map(sheet => [sheet.title, sheet]));
      const requests = changed.flatMap(tab => {
        const { sheetId, gridProperties: { rowCount } } = grid.get(tab);
        const length = after[tab].length + 1;
        const expansion = length > rowCount
          ? [{ appendDimension: { sheetId, dimension: 'ROWS', length: length - rowCount } }]
          : [];
        return [...expansion, ...sheetUpdates(sheetId, before[tab], after[tab])];
      });
      for (const tab of appendTabs) {
        requests.push({ appendCells: {
          sheetId: grid.get(tab).sheetId, rows: appended[tab].map(recordCells), fields: 'userEnteredValue',
        } });
      }
      sheets.Spreadsheets.batchUpdate({ requests }, spreadsheetId);
    },
    initialize() {
      const sheetsByTitle = properties();
      if (sheetsByTitle.some(sheet => tabs.includes(sheet.title))) {
        throw new Error('Application tabs already exist');
      }
      const ids = new Set(sheetsByTitle.map(sheet => sheet.sheetId));
      let nextId = 0;
      const initial = initialDatabase();
      const requests = tabs.flatMap(tab => {
        while (ids.has(nextId)) nextId++;
        const sheetId = nextId++;
        return [
          { addSheet: { properties: { sheetId, title: tab, gridProperties: {
            rowCount: 200, columnCount: 2, frozenRowCount: 1,
          } } } },
          { updateCells: {
            start: { sheetId, rowIndex: 0, columnIndex: 0 },
            rows: [{ values: headers.map(cell) }],
            fields: 'userEnteredValue',
          } },
          ...sheetUpdates(sheetId, [], initial[tab]),
        ];
      });
      if (sheetsByTitle.length === 1) {
        const sheetId = sheetsByTitle[0].sheetId;
        const range = "'" + sheetsByTitle[0].title.replace(/'/g, "''") + "'";
        const contents = sheets.Spreadsheets.Values.get(spreadsheetId, range).values ?? [];
        if (!contents.length) requests.push({ deleteSheet: { sheetId } });
      }
      sheets.Spreadsheets.batchUpdate({ requests }, spreadsheetId);
    },
  };
}
