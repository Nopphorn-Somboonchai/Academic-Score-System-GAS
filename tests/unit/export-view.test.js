import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPORT_FORMATS,
  EXPORT_SOURCES,
  buildExportFieldCatalog,
  buildExportMatrix,
} from '../../src/utils/export-builder.js';
import {
  buildDefaultExportFilename,
  createDefaultExportColumns,
  getExportActionState,
  getGroupSelectionState,
  moveSelectedColumn,
  toggleFieldInSelection,
  toggleGroupInSelection,
  updateSelectedColumnLabel,
} from '../../src/pages/export.js';

describe('Seam 9D — /teacher/export view-models', () => {
  test('builds dynamic starter columns, computes group indeterminate states, and handles toggle/reorder/rename', () => {
    const catalog = buildExportFieldCatalog({
      chapters: [{ id: 'ch01', title: 'บทที่ 1', sortOrder: 1, active: true }],
      assessments: [
        {
          id: 'ch01_work01',
          chapterId: 'ch01',
          title: 'งาน 1',
          category: 'work',
          rawMax: 10,
          weightedMax: 20,
          sortOrder: 1,
          active: true,
        },
      ],
      source: EXPORT_SOURCES.DRAFT,
    });

    let cols = createDefaultExportColumns(catalog);
    assert.deepEqual(
      cols.map((c) => c.fieldId),
      ['student:number', 'student:studentId', 'student:fullName', 'student:classroom', 'summary:totalEarned']
    );

    const identityGroup = catalog.groups.find((g) => g.key === 'identity');
    const idStateFull = getGroupSelectionState(identityGroup.fields, cols);
    assert.equal(idStateFull.checked, true);
    assert.equal(idStateFull.indeterminate, false);

    // Uncheck classroom -> group becomes indeterminate
    cols = toggleFieldInSelection(cols, identityGroup.fields[3], false);
    const idStatePartial = getGroupSelectionState(identityGroup.fields, cols);
    assert.equal(idStatePartial.checked, false);
    assert.equal(idStatePartial.indeterminate, true);

    // Toggle entire assessment group on, then off
    const asmtGroup = catalog.groups.find((g) => g.key === 'chapter_items:ch01');
    cols = toggleGroupInSelection(cols, asmtGroup.fields, true);
    assert.equal(getGroupSelectionState(asmtGroup.fields, cols).checked, true);
    cols = toggleGroupInSelection(cols, asmtGroup.fields, false);
    assert.equal(getGroupSelectionState(asmtGroup.fields, cols).selectedCount, 0);

    // Reorder column 0 -> 1 and rename header
    cols = moveSelectedColumn(cols, 0, 1);
    assert.equal(cols[0].fieldId, 'student:studentId');
    assert.equal(cols[1].fieldId, 'student:number');

    cols = updateSelectedColumnLabel(cols, 0, 'รหัสประจำตัว');
    assert.equal(cols[0].label, 'รหัสประจำตัว');
  });

  test('computes export action states, CSV leading-zero warning, splitRooms lock, and Bangkok filename default', () => {
    const validMatrix = buildExportMatrix({
      course: { title: 'ฟิสิกส์ 6', subjectCode: 'ว33202', semesterMax: 100, structureVersion: 1 },
      classrooms: [{ id: 'm6_1', name: 'ม.6/1', sortOrder: 1, active: true }],
      chapters: [],
      assessments: [],
      students: [{ studentId: '00101', fullName: 'นักเรียน 01', classroomId: 'm6_1', number: 1, active: true }],
      scoresByStudentId: {},
      source: EXPORT_SOURCES.PUBLISHED,
      selectedClassroomIds: ['m6_1'],
      selectedColumns: [{ fieldId: 'student:studentId', variant: 'value', label: 'รหัส' }],
      format: EXPORT_FORMATS.CSV,
      splitRooms: true,
    });

    const csvState = getExportActionState({
      matrix: validMatrix,
      busy: false,
      loading: false,
      format: EXPORT_FORMATS.CSV,
    });
    assert.equal(csvState.canDownload, true);
    assert.equal(csvState.splitRoomsDisabled, true);
    assert.equal(csvState.showCsvWarning, true);
    assert.ok(csvState.dimensionText.includes('1'));

    const busyState = getExportActionState({
      matrix: validMatrix,
      busy: true,
      loading: false,
      format: EXPORT_FORMATS.XLSX,
    });
    assert.equal(busyState.canDownload, false);
    assert.equal(busyState.splitRoomsDisabled, false);
    assert.equal(busyState.showCsvWarning, false);

    const filename = buildDefaultExportFilename({
      course: { subjectCode: 'ว33202' },
      source: EXPORT_SOURCES.DRAFT,
      date: new Date('2026-11-28T01:00:00.000Z'),
    });
    // GAS port: neutral prefix, one source (the latest saved scores), no "published" tag.
    assert.equal(filename, 'Scores_ว33202_20261128');
  });
});
