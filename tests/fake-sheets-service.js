// In-memory stand-in for the subset of the Sheets Advanced Service that gas/database.js uses, following
// the documented Google behaviour that the memory store does not model:
// - a tab has a fixed grid (rowCount) that can be larger than its data; new tabs start at 200 rows;
// - values responses omit trailing empty rows and cells, and omit `values` when the range is empty;
// - appendCells writes after the last row with data and adds grid rows only when needed;
// - a range or updateCells outside the grid is an error; a batchUpdate applies all requests or none.
// https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets/request#appendcellsrequest
// https://developers.google.com/workspace/sheets/api/reference/rest/v4/spreadsheets.values#ValueRange
import { createSheetStore, tabs } from '../gas/database.js';

const columns = 2;

export function createFakeSheetsService() {
  let sheets = [{ sheetId: 0, title: 'Sheet1', rowCount: 1000, rows: [] }];

  const byTitle = title => {
    const sheet = sheets.find(item => item.title === title);
    if (!sheet) throw new Error('Unable to parse range: ' + title);
    return sheet;
  };
  const byId = (list, sheetId) => {
    const sheet = list.find(item => item.sheetId === sheetId);
    if (!sheet) throw new Error('No grid with id: ' + sheetId);
    return sheet;
  };
  const filled = row => row.some(value => value !== '');
  const lastDataRow = sheet => {
    for (let index = sheet.rows.length - 1; index >= 0; index--) if (sheet.rows[index] && filled(sheet.rows[index])) return index;
    return -1;
  };
  const trim = rows => {
    const out = rows.map(row => {
      const cells = [...(row ?? [])];
      while (cells.length && cells.at(-1) === '') cells.pop();
      return cells;
    });
    while (out.length && !out.at(-1).length) out.pop();
    return out;
  };

  function values(range) {
    const match = range.match(/^(?:'((?:[^']|'')+)'|([^!]+))(?:!A(\d*):B(\d*))?$/);
    if (!match) throw new Error('Unable to parse range: ' + range);
    const sheet = byTitle(match[1]?.replace(/''/g, "'") ?? match[2]);
    const first = match[3] ? Number(match[3]) : 1;
    const last = match[4] ? Number(match[4]) : sheet.rowCount;
    if (first < 1 || last < first || last > sheet.rowCount) throw new Error('Range exceeds grid limits: ' + range);
    const rows = trim(Array.from({ length: last - first + 1 }, (_, index) => sheet.rows[first - 1 + index]));
    return rows.length ? { range, values: rows } : { range };
  }

  const text = cell => cell?.userEnteredValue?.stringValue ?? '';
  function writeRow(sheet, rowIndex, columnIndex, row) {
    if (rowIndex >= sheet.rowCount || columnIndex + row.values.length > columns) {
      throw new Error('Request exceeds grid limits: ' + sheet.title);
    }
    const target = [...(sheet.rows[rowIndex] ?? Array(columns).fill(''))];
    row.values.forEach((cell, offset) => { target[columnIndex + offset] = text(cell); });
    sheet.rows[rowIndex] = target;
  }

  function apply(list, request) {
    const [kind, body] = Object.entries(request)[0];
    switch (kind) {
      case 'addSheet': {
        const { sheetId, title, gridProperties } = body.properties;
        if (list.some(sheet => sheet.sheetId === sheetId || sheet.title === title)) throw new Error('Duplicate sheet: ' + title);
        list.push({ sheetId, title, rowCount: gridProperties.rowCount, rows: [] });
        return list;
      }
      case 'deleteSheet':
        byId(list, body.sheetId);
        return list.filter(sheet => sheet.sheetId !== body.sheetId);
      case 'appendDimension':
        if (body.dimension !== 'ROWS' || !(body.length > 0)) throw new Error('Unsupported appendDimension');
        byId(list, body.sheetId).rowCount += body.length;
        return list;
      case 'updateCells': {
        const sheet = byId(list, body.start.sheetId);
        body.rows.forEach((row, offset) => writeRow(sheet, body.start.rowIndex + offset, body.start.columnIndex, row));
        return list;
      }
      case 'appendCells': {
        const sheet = byId(list, body.sheetId);
        const start = lastDataRow(sheet) + 1;
        sheet.rowCount = Math.max(sheet.rowCount, start + body.rows.length);
        body.rows.forEach((row, offset) => writeRow(sheet, start + offset, 0, row));
        return list;
      }
      default:
        throw new Error('Unsupported request: ' + kind);
    }
  }

  const service = {
    Spreadsheets: {
      get: () => ({ sheets: sheets.map(({ sheetId, title, rowCount }) =>
        ({ properties: { sheetId, title, gridProperties: { rowCount } } })) }),
      Values: {
        get: (_id, range) => values(range),
        batchGet: (_id, { ranges }) => ({ valueRanges: ranges.map(values) }),
      },
      batchUpdate({ requests }) {
        sheets = requests.reduce(apply, structuredClone(sheets));
        return {};
      },
    },
    // Test helpers, not part of the Google service.
    grid: title => ({ rowCount: byTitle(title).rowCount, dataRows: lastDataRow(byTitle(title)) + 1 }),
    extendGrid(title, rows) { byTitle(title).rowCount += rows; },
  };
  return service;
}

// A Sheets store initialized the way initializeDatabase does it, then filled through the adapter's own commit.
export function createSyntheticSheetStore(database) {
  const service = createFakeSheetsService();
  const store = createSheetStore(service, 'synthetic-spreadsheet');
  store.initialize();
  store.commit(store.read(tabs), Object.fromEntries(tabs.map(tab => [tab, database[tab]])));
  return Object.assign(store, { service, state: () => store.read(tabs) });
}
