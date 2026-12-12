import { sanitizeSpreadsheetText } from './export-builder.js';

function assertExportableMatrix(matrix) {
  if (!matrix || matrix.canExport !== true) {
    const firstError = Array.isArray(matrix?.errors) && matrix.errors.length > 0
      ? matrix.errors[0]
      : 'ข้อมูลยังไม่พร้อมสำหรับส่งออก กรุณาตรวจสอบคอลัมน์และนักเรียนที่เลือก';
    throw new Error(firstError);
  }
  if (!Array.isArray(matrix.headers) || matrix.headers.length === 0) {
    throw new Error('กรุณาเลือกอย่างน้อย 1 คอลัมน์สำหรับส่งออก');
  }
  if (!Array.isArray(matrix.rows) || matrix.rows.length === 0) {
    throw new Error('ไม่พบนักเรียนสำหรับส่งออก');
  }
}

function escapeCsvField(rawText) {
  const str = String(rawText ?? '');
  if (str.includes('"') || str.includes(',') || str.includes('\r') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatCellForCsv(cell) {
  if (!cell || cell.rawValue === null || cell.rawValue === undefined) {
    return '';
  }
  if (cell.valueType === 'number' && typeof cell.rawValue === 'number' && Number.isFinite(cell.rawValue)) {
    const cleanNum = Object.is(cell.rawValue, -0) ? 0 : cell.rawValue;
    return String(cleanNum);
  }
  const safeText = sanitizeSpreadsheetText(String(cell.rawValue));
  return escapeCsvField(safeText);
}

export function serializeMatrixToCsv(matrix) {
  assertExportableMatrix(matrix);

  const lines = [];
  const headerLine = matrix.headers
    .map((header) => escapeCsvField(sanitizeSpreadsheetText(String(header ?? ''))))
    .join(',');
  lines.push(headerLine);

  for (const row of matrix.rows) {
    const cells = Array.isArray(row?.cells) ? row.cells : [];
    const line = matrix.headers
      .map((_, colIdx) => formatCellForCsv(cells[colIdx]))
      .join(',');
    lines.push(line);
  }

  return `\uFEFF${lines.join('\r\n')}`;
}

function buildWorksheetFromSheet(headers, rows, xlsxModule) {
  const ws = {};
  const colCount = headers.length;
  const rowCount = rows.length;
  const maxCharWidths = headers.map((h) => Math.max(8, Math.min(36, String(h || '').length + 4)));

  for (let c = 0; c < colCount; c += 1) {
    const safeHeader = sanitizeSpreadsheetText(String(headers[c] ?? ''));
    const addr = xlsxModule.utils.encode_cell({ r: 0, c });
    ws[addr] = { t: 's', v: safeHeader };
  }

  for (let r = 0; r < rowCount; r += 1) {
    const rowCells = Array.isArray(rows[r]?.cells) ? rows[r].cells : [];
    for (let c = 0; c < colCount; c += 1) {
      const cell = rowCells[c];
      if (!cell || cell.rawValue === null || cell.rawValue === undefined) {
        // Leave cell omitted so Excel treats it as truly blank (distinct from numeric 0)
        continue;
      }

      const addr = xlsxModule.utils.encode_cell({ r: r + 1, c });
      if (cell.valueType === 'string_id') {
        const safeId = sanitizeSpreadsheetText(String(cell.rawValue));
        ws[addr] = { t: 's', v: safeId, z: '@' };
        maxCharWidths[c] = Math.max(maxCharWidths[c], Math.min(24, safeId.length + 3));
      } else if (
        cell.valueType === 'number' &&
        typeof cell.rawValue === 'number' &&
        Number.isFinite(cell.rawValue)
      ) {
        const cleanNum = Object.is(cell.rawValue, -0) ? 0 : cell.rawValue;
        ws[addr] = { t: 'n', v: cleanNum };
        maxCharWidths[c] = Math.max(maxCharWidths[c], Math.min(18, String(cleanNum).length + 3));
      } else {
        const safeText = sanitizeSpreadsheetText(String(cell.rawValue));
        ws[addr] = { t: 's', v: safeText };
        maxCharWidths[c] = Math.max(maxCharWidths[c], Math.min(40, safeText.length + 3));
      }
    }
  }

  ws['!ref'] = xlsxModule.utils.encode_range({
    s: { r: 0, c: 0 },
    e: { r: rowCount, c: Math.max(0, colCount - 1) },
  });
  ws['!cols'] = maxCharWidths.map((wch) => ({ wch }));
  return ws;
}

export function buildXlsxWorkbook(matrix, xlsxModule) {
  assertExportableMatrix(matrix);
  if (
    !xlsxModule ||
    typeof xlsxModule.write !== 'function' ||
    typeof xlsxModule.utils?.book_new !== 'function' ||
    typeof xlsxModule.utils?.book_append_sheet !== 'function' ||
    typeof xlsxModule.utils?.encode_cell !== 'function' ||
    typeof xlsxModule.utils?.encode_range !== 'function'
  ) {
    throw new Error('SheetJS module is unavailable');
  }

  const wb = xlsxModule.utils.book_new();
  const sheets = Array.isArray(matrix.sheets) && matrix.sheets.length > 0
    ? matrix.sheets
    : [{ sheetName: 'Scores', rows: matrix.rows }];

  for (const sheet of sheets) {
    const ws = buildWorksheetFromSheet(matrix.headers, sheet.rows || [], xlsxModule);
    xlsxModule.utils.book_append_sheet(wb, ws, sheet.sheetName);
  }
  return wb;
}

export function serializeMatrixToXlsxBytes(matrix, xlsxModule) {
  const wb = buildXlsxWorkbook(matrix, xlsxModule);
  const raw = xlsxModule.write(wb, {
    bookType: 'xlsx',
    type: 'array',
    compression: true,
  });
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
}
