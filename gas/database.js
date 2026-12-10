export const tabs = Object.freeze([
  'Settings', 'Courses', 'Classrooms', 'Students', 'Chapters', 'Assessments',
  'Scores', 'GradingPolicy', 'ExportPresets', 'AuditLogs',
]);
export const headers = ['id', 'record'];
export const initialDatabase = () => ({
  ...Object.fromEntries(tabs.map(tab => [tab, []])),
  Settings: [{ id: 'system', schoolName: '', portalEnabled: false, restoring: false, version: 0 }],
});

export function decodeRows(values, tab) {
  if (values?.[0]?.[0] !== headers[0] || values[0][1] !== headers[1]) {
    throw new Error('Missing schema: ' + tab);
  }
  const seen = new Set();
  return values.slice(1).map(([id, entry]) => {
    const row = JSON.parse(entry);
    if (typeof id !== 'string' || !id || seen.has(id) || !row || row.id !== id) {
      throw new Error('Invalid row: ' + tab);
    }
    seen.add(id);
    return row;
  });
}

const cell = stringValue => ({ userEnteredValue: { stringValue } });
export function sheetUpdates(sheetId, before, after) {
  const requests = [];
  for (let index = 0; index < Math.max(before.length, after.length); index++) {
    if (JSON.stringify(before[index]) === JSON.stringify(after[index])) continue;
    const record = after[index];
    requests.push({
      updateCells: {
        start: { sheetId, rowIndex: index + 1, columnIndex: 0 },
        rows: [{ values: record ? [cell(record.id), cell(JSON.stringify(record))] : [{}, {}] }],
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
    commit(before, after) {
      const changed = Object.keys(after).filter(tab => JSON.stringify(before[tab]) !== JSON.stringify(after[tab]));
      if (!changed.length) return;
      const grid = new Map(properties().map(sheet => [sheet.title, sheet]));
      const requests = changed.flatMap(tab => {
        const { sheetId, gridProperties: { rowCount } } = grid.get(tab);
        const length = after[tab].length + 1;
        const expansion = length > rowCount
          ? [{ appendDimension: { sheetId, dimension: 'ROWS', length: length - rowCount } }]
          : [];
        return [...expansion, ...sheetUpdates(sheetId, before[tab], after[tab])];
      });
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
