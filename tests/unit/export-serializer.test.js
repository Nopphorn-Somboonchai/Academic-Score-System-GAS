import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  EXPORT_FORMATS,
  EXPORT_SOURCES,
  buildExportMatrix,
} from '../../src/utils/export-builder.js';
import { parseCsvText } from '../../src/utils/roster-import.js';
import {
  serializeMatrixToCsv,
  serializeMatrixToXlsxBytes,
} from '../../src/utils/export-serializer.js';

function create200StudentFixture() {
  const course = {
    id: 'physics6_2569_2',
    title: 'ฟิสิกส์ 6',
    subjectCode: 'ว33202',
    academicYear: 2569,
    term: 2,
    semesterMax: 100,
    structureVersion: 1,
  };

  const classrooms = [
    { id: 'm6_1', name: 'ม.6/1', sortOrder: 1, active: true },
    { id: 'm6_2', name: 'ม.6/2', sortOrder: 2, active: true },
    { id: 'm6_3', name: 'ม.6/3', sortOrder: 3, active: true },
    { id: 'm6_4', name: 'ม.6/4', sortOrder: 4, active: true },
    { id: 'm6_5', name: 'ม.6/5', sortOrder: 5, active: true },
  ];

  const chapters = [
    { id: 'ch01', title: 'บทที่ 1 สมมติ', sortOrder: 1, active: true },
  ];

  const assessments = [
    {
      id: 'ch01_work01',
      chapterId: 'ch01',
      title: 'งาน 1',
      category: 'work',
      rawMax: 10,
      weightedMax: 20,
      sortOrder: 1,
      active: true,
      version: 1,
    },
    {
      id: 'ch01_quiz01',
      chapterId: 'ch01',
      title: 'สอบย่อย 1',
      category: 'quiz',
      rawMax: 20,
      weightedMax: 20,
      sortOrder: 2,
      active: true,
      version: 1,
    },
  ];

  const publishedStructure = {
    courseTitle: 'ฟิสิกส์ 6',
    term: 2,
    academicYear: 2569,
    semesterMax: 100,
    version: 1,
    chapters: {
      ch01: { title: 'บทที่ 1 สมมติ', sortOrder: 1 },
    },
    assessments: {
      ch01_work01: {
        chapterId: 'ch01',
        title: 'งาน 1',
        category: 'work',
        rawMax: 10,
        weightedMax: 20,
        sortOrder: 1,
      },
      ch01_quiz01: {
        chapterId: 'ch01',
        title: 'สอบย่อย 1',
        category: 'quiz',
        rawMax: 20,
        weightedMax: 20,
        sortOrder: 2,
      },
    },
  };

  const students = [];
  const publishedByStudentId = {};

  const dangerousPatterns = [
    '=HYPERLINK("http://evil.test","กด")',
    '+2+3',
    '-cmd|\'/C calc\'!A0',
    '@SUM(1,2)',
    '\t=1+1',
    '\r\n+99',
  ];

  for (let i = 1; i <= 200; i += 1) {
    const roomIdx = Math.floor((i - 1) / 40);
    const room = classrooms[roomIdx];
    const numInRoom = ((i - 1) % 40) + 1;
    const studentId = String(i).padStart(5, '0');
    let fullName = `นักเรียนสมมติ คนที่ ${studentId}`;
    if (i === 1) {
      fullName = 'สมชาย, "ทดสอบ" ไทย';
    } else if (i >= 2 && i <= 7) {
      fullName = dangerousPatterns[i - 2];
    }

    students.push({
      studentId,
      fullName,
      classroomId: room.id,
      number: numInRoom,
      boundUid: `uid_never_export_${studentId}`,
      active: true,
    });

    // Special cases:
    // #10 (00010): graded 0 on work01, missing on quiz01 -> total MUST be numeric 0
    // #11 (00011): no published doc at all -> cells & total MUST be blank/empty (D017)
    // #123 (00123): leading-zero check, raw 9.5/10 (weighted 19), quiz 18/20 (weighted 18) -> total 37
    if (i === 10) {
      publishedByStudentId[studentId] = {
        studentId,
        classroomId: room.id,
        fullName,
        number: numInRoom,
        version: 1,
        sourceDraftVersion: 1,
        structureVersion: 1,
        finalGrade: null,
        scores: {
          ch01_work01: { rawScore: 0, status: 'graded', publicNote: '=NOTE(0)' },
          ch01_quiz01: { rawScore: null, status: 'missing' },
        },
      };
    } else if (i !== 11) {
      const rawWork = i === 123 ? 9.5 : (i % 11);
      const safeRawWork = Math.min(10, rawWork);
      const rawQuiz = i === 123 ? 18 : ((i * 3) % 21);
      publishedByStudentId[studentId] = {
        studentId,
        classroomId: room.id,
        fullName,
        number: numInRoom,
        version: 1,
        sourceDraftVersion: 1,
        structureVersion: 1,
        finalGrade: null,
        scores: {
          ch01_work01: { rawScore: safeRawWork, status: 'graded' },
          ch01_quiz01: { rawScore: rawQuiz, status: 'graded' },
        },
      };
    }
  }

  return {
    course,
    classrooms,
    chapters,
    assessments,
    publishedStructure,
    students,
    publishedByStudentId,
  };
}

