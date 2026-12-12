import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPORT_FORMATS,
  EXPORT_SOURCES,
  buildExportFieldCatalog,
  buildExportMatrix,
  reconcilePresetColumns,
  sanitizeSpreadsheetText,
  sanitizeWorksheetName,
  validateColumnLabel,
  validateExportFilename,
} from '../../src/utils/export-builder.js';

function createSyntheticFixture() {
  const course = {
    id: 'physics6_2569_2',
    title: 'ฟิสิกส์ 6',
    subjectCode: 'ว33202',
    academicYear: 2569,
    term: 2,
    semesterMax: 100,
    structureVersion: 2,
  };

  const classrooms = [
    { id: 'm6_2', name: 'ม.6/2', sortOrder: 2, active: true },
    { id: 'm6_1', name: 'ม.6/1', sortOrder: 1, active: true },
  ];

  const chapters = [
    { id: 'ch01', title: 'บทที่ 1 ไฟฟ้าสถิต', sortOrder: 1, active: true },
    { id: 'ch02', title: 'บทที่ 2 ไฟฟ้ากระแส', sortOrder: 2, active: true },
    { id: 'ch_old', title: 'บทเก่าที่ปิดใช้งาน', sortOrder: 3, active: false },
  ];

  // Note: two distinct assessments intentionally share the same title "แบบฝึกหัด"
  // to prove column keys depend on immutable assessment.id, never title.
  const assessments = [
    {
      id: 'ch01_work01',
      chapterId: 'ch01',
      title: 'แบบฝึกหัด',
      category: 'work',
      rawMax: 10,
      weightedMax: 20,
      sortOrder: 1,
      active: true,
      version: 1,
    },
    {
      id: 'ch02_work01',
      chapterId: 'ch02',
      title: 'แบบฝึกหัด',
      category: 'work',
      rawMax: 20,
      weightedMax: 20,
      sortOrder: 1,
      active: true,
      version: 1,
    },
    {
      id: 'midterm',
      chapterId: null,
      title: 'สอบกลางภาค',
      category: 'midterm',
      rawMax: 30,
      weightedMax: 30,
      sortOrder: 1,
      active: true,
      version: 1,
    },
    {
      id: 'final',
      chapterId: null,
      title: 'สอบปลายภาค',
      category: 'final',
      rawMax: 30,
      weightedMax: 30,
      sortOrder: 2,
      active: true,
      version: 1,
    },
    {
      id: 'ch_old_quiz01',
      chapterId: 'ch_old',
      title: 'สอบย่อยเก่า',
      category: 'quiz',
      rawMax: 10,
      weightedMax: 5,
      sortOrder: 1,
      active: false,
      version: 1,
    },
  ];

  const gradingPolicy = {
    policyVersion: 2,
    bands: [
      { grade: '4', minScore: 80 },
      { grade: '3', minScore: 70 },
      { grade: '2', minScore: 60 },
      { grade: '1', minScore: 50 },
      { grade: '0', minScore: 0 },
    ],
    rounding: 'round_half_up_2dp',
    missingPolicy: 'pending_review',
    exemptPolicy: 'exclude_max',
    confirmed: true,
  };

  const publishedStructure = {
    courseTitle: 'ฟิสิกส์ 6',
    term: 2,
    academicYear: 2569,
    semesterMax: 100,
    version: 2,
    chapters: {
      ch01: { title: 'บทที่ 1 ไฟฟ้าสถิต', sortOrder: 1 },
      ch02: { title: 'บทที่ 2 ไฟฟ้ากระแส', sortOrder: 2 },
    },
    assessments: {
      ch01_work01: {
        chapterId: 'ch01',
        title: 'แบบฝึกหัด',
        category: 'work',
        rawMax: 10,
        weightedMax: 20,
        sortOrder: 1,
      },
      ch02_work01: {
        chapterId: 'ch02',
        title: 'แบบฝึกหัด',
        category: 'work',
        rawMax: 20,
        weightedMax: 20,
        sortOrder: 1,
      },
      midterm: {
        chapterId: null,
        title: 'สอบกลางภาค',
        category: 'midterm',
        rawMax: 30,
        weightedMax: 30,
        sortOrder: 1,
      },
    },
  };

  const students = [
    {
      studentId: '00201',
      fullName: 'นักเรียนห้องสอง คนแรก',
      classroomId: 'm6_2',
      number: 1,
      boundUid: 'uid_secret_201',
      active: true,
    },
    {
      studentId: '00102',
      fullName: 'นักเรียนสมมติ ได้ศูนย์',
      classroomId: 'm6_1',
      number: 2,
      boundUid: 'uid_secret_102',
      active: true,
    },
    {
      studentId: '00101',
      fullName: '=HYPERLINK("https://evil.example","สมชาย")',
      classroomId: 'm6_1',
      number: 1,
      boundUid: 'uid_secret_101',
      active: true,
    },
    {
      studentId: '00103',
      fullName: 'นักเรียนยังไม่มีคะแนน',
      classroomId: 'm6_1',
      number: 3,
      boundUid: null,
      active: true,
    },
  ];

  const draftsByStudentId = {
    '00101': {
      studentId: '00101',
      classroomId: 'm6_1',
      version: 3,
      scores: {
        ch01_work01: {
          rawScore: 9,
          status: 'graded',
          publicNote: '+ส่งตรงเวลา',
          privateNote: 'บันทึกส่วนตัวครูห้ามหลุดไป published',
        },
        ch02_work01: { rawScore: 18, status: 'graded' },
        midterm: { rawScore: 24, status: 'graded' },
        final: { rawScore: 27, status: 'graded' },
      },
    },
    '00102': {
      studentId: '00102',
      classroomId: 'm6_1',
      version: 1,
      scores: {
        ch01_work01: { rawScore: 0, status: 'graded' },
        ch02_work01: { rawScore: null, status: 'missing' },
        midterm: { rawScore: null, status: 'absent' },
        final: { rawScore: null, status: 'pending' },
      },
    },
    '00201': {
      studentId: '00201',
      classroomId: 'm6_2',
      version: 1,
      scores: {
        ch01_work01: { rawScore: 8, status: 'graded' },
      },
    },
  };

  const publishedByStudentId = {
    '00101': {
      studentId: '00101',
      classroomId: 'm6_1',
      fullName: '=HYPERLINK("https://evil.example","สมชาย")',
      number: 1,
      version: 1,
      sourceDraftVersion: 3,
      structureVersion: 2,
      finalGrade: null,
      scores: {
        ch01_work01: { rawScore: 9, status: 'graded', publicNote: '+ส่งตรงเวลา' },
        ch02_work01: { rawScore: 18, status: 'graded' },
        midterm: { rawScore: 24, status: 'graded' },
      },
    },
    '00102': {
      studentId: '00102',
      classroomId: 'm6_1',
      fullName: 'นักเรียนสมมติ ได้ศูนย์',
      number: 2,
      version: 1,
      sourceDraftVersion: 1,
      structureVersion: 2,
      finalGrade: null,
      scores: {
        ch01_work01: { rawScore: 0, status: 'graded' },
        midterm: { rawScore: null, status: 'absent' },
      },
    },
  };

  return {
    course,
    classrooms,
    chapters,
    assessments,
    gradingPolicy,
    publishedStructure,
    students,
    draftsByStudentId,
    publishedByStudentId,
  };
}

