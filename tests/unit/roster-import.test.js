import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  IMPORT_ROW_STATUS,
  buildRosterImportPreview,
  parseCsvText,
  parseExcelArrayBuffer,
  suggestColumnMapping,
} from '../../src/utils/roster-import.js';

describe('Seam 5B: CSV and XLSX roster import parsing', () => {
  test('parseCsvText handles UTF-8 BOM, Thai text, quoted commas/quotes, and preserves leading zeros', () => {
    const csv = [
      '\uFEFFรหัสนักเรียน,ชื่อ-นามสกุล,ห้องเรียน,เลขที่',
      '00123,"เด็กชายสมมติ, ทดสอบ",ม.6/1,1',
      '00124,"เด็กหญิง ""ตัวอย่าง"" สอง",ม.6/1,2',
      '   ,   ,   ,   ',
      '',
    ].join('\r\n');

    const parsed = parseCsvText(csv);
    assert.deepEqual(parsed.headers, ['รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ห้องเรียน', 'เลขที่']);
    assert.deepEqual(parsed.rows, [
      ['00123', 'เด็กชายสมมติ, ทดสอบ', 'ม.6/1', '1'],
      ['00124', 'เด็กหญิง "ตัวอย่าง" สอง', 'ม.6/1', '2'],
    ]);
  });

  test('parseExcelArrayBuffer reads real SheetJS 0.20.3 xlsx preserving text and 00000-formatted leading zeros and multiple sheets', () => {
    const wb = XLSX.utils.book_new();

    // Sheet 1: text studentId + custom-formatted 00000 numeric studentId + Thai text
    const ws1 = XLSX.utils.aoa_to_sheet([
      ['รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ห้องเรียน', 'เลขที่'],
      ['00105', 'นักเรียนสมมติ ห้า', 'ม.6/1', 5],
      [106, 'นักเรียนสมมติ หก', 'ม.6/2', 6],
    ]);
    ws1.A2.t = 's';
    ws1.A3.t = 'n';
    ws1.A3.z = '00000';
    XLSX.utils.book_append_sheet(wb, ws1, 'ม6_รวม');

    // Sheet 2: alternate sheet
    const ws2 = XLSX.utils.aoa_to_sheet([
      ['studentId', 'fullName', 'classroom', 'number'],
      ['00201', 'นักเรียนชีตสอง', 'ม.6/2', 1],
    ]);
    ws2.A2.t = 's';
    XLSX.utils.book_append_sheet(wb, ws2, 'สำรอง');

    const arrayBuf = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });

    const sheet1 = parseExcelArrayBuffer(arrayBuf, XLSX);
    assert.deepEqual(sheet1.sheetNames, ['ม6_รวม', 'สำรอง']);
    assert.equal(sheet1.selectedSheet, 'ม6_รวม');
    assert.deepEqual(sheet1.headers, ['รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ห้องเรียน', 'เลขที่']);
    assert.deepEqual(sheet1.rows, [
      ['00105', 'นักเรียนสมมติ ห้า', 'ม.6/1', '5'],
      ['00106', 'นักเรียนสมมติ หก', 'ม.6/2', '6'],
    ]);

    const sheet2 = parseExcelArrayBuffer(arrayBuf, XLSX, { sheetName: 'สำรอง' });
    assert.equal(sheet2.selectedSheet, 'สำรอง');
    assert.deepEqual(sheet2.rows, [['00201', 'นักเรียนชีตสอง', 'ม.6/2', '1']]);
  });

  test('suggestColumnMapping auto-detects Thai and English headers without column collisions', () => {
    const thai = suggestColumnMapping(['เลขที่', 'รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ห้องเรียน']);
    assert.deepEqual(thai, {
      studentId: 1,
      fullName: 2,
      classroom: 3,
      number: 0,
    });

    const english = suggestColumnMapping(['student_id', 'full_name', 'room', 'no']);
    assert.deepEqual(english, {
      studentId: 0,
      fullName: 1,
      classroom: 2,
      number: 3,
    });
  });

  test('buildRosterImportPreview classifies valid, in-file duplicate, existing conflict, and invalid rows without silent overwrite', () => {
    const classrooms = [
      { id: 'm6_1', name: 'ม.6/1', sortOrder: 1, active: true },
      { id: 'm6_old', name: 'ม.6/เก่า', sortOrder: 9, active: false },
    ];
    const existingStudents = [
      {
        studentId: '00101',
        fullName: 'นักเรียนเดิม หนึ่ง',
        classroomId: 'm6_1',
        number: 1,
        boundUid: 'uid_a',
        active: true,
      },
    ];
    const headers = ['รหัสนักเรียน', 'ชื่อ-นามสกุล', 'ห้องเรียน', 'เลขที่'];
    const mapping = suggestColumnMapping(headers);

    const rows = [
      ['00110', 'นักเรียนใหม่ สิบ', 'ม.6/1', '10'], // valid
      ['00110', 'นักเรียนซ้ำในไฟล์', 'ม.6/1', '11'], // duplicate_in_file
      ['00101', 'พยายามทับคนเดิม', 'ม.6/1', '1'], // conflict with existing roster
      ['00112', 'ห้องไม่มีจริง', 'ม.6/99', '12'], // error: unknown room
      ['00113', 'ห้องปิดใช้งาน', 'ม.6/เก่า', '13'], // error: inactive room
      ['00/114', '', 'ม.6/1', '0'], // error: bad id, empty name, bad number
    ];

    const preview = buildRosterImportPreview({
      headers,
      rows,
      mapping,
      existingStudents,
      classrooms,
    });

    assert.equal(preview.exceededRowLimit, false);
    assert.deepEqual(preview.summary, {
      totalRows: 6,
      validCount: 1,
      conflictCount: 1,
      duplicateInFileCount: 1,
      errorCount: 3,
    });

    assert.equal(preview.previewRows[0].status, IMPORT_ROW_STATUS.VALID);
    assert.equal(preview.previewRows[1].status, IMPORT_ROW_STATUS.DUPLICATE_IN_FILE);
    assert.equal(preview.previewRows[2].status, IMPORT_ROW_STATUS.CONFLICT);
    assert.equal(preview.previewRows[3].status, IMPORT_ROW_STATUS.ERROR);
    assert.equal(preview.previewRows[4].status, IMPORT_ROW_STATUS.ERROR);
    assert.equal(preview.previewRows[5].status, IMPORT_ROW_STATUS.ERROR);
    assert.ok(preview.previewRows[5].messages.length >= 3);

    // Committable payload matches exact valid rows 1:1
    assert.deepEqual(preview.committableStudents, [
      {
        studentId: '00110',
        fullName: 'นักเรียนใหม่ สิบ',
        classroomId: 'm6_1',
        number: 10,
        active: true,
      },
    ]);
  });

  test('buildRosterImportPreview supports single defaultClassroomId override when CSV has no room column', () => {
    const classrooms = [{ id: 'm6_2', name: 'ม.6/2', sortOrder: 2, active: true }];
    const headers = ['เลขที่', 'รหัสนักเรียน', 'ชื่อ-นามสกุล'];
    const mapping = suggestColumnMapping(headers);
    assert.equal(mapping.classroom, null);

    const preview = buildRosterImportPreview({
      headers,
      rows: [
        ['1', '00201', 'นักเรียนห้องสอง หนึ่ง'],
        ['2', '00202', 'นักเรียนห้องสอง สอง'],
      ],
      mapping,
      existingStudents: [],
      classrooms,
      defaultClassroomId: 'm6_2',
    });

    assert.equal(preview.summary.validCount, 2);
    assert.deepEqual(
      preview.committableStudents.map((s) => [s.studentId, s.classroomId, s.number]),
      [
        ['00201', 'm6_2', 1],
        ['00202', 'm6_2', 2],
      ]
    );
  });
});
