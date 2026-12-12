import { normalizeClassroomNameKey, validateStudentInput } from './validation.js';

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 1000;

export const IMPORT_ROW_STATUS = Object.freeze({
  VALID: 'valid',
  CONFLICT: 'conflict',
  DUPLICATE_IN_FILE: 'duplicate_in_file',
  ERROR: 'error',
});

function isBlankRow(row) {
  if (!Array.isArray(row) || row.length === 0) {
    return true;
  }
  return row.every((cell) => String(cell ?? '').trim() === '');
}

function splitHeaderAndRows(matrix) {
  const nonEmpty = matrix
    .map((row) => (Array.isArray(row) ? row.map((cell) => String(cell ?? '')) : []))
    .filter((row) => !isBlankRow(row));

  if (nonEmpty.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = nonEmpty[0].map((cell) => cell.trim());
  const rows = nonEmpty.slice(1);
  return { headers, rows };
}

export function parseCsvText(rawText) {
  if (typeof rawText !== 'string' || rawText.length === 0) {
    return { headers: [], rows: [] };
  }

  const text = rawText.charCodeAt(0) === 0xfeff ? rawText.slice(1) : rawText;
  const matrix = [];
  let currentRow = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (currentField.length === 0) {
        inQuotes = true;
      } else {
        currentField += ch;
      }
    } else if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField);
      matrix.push(currentRow);
      currentRow = [];
      currentField = '';
    } else if (ch === '\n') {
      currentRow.push(currentField);
      matrix.push(currentRow);
      currentRow = [];
      currentField = '';
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    matrix.push(currentRow);
  }

  return splitHeaderAndRows(matrix);
}

export function parseExcelArrayBuffer(arrayBuffer, xlsxModule, { sheetName = null } = {}) {
  if (!xlsxModule || typeof xlsxModule.read !== 'function' || !xlsxModule.utils?.sheet_to_json) {
    throw new Error('SheetJS module is unavailable');
  }

  const workbook = xlsxModule.read(arrayBuffer, {
    type: 'array',
    cellText: true,
    cellNF: true,
  });

  const sheetNames = Array.isArray(workbook?.SheetNames) ? [...workbook.SheetNames] : [];
  if (sheetNames.length === 0) {
    return { sheetNames: [], selectedSheet: null, headers: [], rows: [] };
  }

  const selectedSheet =
    typeof sheetName === 'string' && sheetNames.includes(sheetName) ? sheetName : sheetNames[0];
  const sheet = workbook.Sheets?.[selectedSheet];
  if (!sheet) {
    return { sheetNames, selectedSheet, headers: [], rows: [] };
  }

  const rawMatrix = xlsxModule.utils.sheet_to_json(sheet, {
    header: 1,
    raw: false,
    defval: '',
  });
  const { headers, rows } = splitHeaderAndRows(rawMatrix);
  return {
    sheetNames,
    selectedSheet,
    headers,
    rows,
  };
}

function normalizeHeaderToken(header) {
  return String(header || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_\-/.():]/g, '');
}

const HEADER_MATCHERS = Object.freeze({
  studentId: [
    'รหัสนักเรียน',
    'รหัสประจำตัวนักเรียน',
    'รหัสประจำตัว',
    'รหัส',
    'studentid',
    'studentcode',
    'sid',
    'id',
  ],
  fullName: [
    'ชื่อนามสกุล',
    'ชื่อสกุล',
    'ชื่อนักเรียน',
    'ชื่อเต็ม',
    'ชื่อ',
    'fullname',
    'studentname',
    'name',
  ],
  classroom: ['ห้องเรียน', 'ชั้นเรียน', 'ห้อง', 'ชั้น', 'classroomid', 'classroom', 'room', 'class'],
  number: ['เลขที่', 'ลำดับที่', 'ลำดับ', 'studentnumber', 'number', 'rollno', 'roll', 'seat', 'no'],
});

export function suggestColumnMapping(headers = []) {
  const normalized = headers.map((h) => normalizeHeaderToken(h));
  const used = new Set();
  const result = {
    studentId: null,
    fullName: null,
    classroom: null,
    number: null,
  };

  // Match exact tokens first in priority order (classroom before studentId so "classroomid" doesn't collide)
  const fieldOrder = ['classroom', 'studentId', 'fullName', 'number'];

  for (const field of fieldOrder) {
    const candidates = HEADER_MATCHERS[field];
    let foundIndex = null;

    for (const token of candidates) {
      const idx = normalized.findIndex((hdr, index) => !used.has(index) && hdr === token);
      if (idx !== -1) {
        foundIndex = idx;
        break;
      }
    }

    if (foundIndex === null) {
      for (const token of candidates) {
        if (token.length < 3) {
          continue;
        }
        const idx = normalized.findIndex((hdr, index) => !used.has(index) && hdr.includes(token));
        if (idx !== -1) {
          foundIndex = idx;
          break;
        }
      }
    }

    if (foundIndex !== null) {
      result[field] = foundIndex;
      used.add(foundIndex);
    }
  }

  return result;
}

function getCellValue(row, colIndex) {
  if (!Number.isInteger(colIndex) || colIndex < 0 || !Array.isArray(row)) {
    return '';
  }
  const value = row[colIndex];
  return value === null || value === undefined ? '' : String(value);
}