describe('Seam 9A — export-builder pure engine', () => {
  test('builds dynamic ID-keyed catalog with zero UID/secret fields and restricts privateNote to draft source', () => {
    const fx = createSyntheticFixture();
    const pubCatalog = buildExportFieldCatalog({
      chapters: fx.chapters,
      assessments: fx.assessments,
      source: EXPORT_SOURCES.PUBLISHED,
      publishedStructure: fx.publishedStructure,
    });
    const draftCatalog = buildExportFieldCatalog({
      chapters: fx.chapters,
      assessments: fx.assessments,
      source: EXPORT_SOURCES.DRAFT,
    });

    // Two assessments share title "แบบฝึกหัด" but have distinct immutable fieldIds
    const pubIds = pubCatalog.fields.map((f) => `${f.fieldId}:${f.variant}`);
    assert.ok(pubIds.includes('assessment:ch01_work01:raw'));
    assert.ok(pubIds.includes('assessment:ch02_work01:raw'));
    assert.ok(!pubIds.includes('assessment:final:raw'), 'unpublished final must not appear in published catalog');
    assert.ok(!pubIds.some((k) => k.endsWith(':privateNote')), 'privateNote forbidden in published catalog');
    assert.ok(!pubIds.some((k) => k.toLowerCase().includes('uid') || k.toLowerCase().includes('token')));

    const draftIds = draftCatalog.fields.map((f) => `${f.fieldId}:${f.variant}`);
    assert.ok(draftIds.includes('assessment:final:raw'));
    assert.ok(draftIds.includes('assessment:ch01_work01:privateNote'));
    assert.ok(!draftIds.includes('assessment:ch_old_quiz01:raw'), 'archived assessment excluded from active picker');
  });

  test('computes full-source totals (not ticked-only), distinguishes graded 0 from D017 blank unassessed, and enforces T18 grade gating', () => {
    const fx = createSyntheticFixture();

    // Teacher selects ONLY ch01_work01 raw + summary totalEarned + finalGrade on DRAFT source
    // 00101 has 9/10*20=18 + 18/20*20=18 + 24/30*30=24 + 27/30*30=27 => total 87 (grade "4")
    // 00102 has ch01_work01 = 0 (graded!) => total MUST be numeric 0, NOT blank; grade null (pending/missing)
    // 00103 has no draft => ch01_work01 = null AND summary totalEarned = null (D017 blank, NOT 0!)
    const matrix = buildExportMatrix({
      ...fx,
      scoresByStudentId: fx.draftsByStudentId,
      source: EXPORT_SOURCES.DRAFT,
      selectedClassroomIds: ['m6_1', 'm6_2'],
      selectedColumns: [
        { fieldId: 'student:number', variant: 'value', label: 'เลขที่' },
        { fieldId: 'student:studentId', variant: 'value', label: 'รหัส' },
        { fieldId: 'student:classroom', variant: 'value', label: 'ห้อง' },
        { fieldId: 'assessment:ch01_work01', variant: 'raw', label: 'งานบท 1' },
        { fieldId: 'summary:totalEarned', variant: 'value', label: 'คะแนนรวมทั้งหมด' },
        { fieldId: 'summary:percent', variant: 'value', label: 'ร้อยละ' },
        { fieldId: 'summary:finalGrade', variant: 'value', label: 'เกรด' },
      ],
      splitRooms: true,
      format: EXPORT_FORMATS.XLSX,
    });

    assert.equal(matrix.canExport, true);
    assert.equal(matrix.totalRows, 4);
    assert.equal(matrix.totalCols, 7);

    // Sorted by classroom sortOrder (m6_1 before m6_2), then student number (1, 2, 3)
    assert.deepEqual(
      matrix.rows.map((r) => r.studentId),
      ['00101', '00102', '00103', '00201']
    );

    const row101 = matrix.rows[0].cells;
    assert.equal(row101[1].rawValue, '00101');
    assert.equal(row101[1].valueType, 'string_id');
    assert.equal(row101[3].rawValue, 9);
    // Full-source total = 87, NOT 18 from the single ticked column!
    assert.equal(row101[4].rawValue, 87);
    assert.equal(row101[5].rawValue, 87);
    assert.equal(row101[6].rawValue, '4');

    const row102 = matrix.rows[1].cells;
    assert.equal(row102[3].rawValue, 0);
    assert.strictEqual(row102[4].rawValue, 0, 'graded 0 must stay numeric 0');
    assert.strictEqual(row102[5].rawValue, 0);
    assert.strictEqual(row102[6].rawValue, null);

    const row103 = matrix.rows[2].cells;
    assert.strictEqual(row103[3].rawValue, null);
    assert.strictEqual(row103[4].rawValue, null, 'D017: unassessed student total must be null, never 0');
    assert.strictEqual(row103[5].rawValue, null, 'zero-denominator percent must be null');
    assert.strictEqual(row103[6].rawValue, null);

    // Split rooms produces 2 sheets ordered by classroom sortOrder
    assert.equal(matrix.sheets.length, 2);
    assert.equal(matrix.sheets[0].sheetName, 'ม.6_1');
    assert.equal(matrix.sheets[0].rows.length, 3);
    assert.equal(matrix.sheets[1].sheetName, 'ม.6_2');
    assert.equal(matrix.sheets[1].rows.length, 1);

    // T18: when gradingPolicy is unconfirmed, finalGrade MUST be blank null
    const unconfirmedMatrix = buildExportMatrix({
      ...fx,
      gradingPolicy: { ...fx.gradingPolicy, confirmed: false },
      scoresByStudentId: fx.draftsByStudentId,
      source: EXPORT_SOURCES.DRAFT,
      selectedClassroomIds: ['m6_1'],
      selectedColumns: [
        { fieldId: 'student:studentId', variant: 'value', label: 'รหัส' },
        { fieldId: 'summary:finalGrade', variant: 'value', label: 'เกรด' },
      ],
    });
    assert.strictEqual(unconfirmedMatrix.rows[0].cells[1].rawValue, null);
  });

  test('T13: reconciles preset columns by immutable ID, warns on missing/archived/disallowed without silent remapping', () => {
    const fx = createSyntheticFixture();
    const pubCatalog = buildExportFieldCatalog({
      chapters: fx.chapters,
      assessments: fx.assessments,
      source: EXPORT_SOURCES.PUBLISHED,
      publishedStructure: fx.publishedStructure,
    });

    const reconciliation = reconcilePresetColumns(
      [
        { fieldId: 'student:studentId', variant: 'value', label: 'รหัส' },
        { fieldId: 'assessment:ch01_work01', variant: 'raw', label: 'งาน 1' },
        { fieldId: 'assessment:ch_old_quiz01', variant: 'raw', label: 'สอบย่อยเก่า' },
        { fieldId: 'assessment:deleted_id_999', variant: 'weighted', label: 'แบบฝึกหัด' },
        { fieldId: 'assessment:ch01_work01', variant: 'privateNote', label: 'โน้ตครู' },
      ],
      pubCatalog,
      {
        source: EXPORT_SOURCES.PUBLISHED,
        allAssessments: fx.assessments,
        allChapters: fx.chapters,
      }
    );

    assert.equal(reconciliation.entries[0].status, 'ok');
    assert.equal(reconciliation.entries[1].status, 'ok');
    assert.equal(reconciliation.entries[2].status, 'archived');
    assert.equal(reconciliation.entries[3].status, 'missing');
    assert.equal(reconciliation.entries[4].status, 'disallowed_in_source');
    assert.equal(reconciliation.hasWarnings, true);
    assert.equal(reconciliation.hasBlockingIssues, true);
    // cleanColumns strips blocking issues while preserving valid active/archived columns when teacher confirms
    assert.deepEqual(
      reconciliation.cleanColumns.map((c) => `${c.fieldId}:${c.variant}`),
      ['student:studentId:value', 'assessment:ch01_work01:raw', 'assessment:ch_old_quiz01:raw']
    );

    // Matrix refuses export while unresolved missing/disallowed columns remain
    const blocked = buildExportMatrix({
      ...fx,
      scoresByStudentId: fx.publishedByStudentId,
      source: EXPORT_SOURCES.PUBLISHED,
      selectedClassroomIds: ['m6_1'],
      selectedColumns: [
        { fieldId: 'student:studentId', variant: 'value', label: 'รหัส' },
        { fieldId: 'assessment:deleted_id_999', variant: 'weighted', label: 'แบบฝึกหัด' },
      ],
    });
    assert.equal(blocked.canExport, false);
    assert.ok(blocked.errors.length > 0);
  });

  test('T12 & sanitization: neutralizes formula/control prefixes, validates headers/filenames, and deduplicates <=31-char sheet names', () => {
    assert.equal(sanitizeSpreadsheetText('=SUM(A1:A10)'), "'=SUM(A1:A10)");
    assert.equal(sanitizeSpreadsheetText('+1+2'), "'+1+2");
    assert.equal(sanitizeSpreadsheetText('-cmd'), "'-cmd");
    assert.equal(sanitizeSpreadsheetText('@SUM(1,1)'), "'@SUM(1,1)");
    assert.equal(sanitizeSpreadsheetText('\t=1+1'), "'=1+1");
    assert.equal(sanitizeSpreadsheetText('\r\n+2'), "'+2");
    assert.equal(sanitizeSpreadsheetText('\tข้อความปกติ'), "'ข้อความปกติ");
    assert.equal(sanitizeSpreadsheetText('   =HYPERLINK("x")'), '\'   =HYPERLINK("x")');
    assert.equal(sanitizeSpreadsheetText('นักเรียน 01'), 'นักเรียน 01');
    assert.equal(sanitizeSpreadsheetText('00123'), '00123');

    assert.equal(validateColumnLabel('  ').valid, false);
    assert.equal(validateColumnLabel('ก'.repeat(81)).valid, false);
    assert.equal(validateColumnLabel('หัว\nคอลัมน์').valid, false);
    assert.equal(validateColumnLabel('คะแนนสอบกลางภาค').valid, true);

    assert.equal(validateExportFilename('รายงาน:ม.6/1*คะแนน?.xlsx', 'xlsx').filename, 'รายงาน_ม.6_1_คะแนน_.xlsx');
    assert.equal(validateExportFilename('', 'csv').filename, 'Physics6_scores.csv');

    const used = new Set();
    const s1 = sanitizeWorksheetName("ห้องเรียนพิเศษวิทย์/คณิต:ม.6[1]?*ยาวมากๆเกินสามสิบเอ็ดตัวอักษร", used);
    const s2 = sanitizeWorksheetName("ห้องเรียนพิเศษวิทย์/คณิต:ม.6[1]?*ยาวมากๆเกินสามสิบเอ็ดตัวอักษร", used);
    const s3 = sanitizeWorksheetName("'ม.6/1'", used);
    assert.ok(s1.length <= 31 && s1.length > 0);
    assert.ok(s2.length <= 31 && s2 !== s1);
    assert.ok(!/[\\/?*[\]:]/.test(s1));
    assert.ok(!s3.startsWith("'") && !s3.endsWith("'"));
  });

  test('rejects export when no columns selected or no students match filter, and supports individual student picker', () => {
    const fx = createSyntheticFixture();

    const noCols = buildExportMatrix({
      ...fx,
      scoresByStudentId: fx.publishedByStudentId,
      source: EXPORT_SOURCES.PUBLISHED,
      selectedClassroomIds: ['m6_1'],
      selectedColumns: [],
    });
    assert.equal(noCols.canExport, false);

    const noStudents = buildExportMatrix({
      ...fx,
      scoresByStudentId: fx.publishedByStudentId,
      source: EXPORT_SOURCES.PUBLISHED,
      selectedClassroomIds: [],
      selectedColumns: [{ fieldId: 'student:studentId', variant: 'value', label: 'รหัส' }],
    });
    assert.equal(noStudents.canExport, false);

    const singleStudent = buildExportMatrix({
      ...fx,
      scoresByStudentId: fx.publishedByStudentId,
      source: EXPORT_SOURCES.PUBLISHED,
      selectedClassroomIds: ['m6_1', 'm6_2'],
      studentFilterMode: 'selected',
      selectedStudentIds: ['00102'],
      selectedColumns: [
        { fieldId: 'student:studentId', variant: 'value', label: 'รหัส' },
        { fieldId: 'assessment:ch01_work01', variant: 'raw', label: 'งาน 1' },
        { fieldId: 'assessment:ch02_work01', variant: 'status', label: 'สถานะบท 2' },
      ],
    });
    assert.equal(singleStudent.canExport, true);
    assert.equal(singleStudent.totalRows, 1);
    assert.equal(singleStudent.rows[0].studentId, '00102');
    assert.strictEqual(singleStudent.rows[0].cells[1].rawValue, 0);
    assert.equal(singleStudent.rows[0].cells[2].rawValue, 'ยังไม่เผยแพร่');
  });
});
