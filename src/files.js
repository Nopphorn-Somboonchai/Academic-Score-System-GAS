const utf8 = new TextEncoder();
export function download(name, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseRoster(text, classroomId) {
  const source = text.replace(/^\uFEFF/, '').trim();
  const delimiter = source.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], value = '', state = 'start';
  for (let index = 0; index <= source.length; index++) {
    const character = source[index] ?? '\n';
    if (state === 'quoted') {
      if (character === '"' && source[index + 1] === '"') { value += '"'; index++; }
      else if (character === '"') state = 'closed';
      else value += character;
    } else if (character === delimiter || character === '\n') {
      row.push(value.replace(/\r$/, '').trim());
      value = '';
      state = 'start';
      if (character === '\n') { if (row.some(Boolean)) rows.push(row); row = []; }
    } else if (state === 'start' && character === '"') {
      state = 'quoted';
    } else if (character !== '\r') {
      if (state === 'closed' || character === '"') throw new Error('รูปแบบเครื่องหมายคำพูดในไฟล์รายชื่อไม่ถูกต้อง');
      value += character;
      state = 'unquoted';
    }
  }
  if (state === 'quoted') throw new Error('เครื่องหมายคำพูดในไฟล์รายชื่อไม่ครบ');
  if (['studentid', 'student_id', 'รหัสนักเรียน'].includes(rows[0]?.[0]?.toLowerCase())) rows.shift();
  if (!classroomId || !rows.length || rows.length > 150 || new Set(rows.map(row => row[0])).size !== rows.length ||
      rows.some(([id, number, name, ...extra]) => !/^\d{1,20}$/.test(id) || !/^\d{1,4}$/.test(number ?? '') ||
        Number(number) === 0 || !name || name.length > 120 || extra.length)) {
    throw new Error('ตรวจรหัสนักเรียน เลขที่ ชื่อ และจำนวนรายชื่อก่อนนำเข้า รหัสต้องไม่ซ้ำและนำเข้าได้ครั้งละไม่เกิน 150 คน');
  }
  return rows.map(([id, number, fullName]) => ({ id, fields: { classroomId, number: Number(number), fullName, active: true } }));
}

export function csvText(headers, rows) {
  return '\uFEFF' + [headers, ...rows].map(row => row.map(value => {
    let text = String(value ?? '');
    // Spreadsheet software interprets some leading characters as formulas even inside CSV quotes.
    if (typeof value === 'string' && (/^\s*[=+@-]/.test(text) || /^[\t\r\n]/.test(text))) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n');
}

const xml = text => String(text).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/[<>&]/g,
  character => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[character]);
const header = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const sheetNs = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const relationshipNs = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const packageNs = 'http://schemas.openxmlformats.org/package/2006';

function zip(files) {
  const parts = [];
  const index = [];
  let offset = 0;
  for (const [name, body] of Object.entries(files)) {
    const nameBytes = utf8.encode(name);
    const bodyBytes = utf8.encode(body);
    let crc = -1;
    for (const byte of bodyBytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    crc = (crc ^ -1) >>> 0;
    const local = new Uint8Array(30);
    const record = new DataView(local.buffer);
    record.setUint32(0, 0x04034b50, true);
    record.setUint16(4, 20, true);
    record.setUint16(12, 33, true);
    record.setUint32(14, crc, true);
    record.setUint32(18, bodyBytes.length, true);
    record.setUint32(22, bodyBytes.length, true);
    record.setUint16(26, nameBytes.length, true);
    const central = new Uint8Array(46);
    const directory = new DataView(central.buffer);
    directory.setUint32(0, 0x02014b50, true);
    directory.setUint16(4, 20, true);
    central.set(local.subarray(4, 30), 6);
    directory.setUint32(42, offset, true);
    parts.push(local, nameBytes, bodyBytes);
    index.push(central, nameBytes);
    offset += local.length + nameBytes.length + bodyBytes.length;
  }
  const end = new Uint8Array(22);
  const footer = new DataView(end.buffer);
  footer.setUint32(0, 0x06054b50, true);
  footer.setUint16(8, index.length / 2, true);
  footer.setUint16(10, index.length / 2, true);
  footer.setUint32(12, index.reduce((sum, part) => sum + part.length, 0), true);
  footer.setUint32(16, offset, true);
  const all = [...parts, ...index, end];
  const result = new Uint8Array(all.reduce((sum, part) => sum + part.length, 0));
  let position = 0;
  for (const part of all) {
    result.set(part, position);
    position += part.length;
  }
  return result;
}

function columnName(index) {
  let value = index + 1;
  let name = '';
  while (value > 0) {
    value--;
    name = String.fromCharCode(65 + value % 26) + name;
    value = Math.floor(value / 26);
  }
  return name;
}

export function xlsxBytes(headers, rows) {
  const worksheet = [headers, ...rows].map((row, index) => '<row r="' + (index + 1) + '">' +
    row.map((value, column) => {
      const reference = columnName(column) + (index + 1);
      if (value === null) return '<c r="' + reference + '"/>';
      return '<c r="' + reference + '"' + (typeof value === 'number' ? '><v>' + value + '</v></c>' :
        ' t="inlineStr"><is><t xml:space="preserve">' + xml(value) + '</t></is></c>');
    }).join('') + '</row>').join('');
  const relationship = (kind, target) => '<Relationships xmlns="' + packageNs + '/relationships"><Relationship Id="rId1" Type="' +
    relationshipNs + '/' + kind + '" Target="' + target + '"/></Relationships>';
  return zip({
    '[Content_Types].xml': header + '<Types xmlns="' + packageNs + '/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels': header + relationship('officeDocument', 'xl/workbook.xml'),
    'xl/workbook.xml': header + '<workbook xmlns="' + sheetNs + '" xmlns:r="' + relationshipNs +
      '"><sheets><sheet name="คะแนน" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': header + relationship('worksheet', 'worksheets/sheet1.xml'),
    'xl/worksheets/sheet1.xml': header + '<worksheet xmlns="' + sheetNs + '"><sheetData>' + worksheet + '</sheetData></worksheet>',
  });
}

export function exportFile(format, headers, rows) {
  if (format === 'xlsx') download('academic-scores.xlsx', xlsxBytes(headers, rows),
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  else download('academic-scores.csv', csvText(headers, rows), 'text/csv;charset=utf-8');
}