export function buildRosterImportPreview({
  headers = [],
  rows = [],
  mapping = {},
  existingStudents = [],
  classrooms = [],
  defaultClassroomId = '',
} = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  if (safeRows.length > MAX_IMPORT_ROWS) {
    return {
      exceededRowLimit: true,
      maxRows: MAX_IMPORT_ROWS,
      headers,
      summary: {
        totalRows: safeRows.length,
        validCount: 0,
        conflictCount: 0,
        duplicateInFileCount: 0,
        errorCount: 0,
      },
      previewRows: [],
      committableStudents: [],
    };
  }

  const existingIdSet = new Set(
    (existingStudents || [])
      .map((student) => (typeof student?.studentId === 'string' ? student.studentId.trim() : ''))
      .filter((id) => id !== '')
  );

  const classroomById = new Map();
  const classroomByNameKey = new Map();
  for (const room of classrooms || []) {
    if (!room || typeof room.id !== 'string') {
      continue;
    }
    classroomById.set(room.id, room);
    const key = normalizeClassroomNameKey(room.name);
    if (key) {
      classroomByNameKey.set(key, room);
    }
  }

  const trimmedDefaultRoomId =
    typeof defaultClassroomId === 'string' ? defaultClassroomId.trim() : '';

  const seenIdsInFile = new Map();
  const previewRows = [];
  const committableStudents = [];

  let validCount = 0;
  let conflictCount = 0;
  let duplicateInFileCount = 0;
  let errorCount = 0;

  for (let i = 0; i < safeRows.length; i += 1) {
    const row = safeRows[i];
    const rowNumber = i + 2; // Header row is row 1

    const rawStudentId = getCellValue(row, mapping?.studentId);
    const rawFullName = getCellValue(row, mapping?.fullName);
    const rawClassroom = getCellValue(row, mapping?.classroom);
    const rawNumber = getCellValue(row, mapping?.number);

    const rowErrors = [];
    let resolvedRoom = null;

    if (trimmedDefaultRoomId !== '') {
      resolvedRoom = classroomById.get(trimmedDefaultRoomId) || null;
      if (!resolvedRoom) {
        rowErrors.push('ไม่พบห้องเรียนเริ่มต้นที่เลือก');
      } else if (!resolvedRoom.active) {
        rowErrors.push(`ห้องเรียน "${resolvedRoom.name}" ถูกปิดใช้งานอยู่`);
      }
    } else if (Number.isInteger(mapping?.classroom) && mapping.classroom >= 0) {
      const cleanRoomText = rawClassroom.trim();
      if (cleanRoomText === '') {
        rowErrors.push('กรุณาระบุห้องเรียน');
      } else {
        resolvedRoom =
          classroomById.get(cleanRoomText) ||
          classroomByNameKey.get(normalizeClassroomNameKey(cleanRoomText)) ||
          null;
        if (!resolvedRoom) {
          rowErrors.push(`ไม่พบห้องเรียน "${cleanRoomText}" ในรายวิชานี้`);
        } else if (!resolvedRoom.active) {
          rowErrors.push(`ห้องเรียน "${resolvedRoom.name}" ถูกปิดใช้งานอยู่`);
        }
      }
    } else {
      rowErrors.push('กรุณาเลือกคอลัมน์ห้องเรียน หรือกำหนดห้องเรียนสำหรับทุกแถว');
    }

    const validation = validateStudentInput({
      studentId: rawStudentId,
      fullName: rawFullName,
      classroomId: resolvedRoom ? resolvedRoom.id : 'placeholder_room',
      number: rawNumber,
      active: true,
    });

    if (!validation.valid) {
      if (validation.errors.studentId) {
        rowErrors.push(validation.errors.studentId);
      }
      if (validation.errors.fullName) {
        rowErrors.push(validation.errors.fullName);
      }
      if (validation.errors.number) {
        rowErrors.push(validation.errors.number);
      }
    }

    const cleanStudentId = rawStudentId.trim();
    let status = IMPORT_ROW_STATUS.VALID;
    const messages = [];

    if (rowErrors.length > 0) {
      status = IMPORT_ROW_STATUS.ERROR;
      messages.push(...rowErrors);
      errorCount += 1;
    } else {
      if (seenIdsInFile.has(cleanStudentId)) {
        status = IMPORT_ROW_STATUS.DUPLICATE_IN_FILE;
        messages.push(
          `รหัสนักเรียน ${cleanStudentId} ซ้ำกับแถวที่ ${seenIdsInFile.get(cleanStudentId)} ในไฟล์เดียวกัน`
        );
        duplicateInFileCount += 1;
      } else {
        seenIdsInFile.set(cleanStudentId, rowNumber);
        if (existingIdSet.has(cleanStudentId)) {
          status = IMPORT_ROW_STATUS.CONFLICT;
          messages.push(
            `รหัสนักเรียน ${cleanStudentId} มีอยู่ในทะเบียนแล้ว (ระบบจะข้ามเพื่อไม่เขียนทับข้อมูลเดิม)`
          );
          conflictCount += 1;
        } else {
          status = IMPORT_ROW_STATUS.VALID;
          validCount += 1;
          committableStudents.push(validation.value);
        }
      }
    }

    previewRows.push({
      rowNumber,
      status,
      raw: {
        studentId: rawStudentId.trim(),
        fullName: rawFullName.trim(),
        classroom:
          trimmedDefaultRoomId !== '' && resolvedRoom
            ? resolvedRoom.name
            : rawClassroom.trim(),
        number: rawNumber.trim(),
      },
      parsed: status === IMPORT_ROW_STATUS.VALID ? validation.value : null,
      classroomName: resolvedRoom ? resolvedRoom.name : rawClassroom.trim() || '—',
      messages,
    });
  }

  return {
    exceededRowLimit: false,
    maxRows: MAX_IMPORT_ROWS,
    headers,
    summary: {
      totalRows: safeRows.length,
      validCount,
      conflictCount,
      duplicateInFileCount,
      errorCount,
    },
    previewRows,
    committableStudents,
  };
}