describe('Seam 9B — export-serializer real XLSX & CSV read-back (T11, T12)', () => {
  test('T11 & T12: exports 200 students to XLSX (single & split sheets), reads back via real SheetJS CE verifying types, 00123 text, 0 vs blank, and formula safety', () => {
    const fx = create200StudentFixture();
    const columns = [
      { fieldId: 'student:studentId', variant: 'value', label: 'รหัสนักเรียน' },
      { fieldId: 'student:fullName', variant: 'value', label: 'ชื่อ-สกุล (ปรับชื่อหัว)' },
      { fieldId: 'student:classroom', variant: 'value', label: 'ห้อง' },
      { fieldId: 'assessment:ch01_work01', variant: 'raw', label: 'งาน 1 ดิบ' },
      { fieldId: 'assessment:ch01_quiz01', variant: 'weighted', label: 'สอบย่อยถ่วง' },
      { fieldId: 'summary:totalEarned', variant: 'value', label: '=รวมคะแนน' },
    ];

    const singleMatrix = buildExportMatrix({
      ...fx,
      scoresByStudentId: fx.publishedByStudentId,
      source: EXPORT_SOURCES.DRAFT,
      selectedClassroomIds: fx.classrooms.map((c) => c.id),
      selectedColumns: columns,
      splitRooms: false,
      format: EXPORT_FORMATS.XLSX,
    });

    assert.equal(singleMatrix.canExport, true);
    assert.equal(singleMatrix.totalRows, 200);

    const t0 = performance.now();
    const bytes = serializeMatrixToXlsxBytes(singleMatrix, XLSX);
    const elapsedMs = performance.now() - t0;
    assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 0);
    assert.ok(elapsedMs < 3000, `Expected 200-row XLSX serialization < 3000ms, got ${elapsedMs}ms`);

    // Read back with real SheetJS CE
    const wb = XLSX.read(bytes, { type: 'array', cellNF: true });
    assert.equal(wb.SheetNames.length, 1);
    const ws = wb.Sheets[wb.SheetNames[0]];
    const range = XLSX.utils.decode_range(ws['!ref']);
    assert.equal(range.e.r, 200, 'Header (row 0) + 200 student rows');
    assert.equal(range.e.c, 5, '6 selected columns (0..5)');

    // Header row exact order + T12 formula header neutralized
    assert.equal(ws.A1.v, 'รหัสนักเรียน');
    assert.equal(ws.B1.v, 'ชื่อ-สกุล (ปรับชื่อหัว)');
    assert.equal(ws.F1.v, "'=รวมคะแนน");
    assert.equal(ws.F1.f, undefined);

    // Row 124 (Excel 1-based) = student 00123 (index 122 -> row 124)
    assert.equal(ws.A124.t, 's', '00123 must be explicit XLSX string cell');
    assert.equal(ws.A124.v, '00123');
    assert.equal(ws.A124.z, '@');
    assert.equal(ws.D124.t, 'n');
    assert.equal(ws.D124.v, 9.5);
    assert.equal(ws.E124.t, 'n');
    assert.equal(ws.E124.v, 18);
    assert.equal(ws.F124.t, 'n');
    assert.equal(ws.F124.v, 37);

    // Row 11 (index 9 -> 00010): graded 0 stays numeric 0, missing quiz is blank undefined, note formula neutralized
    assert.equal(ws.A11.v, '00010');
    assert.equal(ws.D11.t, 'n');
    assert.strictEqual(ws.D11.v, 0);
    assert.equal(ws.E11, undefined, 'missing score must be blank cell, not 0');
    assert.equal(ws.F11.t, 'n');
    assert.strictEqual(ws.F11.v, 0);
    // GAS port: the public-note column was removed with publishing (OD03), so no column G.
    assert.equal(ws.G11, undefined);

    // Row 12 (index 10 -> 00011): completely unassessed -> score & D017 total are blank undefined
    assert.equal(ws.A12.v, '00011');
    assert.equal(ws.D12, undefined);
    assert.equal(ws.E12, undefined);
    assert.equal(ws.F12, undefined, 'D017 unassessed total must be empty cell');

    // T12 dangerous names in rows 3..8 (students 00002..00007): all string cells, zero formulas
    for (let r = 3; r <= 8; r += 1) {
      const cell = ws[`B${r}`];
      assert.equal(cell.t, 's');
      assert.equal(cell.f, undefined, `Row ${r} must never contain an Excel formula`);
      assert.ok(String(cell.v).startsWith("'"), `Row ${r} dangerous text should be prefixed with quote`);
    }

    // Split rooms mode -> 5 worksheets of 40 rows each
    const splitMatrix = buildExportMatrix({
      ...fx,
      scoresByStudentId: fx.publishedByStudentId,
      source: EXPORT_SOURCES.DRAFT,
      selectedClassroomIds: fx.classrooms.map((c) => c.id),
      selectedColumns: columns,
      splitRooms: true,
      format: EXPORT_FORMATS.XLSX,
    });
    const splitBytes = serializeMatrixToXlsxBytes(splitMatrix, XLSX);
    const splitWb = XLSX.read(splitBytes, { type: 'array', cellNF: true });
    assert.deepEqual(splitWb.SheetNames, ['ม.6_1', 'ม.6_2', 'ม.6_3', 'ม.6_4', 'ม.6_5']);
    for (const name of splitWb.SheetNames) {
      const sheet = splitWb.Sheets[name];
      const sheetRange = XLSX.utils.decode_range(sheet['!ref']);
      assert.equal(sheetRange.e.r, 40, `${name} should contain header + 40 rows`);
    }
  });

  test('T11 & T12: exports 200 students to UTF-8 BOM CSV, reads back verifying Thai, quoting, 0 vs blank, and formula neutralization', () => {
    const fx = create200StudentFixture();
    const matrix = buildExportMatrix({
      ...fx,
      scoresByStudentId: fx.publishedByStudentId,
      source: EXPORT_SOURCES.DRAFT,
      selectedClassroomIds: fx.classrooms.map((c) => c.id),
      selectedColumns: [
        { fieldId: 'student:studentId', variant: 'value', label: 'รหัสนักเรียน' },
        { fieldId: 'student:fullName', variant: 'value', label: 'ชื่อ-สกุล' },
        { fieldId: 'assessment:ch01_work01', variant: 'raw', label: 'งาน 1' },
        { fieldId: 'assessment:ch01_quiz01', variant: 'weighted', label: 'สอบย่อย' },
        { fieldId: 'summary:totalEarned', variant: 'value', label: 'รวม' },
      ],
      splitRooms: true, // CSV must remain a single flat table per SRS §5
      format: EXPORT_FORMATS.CSV,
    });

    assert.equal(matrix.splitRooms, false);
    const csvText = serializeMatrixToCsv(matrix);
    assert.ok(csvText.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM');
    assert.ok(csvText.includes('\r\n'), 'CSV must use CRLF line endings');

    const parsed = parseCsvText(csvText);
    assert.deepEqual(parsed.headers, ['รหัสนักเรียน', 'ชื่อ-สกุล', 'งาน 1', 'สอบย่อย', 'รวม']);
    assert.equal(parsed.rows.length, 200);

    // Row 0 (00001): Thai name with comma and double quotes preserved cleanly
    assert.equal(parsed.rows[0][0], '00001');
    assert.equal(parsed.rows[0][1], 'สมชาย, "ทดสอบ" ไทย');

    // Rows 1..6 (00002..00007): T12 dangerous text neutralized with leading '
    assert.equal(parsed.rows[1][1], '\'=HYPERLINK("http://evil.test","กด")');
    assert.equal(parsed.rows[2][1], "'+2+3");
    assert.equal(parsed.rows[3][1], "'-cmd|'/C calc'!A0");
    assert.equal(parsed.rows[4][1], "'@SUM(1,2)");
    assert.equal(parsed.rows[5][1], "'=1+1");
    assert.equal(parsed.rows[6][1], "'+99");

    // Row 9 (00010): graded 0 is "0", missing is "", total is "0"
    assert.deepEqual(parsed.rows[9], ['00010', 'นักเรียนสมมติ คนที่ 00010', '0', '', '0']);

    // Row 10 (00011): unassessed -> empty strings "", never "0"
    assert.deepEqual(parsed.rows[10], ['00011', 'นักเรียนสมมติ คนที่ 00011', '', '', '']);

    // Row 122 (00123): leading zero & numeric values exact
    assert.deepEqual(parsed.rows[122], ['00123', 'นักเรียนสมมติ คนที่ 00123', '9.5', '18', '37']);
  });
});
