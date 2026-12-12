import {
  EXPORT_FORMATS,
  EXPORT_SOURCES,
  PREVIEW_ROW_LIMIT,
  buildExportFieldCatalog,
  buildExportMatrix,
  validateColumnLabel,
  validateExportFilename,
} from '../utils/export-builder.js';
import {
  serializeMatrixToCsv,
  serializeMatrixToXlsxBytes,
} from '../utils/export-serializer.js';
import {
  createDefaultExportService,
  mapExportServiceError,
} from '../services/export-service.js';
import { createIcon } from '../components/icons.js';
import { createPageProgress } from '../components/teacher-progress.js';

const LOAD_SCOPE = 'export:load';
const LOAD_LABEL = 'กำลังโหลดข้อมูลสำหรับส่งออก...';
const SOURCE_SCOPE = 'export:source';
const SOURCE_LABEL = 'กำลังโหลดข้อมูลคะแนนของแหล่งข้อมูลที่เลือก...';

let sheetJsModulePromise = null;

function loadDefaultSheetJs() {
  if (!sheetJsModulePromise) {
    sheetJsModulePromise = import('xlsx').catch((err) => {
      sheetJsModulePromise = null;
      throw err;
    });
  }
  return sheetJsModulePromise;
}

function makeColKey(fieldId, variant) {
  return `${String(fieldId || '')}::${String(variant || '')}`;
}

function createEl(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.className) {
    el.className = options.className;
  }
  if (options.text !== undefined) {
    el.textContent = options.text;
  }
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      if (value !== null && value !== undefined) {
        el.setAttribute(key, String(value));
      }
    }
  }
  return el;
}

export function createDefaultExportColumns(catalog) {
  const starterKeys = [
    ['student:number', 'value'],
    ['student:studentId', 'value'],
    ['student:fullName', 'value'],
    ['student:classroom', 'value'],
    ['summary:totalEarned', 'value'],
  ];
  const result = [];
  for (const [fieldId, variant] of starterKeys) {
    const def = catalog?.fieldMap?.get(makeColKey(fieldId, variant));
    if (def) {
      result.push({
        fieldId: def.fieldId,
        variant: def.variant,
        label: def.defaultLabel,
      });
    }
  }
  return result;
}

export function getGroupSelectionState(groupFields = [], selectedColumns = []) {
  const selectedKeys = new Set((selectedColumns || []).map((c) => makeColKey(c.fieldId, c.variant)));
  const totalCount = Array.isArray(groupFields) ? groupFields.length : 0;
  let selectedCount = 0;
  for (const field of groupFields || []) {
    if (selectedKeys.has(makeColKey(field.fieldId, field.variant))) {
      selectedCount += 1;
    }
  }
  return {
    totalCount,
    selectedCount,
    checked: totalCount > 0 && selectedCount === totalCount,
    indeterminate: selectedCount > 0 && selectedCount < totalCount,
  };
}

export function toggleFieldInSelection(selectedColumns = [], fieldDef, enabled) {
  if (!fieldDef) {
    return [...(selectedColumns || [])];
  }
  const key = makeColKey(fieldDef.fieldId, fieldDef.variant);
  const current = [...(selectedColumns || [])];
  const existingIdx = current.findIndex((c) => makeColKey(c.fieldId, c.variant) === key);

  if (enabled) {
    if (existingIdx !== -1) {
      return current;
    }
    current.push({
      fieldId: fieldDef.fieldId,
      variant: fieldDef.variant,
      label: fieldDef.defaultLabel,
    });
    return current;
  }

  if (existingIdx === -1) {
    return current;
  }
  current.splice(existingIdx, 1);
  return current;
}

export function toggleGroupInSelection(selectedColumns = [], groupFields = [], selectAll) {
  const groupKeys = new Set((groupFields || []).map((f) => makeColKey(f.fieldId, f.variant)));
  if (!selectAll) {
    return (selectedColumns || []).filter((c) => !groupKeys.has(makeColKey(c.fieldId, c.variant)));
  }

  const next = [...(selectedColumns || [])];
  const existing = new Set(next.map((c) => makeColKey(c.fieldId, c.variant)));
  for (const field of groupFields || []) {
    const key = makeColKey(field.fieldId, field.variant);
    if (!existing.has(key)) {
      next.push({
        fieldId: field.fieldId,
        variant: field.variant,
        label: field.defaultLabel,
      });
      existing.add(key);
    }
  }
  return next;
}

export function moveSelectedColumn(selectedColumns = [], fromIndex, toIndex) {
  const list = [...(selectedColumns || [])];
  if (
    !Number.isInteger(fromIndex) ||
    !Number.isInteger(toIndex) ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length ||
    fromIndex === toIndex
  ) {
    return list;
  }
  const [moved] = list.splice(fromIndex, 1);
  list.splice(toIndex, 0, moved);
  return list;
}

export function updateSelectedColumnLabel(selectedColumns = [], index, nextLabel) {
  const list = [...(selectedColumns || [])];
  if (!Number.isInteger(index) || index < 0 || index >= list.length) {
    return list;
  }
  list[index] = {
    ...list[index],
    label: typeof nextLabel === 'string' ? nextLabel : '',
  };
  return list;
}

export function buildDefaultExportFilename({ course = null, source = EXPORT_SOURCES.DRAFT, date = new Date() } = {}) {
  const safeDate = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  let dateStamp = '';
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Bangkok',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(safeDate);
    const y = parts.find((p) => p.type === 'year')?.value || '2026';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    dateStamp = `${y}${m}${d}`;
  } catch {
    dateStamp = safeDate.toISOString().slice(0, 10).replace(/-/g, '');
  }

  const code = typeof course?.subjectCode === 'string' ? course.subjectCode.trim() : '';
  void source;
  const rawBase = code ? `Scores_${code}_${dateStamp}` : `Scores_${dateStamp}`;
  return validateExportFilename(rawBase, EXPORT_FORMATS.XLSX).baseName;
}

export function getExportActionState({
  matrix = null,
  busy = false,
  loading = false,
  format = EXPORT_FORMATS.XLSX,
} = {}) {
  const isCsv = format === EXPORT_FORMATS.CSV;
  const totalRows = matrix?.totalRows || 0;
  const totalCols = matrix?.totalCols || 0;
  const sheetCount = matrix?.sheets?.length || 1;
  const canDownload = !busy && !loading && Boolean(matrix?.canExport);
  const canSavePreset = !busy && !loading && totalCols > 0 && !(matrix?.reconciliation?.hasBlockingIssues);

  const downloadLabel = busy
    ? 'กำลังสร้างไฟล์ส่งออก...'
    : isCsv
      ? `ดาวน์โหลดไฟล์ CSV (${totalRows} แถว)`
      : `ดาวน์โหลดไฟล์ XLSX (${totalRows} แถว)`;

  const dimensionText = isCsv
    ? `แถวจริง ${totalRows} แถว × ${totalCols} คอลัมน์ (CSV 1 ตาราง UTF-8 BOM)`
    : `แถวจริง ${totalRows} แถว × ${totalCols} คอลัมน์ (${sheetCount} ชีตใน XLSX)`;

  return {
    canDownload,
    canSavePreset,
    splitRoomsDisabled: isCsv,
    showCsvWarning: isCsv,
    downloadLabel,
    dimensionText,
    warningCount: Array.isArray(matrix?.warnings) ? matrix.warnings.length : 0,
  };
}

function triggerLocalFileDownload({ content, mimeType, filename }) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }
}

function buildSkeletonCard(progressOverlay = null) {
  const card = createEl('section', {
    className: 'app-card kt-content-loading-host',
    attrs: { role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' },
  });
  card.append(
    createEl('span', {
      className: 'status-badge status-badge--info mb-3',
      text: 'กำลังโหลดข้อมูลสำหรับส่งออก',
    }),
    createEl('h1', { className: 'app-page-title', text: 'ตัวสร้างไฟล์ส่งออกคะแนน', attrs: { id: 'page-heading' } }),
    createEl('p', {
      className: 'app-muted mb-0',
      text: 'กำลังดึงรายชื่อห้องเรียน โครงสร้างรายวิชา Preset และคะแนนตามแหล่งข้อมูลที่เลือก...',
    })
  );
  const group = createEl('div', { className: 'app-skeleton-group', attrs: { 'aria-hidden': 'true' } });
  group.append(
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--title' }),
    createEl('div', { className: 'app-skeleton-line' }),
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--short' })
  );
  card.append(group);
  if (progressOverlay) card.append(progressOverlay);
  return card;
}

export function createExportPageController({
  authService,
  serviceFactory = createDefaultExportService,
  loadSheetJs = loadDefaultSheetJs,
  downloadFile = triggerLocalFileDownload,
  progressController = null,
}) {
  const progress = createPageProgress({ controller: progressController, zone: 'T' });
  let rootContainer = null;
  let mounted = false;
  let activeCourseId = null;
  let activeTeacherUid = null;
  let loadToken = 0;
  let dragFromIndex = null;
  let previewHostEl = null;

  let state = createInitialState();

  function createInitialState() {
    return {
      loading: false,
      switchingSource: false,
      busy: false,
      loadError: null,
      banner: null,
      workspace: null,
      source: EXPORT_SOURCES.DRAFT,
      selectedClassroomIds: new Set(),
      studentFilterMode: 'all',
      selectedStudentIds: new Set(),
      studentSearchQuery: '',
      includeInactiveStudents: false,
      selectedColumns: [],
      format: EXPORT_FORMATS.XLSX,
      splitRooms: false,
      filenameBase: '',
      filenameCustomized: false,
      activePresetId: '',
      presetNameInput: '',
      confirmDeletePreset: null,
    };
  }

  function resetAllState() {
    loadToken += 1;
    activeCourseId = null;
    activeTeacherUid = null;
    dragFromIndex = null;
    previewHostEl = null;
    state = createInitialState();
    if (rootContainer) {
      rootContainer.replaceChildren();
    }
  }

  authService.registerCleanup(() => {
    mounted = false;
    progress.detach();
    resetAllState();
  });

  function getService() {
    return serviceFactory({
      courseId: activeCourseId,
      teacherUid: activeTeacherUid,
    });
  }

  function getActiveScoresMap() {
    if (!state.workspace) {
      return {};
    }
    return state.source === EXPORT_SOURCES.DRAFT
      ? (state.workspace.draftsByStudentId || {})
      : (state.workspace.publishedByStudentId || {});
  }

  function computeCurrentMatrix() {
    if (!state.workspace) {
      return null;
    }
    return buildExportMatrix({
      course: state.workspace.course,
      classrooms: state.workspace.classrooms,
      chapters: state.workspace.chapters,
      assessments: state.workspace.assessments,
      gradingPolicy: state.workspace.gradingPolicy,
      publishedStructure: state.workspace.publishedStructure,
      students: state.workspace.students,
      scoresByStudentId: getActiveScoresMap(),
      source: state.source,
      selectedClassroomIds: [...state.selectedClassroomIds],
      studentFilterMode: state.studentFilterMode,
      selectedStudentIds: [...state.selectedStudentIds],
      includeInactiveStudents: state.includeInactiveStudents,
      selectedColumns: state.selectedColumns,
      splitRooms: state.splitRooms,
      format: state.format,
      previewLimit: PREVIEW_ROW_LIMIT,
    });
  }

  async function loadWorkspace({ preserveSelection = true, preserveBanner = false } = {}) {
    if (!activeCourseId || !activeTeacherUid) {
      return;
    }
    const token = ++loadToken;
    state.loading = true;
    state.loadError = null;
    if (!preserveBanner) {
      state.banner = null;
    }
    const op = progress.begin(LOAD_SCOPE, { label: LOAD_LABEL });
    render();

    try {
      const service = getService();
      const ws = await service.loadExportWorkspace({ source: state.source, onProgress: op.onProgress });
      op.succeed();
      if (token !== loadToken || !mounted) {
        return;
      }
      state.workspace = ws;

      const validRoomIds = new Set(ws.classrooms.map((r) => r.id));
      if (preserveSelection && state.selectedClassroomIds.size > 0) {
        state.selectedClassroomIds = new Set(
          [...state.selectedClassroomIds].filter((id) => validRoomIds.has(id))
        );
      }
      if (state.selectedClassroomIds.size === 0 && ws.classrooms.length > 0) {
        state.selectedClassroomIds = new Set(ws.classrooms.map((r) => r.id));
      }

      if (!preserveSelection || state.selectedColumns.length === 0) {
        const catalog = buildExportFieldCatalog({
          chapters: ws.chapters,
          assessments: ws.assessments,
          source: state.source,
          publishedStructure: ws.publishedStructure,
        });
        state.selectedColumns = createDefaultExportColumns(catalog);
      }

      if (!state.filenameCustomized || !state.filenameBase) {
        state.filenameBase = buildDefaultExportFilename({
          course: ws.course,
          source: state.source,
        });
      }
    } catch (error) {
      op.fail(error);
      if (token !== loadToken || !mounted) {
        return;
      }
      state.loadError = mapExportServiceError(error).message;
    } finally {
      // PRG-04: clear the busy flag even if unmounted meanwhile (no stuck loading on remount).
      if (token === loadToken) {
        state.loading = false;
        if (mounted) render();
      }
    }
  }

  async function handleSourceChange(nextSource) {
    if (
      !state.workspace ||
      state.busy ||
      state.loading ||
      state.switchingSource ||
      nextSource === state.source
    ) {
      return;
    }

    const token = ++loadToken;
    state.source = nextSource;
    state.banner = null;
    if (!state.filenameCustomized) {
      state.filenameBase = buildDefaultExportFilename({
        course: state.workspace.course,
        source: nextSource,
      });
    }

    const needsFetch =
      (nextSource === EXPORT_SOURCES.DRAFT && state.workspace.draftsByStudentId === null) ||
      (nextSource === EXPORT_SOURCES.PUBLISHED && state.workspace.publishedByStudentId === null);

    if (!needsFetch) {
      render();
      return;
    }

    state.switchingSource = true;
    const op = progress.begin(SOURCE_SCOPE, { label: SOURCE_LABEL });
    render();
    try {
      const service = getService();
      const fetched = await service.loadScoreSource(nextSource, { onProgress: op.onProgress });
      op.succeed();
      if (token !== loadToken || !mounted) {
        return;
      }
      if (nextSource === EXPORT_SOURCES.DRAFT) {
        state.workspace.draftsByStudentId = fetched.draftsByStudentId;
      } else {
        state.workspace.publishedStructure = fetched.publishedStructure;
        state.workspace.publishedByStudentId = fetched.publishedByStudentId;
      }
    } catch (error) {
      op.fail(error);
      if (token !== loadToken || !mounted) {
        return;
      }
      state.banner = { type: 'error', message: mapExportServiceError(error).message };
    } finally {
      if (token === loadToken) {
        state.switchingSource = false;
        if (mounted) render();
      }
    }
  }

  async function handleApplyPreset(presetId) {
    if (!state.workspace || !presetId) {
      return;
    }
    const preset = state.workspace.presets.find((p) => p.id === presetId);
    if (!preset) {
      return;
    }
    state.activePresetId = preset.id;
    state.presetNameInput = preset.name;
    state.format = preset.format === EXPORT_FORMATS.CSV ? EXPORT_FORMATS.CSV : EXPORT_FORMATS.XLSX;
    state.splitRooms = state.format === EXPORT_FORMATS.XLSX && Boolean(preset.splitRooms);
    state.selectedColumns = (preset.columns || []).map((c) => ({
      fieldId: c.fieldId,
      variant: c.variant,
      label: c.label,
    }));

    const targetSource = EXPORT_SOURCES.DRAFT;
    if (targetSource !== state.source) {
      await handleSourceChange(targetSource);
    } else if (!state.filenameCustomized) {
      state.filenameBase = buildDefaultExportFilename({
        course: state.workspace.course,
        source: state.source,
      });
    }

    state.banner = {
      type: 'info',
      message: `โหลด Preset "${preset.name}" เรียบร้อยแล้ว กรุณาตรวจสอบคำเตือนคอลัมน์และ Preview ก่อนดาวน์โหลด`,
    };
    render();
  }

  async function handleSavePreset({ updateExisting = false } = {}) {
    if (!state.workspace || state.busy) {
      return;
    }
    const matrix = computeCurrentMatrix();
    if (!matrix || matrix.totalCols === 0) {
      state.banner = { type: 'error', message: 'กรุณาเลือกอย่างน้อย 1 คอลัมน์ก่อนบันทึก Preset' };
      render();
      return;
    }
    if (matrix.reconciliation.hasBlockingIssues) {
      state.banner = {
        type: 'error',
        message: 'กรุณาลบคอลัมน์ที่ไม่พบในโครงสร้างปัจจุบันออกก่อนบันทึก Preset',
      };
      render();
      return;
    }

    const name = state.presetNameInput.trim();
    if (!name) {
      state.banner = { type: 'error', message: 'กรุณาระบุชื่อ Preset ก่อนบันทึก' };
      render();
      return;
    }

    state.busy = true;
    state.banner = null;
    render();
    try {
      const service = getService();
      const saved = await service.saveExportPreset({
        presetId: updateExisting && state.activePresetId ? state.activePresetId : null,
        name,
        columns: matrix.columns.map((c) => ({
          fieldId: c.fieldId,
          label: c.label,
          variant: c.variant,
        })),
        format: state.format,
        splitRooms: state.format === EXPORT_FORMATS.XLSX && state.splitRooms,
        source: state.source,
      });

      const existingIdx = state.workspace.presets.findIndex((p) => p.id === saved.id);
      if (existingIdx !== -1) {
        state.workspace.presets[existingIdx] = saved;
      } else {
        state.workspace.presets.push(saved);
      }
      state.workspace.presets.sort((a, b) => String(a.name).localeCompare(String(b.name), 'th'));
      state.activePresetId = saved.id;
      state.presetNameInput = saved.name;
      state.banner = {
        type: 'success',
        message: updateExisting
          ? `อัปเดต Preset "${saved.name}" เรียบร้อยแล้ว`
          : `บันทึก Preset "${saved.name}" เรียบร้อยแล้ว`,
      };
    } catch (error) {
      state.banner = { type: 'error', message: mapExportServiceError(error).message };
    } finally {
      state.busy = false;
      if (mounted) {
        render();
      }
    }
  }

  async function handleConfirmDeletePreset() {
    const preset = state.confirmDeletePreset;
    if (!preset || state.busy) {
      return;
    }
    state.busy = true;
    state.confirmDeletePreset = null;
    state.banner = null;
    render();

    try {
      const service = getService();
      await service.deleteExportPreset({ presetId: preset.id });
      state.workspace.presets = state.workspace.presets.filter((p) => p.id !== preset.id);
      if (state.activePresetId === preset.id) {
        state.activePresetId = '';
        state.presetNameInput = '';
      }
      state.banner = {
        type: 'success',
        message: `ลบ Preset "${preset.name}" เรียบร้อยแล้ว`,
      };
    } catch (error) {
      state.banner = { type: 'error', message: mapExportServiceError(error).message };
    } finally {
      state.busy = false;
      if (mounted) {
        render();
      }
    }
  }

  async function handleDownloadExport() {
    if (!state.workspace || state.busy || state.loading || state.switchingSource) {
      return;
    }
    const matrix = computeCurrentMatrix();
    if (!matrix || !matrix.canExport) {
      state.banner = {
        type: 'error',
        message: matrix?.errors?.[0] || 'ข้อมูลยังไม่พร้อมสำหรับส่งออก กรุณาตรวจสอบอีกครั้ง',
      };
      render();
      return;
    }

    const { filename } = validateExportFilename(state.filenameBase, state.format);
    state.busy = true;
    state.banner = null;
    render();

    try {
      // D017: record PII-minimized export audit log BEFORE triggering browser download
      const service = getService();
      const auditResult = await service.recordExportAudit({
        source: matrix.source,
        format: matrix.format,
        splitRooms: matrix.splitRooms,
        classroomIds: [...state.selectedClassroomIds],
        studentCount: matrix.totalRows,
        columnCount: matrix.totalCols,
        presetId: state.activePresetId || null,
      });

      if (matrix.format === EXPORT_FORMATS.CSV) {
        const csvText = serializeMatrixToCsv(matrix);
        downloadFile({
          content: csvText,
          mimeType: 'text/csv;charset=utf-8',
          filename,
        });
      } else {
        const xlsxModule = await loadSheetJs();
        const bytes = serializeMatrixToXlsxBytes(matrix, xlsxModule);
        downloadFile({
          content: bytes,
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          filename,
        });
      }

      state.banner = {
        type: 'success',
        message: `สร้างไฟล์ ${filename} และส่งคำสั่งดาวน์โหลดไปยังเบราว์เซอร์เรียบร้อยแล้ว (${matrix.totalRows} แถว × ${matrix.totalCols} คอลัมน์ · รหัสอ้างอิง ${auditResult.operationId})`,
      };
    } catch (error) {
      state.banner = {
        type: 'error',
        message: mapExportServiceError(error).message,
      };
    } finally {
      state.busy = false;
      if (mounted) {
        render();
      }
    }
  }

  function renderPreviewContent(matrix) {
    const fragment = document.createDocumentFragment();
    const actionState = getExportActionState({
      matrix,
      busy: state.busy,
      loading: state.loading || state.switchingSource,
      format: state.format,
    });

    const summaryBar = createEl('div', { className: 'export-preview-meta' });
    summaryBar.append(
      createEl('span', {
        className: 'status-badge status-badge--info',
        text: 'แหล่งข้อมูล: คะแนนล่าสุดที่บันทึกในระบบ',
      }),
      createEl('span', {
        className: 'status-badge status-badge--success',
        text: actionState.dimensionText,
        attrs: { 'data-export-dimensions': 'true' },
      })
    );
    if (matrix.format === EXPORT_FORMATS.XLSX && matrix.splitRooms && matrix.sheets.length > 0) {
      summaryBar.append(
        createEl('span', {
          className: 'app-muted small',
          text: `ชีต: ${matrix.sheets.map((s) => `${s.sheetName} (${s.rows.length})`).join(', ')}`,
        })
      );
    }
    fragment.append(summaryBar);

    if (matrix.errors.length > 0) {
      const errBox = createEl('div', {
        className: 'app-alert app-alert--error',
        attrs: { role: 'alert' },
      });
      const list = createEl('ul', { className: 'mb-0 ps-3' });
      for (const err of matrix.errors) {
        list.append(createEl('li', { text: err }));
      }
      errBox.append(list);
      fragment.append(errBox);
    }

    if (matrix.totalRows > 0 && matrix.totalCols > 0) {
      const note = createEl('p', {
        className: 'app-muted small mb-2',
        text: `ตัวอย่าง ${Math.min(PREVIEW_ROW_LIMIT, matrix.totalRows)} แถวแรกจากทั้งหมด ${matrix.totalRows} แถว (ตรงกับข้อมูลที่จะสร้างในไฟล์จริงทุกคอลัมน์ · "—" หมายถึงช่องว่างในไฟล์)`,
      });
      fragment.append(note);

      const scrollWrap = createEl('div', { className: 'table-scroll-x export-preview-wrap' });
      const table = createEl('table', {
        className: 'app-table export-preview-table',
        attrs: { 'data-export-preview-table': 'true' },
      });
      const thead = createEl('thead');
      const headRow = createEl('tr');
      for (const header of matrix.headers) {
        headRow.append(createEl('th', { text: header, attrs: { scope: 'col' } }));
      }
      thead.append(headRow);
      table.append(thead);

      const tbody = createEl('tbody');
      for (const row of matrix.previewRows) {
        const tr = createEl('tr');
        for (const cell of row.cells) {
          const td = createEl('td', {
            className: cell.valueType === 'number' ? 'text-end app-num' : '',
            text: cell.displayValue,
          });
          tr.append(td);
        }
        tbody.append(tr);
      }
      table.append(tbody);
      scrollWrap.append(table);
      fragment.append(scrollWrap);
    }

    const actions = createEl('div', { className: 'app-actions' });
    const downloadAttrs = {
      type: 'button',
      'data-action': 'download-export',
    };
    if (!actionState.canDownload) {
      downloadAttrs.disabled = 'disabled';
    }
    const downloadBtn = createEl('button', {
      className: 'app-btn app-btn--luxury',
      attrs: downloadAttrs,
    });
    downloadBtn.append(createIcon('file-export'), createEl('span', { text: actionState.downloadLabel }));
    downloadBtn.addEventListener('click', () => {
      handleDownloadExport();
    });
    actions.append(downloadBtn);
    fragment.append(actions);

    return fragment;
  }

  function refreshPreviewOnly() {
    if (!previewHostEl) {
      return;
    }
    const matrix = computeCurrentMatrix();
    if (!matrix) {
      return;
    }
    previewHostEl.replaceChildren(renderPreviewContent(matrix));
  }

  function buildSection1Source() {
    const card = createEl('section', { className: 'app-card' });
    card.append(
      createEl('h2', { className: 'app-section-title', text: '1. แหล่งข้อมูลคะแนน' }),
      createEl('p', {
        className: 'app-muted small mb-3',
        text: 'ส่งออกจากคะแนนล่าสุดที่บันทึกในระบบ (ชุดเดียวกับที่นักเรียนเห็นเมื่อเปิดระบบตรวจคะแนน) คอลัมน์ผลรวมคำนวณจากทุกคะแนน ไม่ใช่เฉพาะคอลัมน์ที่ติ๊ก',
      })
    );

    const radioGroup = createEl('div', {
      className: 'export-radio-group',
      attrs: { role: 'radiogroup', 'aria-label': 'เลือกแหล่งข้อมูลคะแนน' },
    });

    const options = [
      {
        value: EXPORT_SOURCES.DRAFT,
        title: 'คะแนนล่าสุดในระบบ',
        desc: 'รวมคะแนนทุกชิ้นงานที่บันทึกแล้ว และเลือกส่งออกหมายเหตุของครูได้',
      },
    ];

    for (const opt of options) {
      const label = createEl('label', {
        className: `export-radio-card ${state.source === opt.value ? 'export-radio-card--active' : ''}`,
      });
      const inputAttrs = {
        type: 'radio',
        name: 'export-source',
        value: opt.value,
        'data-export-source': opt.value,
      };
      if (state.source === opt.value) {
        inputAttrs.checked = 'checked';
      }
      if (state.busy || state.loading || state.switchingSource) {
        inputAttrs.disabled = 'disabled';
      }
      const input = createEl('input', { attrs: inputAttrs });
      input.addEventListener('change', () => {
        if (input.checked) {
          handleSourceChange(opt.value);
        }
      });
      const textWrap = createEl('span', { className: 'export-radio-text' });
      textWrap.append(
        createEl('strong', { className: 'd-block', text: opt.title }),
        createEl('span', { className: 'app-muted small d-block', text: opt.desc })
      );
      label.append(input, textWrap);
      radioGroup.append(label);
    }

    card.append(radioGroup);
    if (state.switchingSource) {
      const sourceBar = progress.bar(SOURCE_SCOPE, { label: SOURCE_LABEL });
      sourceBar.classList.add('mt-3');
      card.append(sourceBar);
    }
    return card;
  }

  function buildSection2Filters() {
    const ws = state.workspace;
    const card = createEl('section', { className: 'app-card' });
    const head = createEl('div', { className: 'app-section-header mb-3' });
    head.append(
      createEl('h2', { className: 'app-section-title mb-0', text: '2. ห้องเรียนและขอบเขตนักเรียน' })
    );

    const roomActions = createEl('div', { className: 'app-header-actions' });
    const selectAllBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'เลือกทุกห้อง',
      attrs: { type: 'button', 'data-action': 'rooms-select-all' },
    });
    selectAllBtn.addEventListener('click', () => {
      state.selectedClassroomIds = new Set(ws.classrooms.map((r) => r.id));
      render();
    });
    const clearRoomsBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ล้างห้อง',
      attrs: { type: 'button', 'data-action': 'rooms-clear-all' },
    });
    clearRoomsBtn.addEventListener('click', () => {
      state.selectedClassroomIds = new Set();
      render();
    });
    roomActions.append(selectAllBtn, clearRoomsBtn);
    head.append(roomActions);
    card.append(head);

    if (ws.classrooms.length === 0) {
      card.append(createEl('p', { className: 'app-muted mb-0', text: 'ยังไม่มีห้องเรียนที่เปิดใช้งานในรายวิชานี้' }));
      return card;
    }

    const roomGrid = createEl('div', { className: 'publish-checkbox-grid mb-3' });
    for (const room of ws.classrooms) {
      const checked = state.selectedClassroomIds.has(room.id);
      const countInRoom = ws.students.filter(
        (s) => s.classroomId === room.id && (state.includeInactiveStudents || s.active === true)
      ).length;
      const item = createEl('label', { className: 'publish-check-item' });
      const cb = createEl('input', {
        attrs: {
          type: 'checkbox',
          'data-room-checkbox': room.id,
          ...(checked ? { checked: 'checked' } : {}),
        },
      });
      cb.addEventListener('change', () => {
        if (cb.checked) {
          state.selectedClassroomIds.add(room.id);
        } else {
          state.selectedClassroomIds.delete(room.id);
        }
        render();
      });
      item.append(cb, createEl('span', { text: `${room.name} (${countInRoom} คน)` }));
      roomGrid.append(item);
    }
    card.append(roomGrid);

    // Student scope mode
    const modeRow = createEl('div', { className: 'export-inline-controls mb-2' });
    for (const [modeVal, labelText] of [
      ['all', 'นักเรียนทุกคนในห้องที่เลือก'],
      ['selected', 'เลือกนักเรียนเฉพาะรายคน'],
    ]) {
      const lbl = createEl('label', { className: 'publish-check-item' });
      const radio = createEl('input', {
        attrs: {
          type: 'radio',
          name: 'export-student-mode',
          value: modeVal,
          'data-student-mode': modeVal,
          ...(state.studentFilterMode === modeVal ? { checked: 'checked' } : {}),
        },
      });
      radio.addEventListener('change', () => {
        if (radio.checked) {
          state.studentFilterMode = modeVal;
          render();
        }
      });
      lbl.append(radio, createEl('span', { text: labelText }));
      modeRow.append(lbl);
    }

    const inactiveLbl = createEl('label', { className: 'publish-check-item' });
    const inactiveCb = createEl('input', {
      attrs: {
        type: 'checkbox',
        ...(state.includeInactiveStudents ? { checked: 'checked' } : {}),
      },
    });
    inactiveCb.addEventListener('change', () => {
      state.includeInactiveStudents = inactiveCb.checked;
      render();
    });
    inactiveLbl.append(inactiveCb, createEl('span', { text: 'รวมนักเรียนที่ปิดใช้งาน' }));
    modeRow.append(inactiveLbl);
    card.append(modeRow);

    if (state.studentFilterMode === 'selected') {
      const classroomById = new Map(ws.classrooms.map((r) => [r.id, r]));
      const queryText = state.studentSearchQuery.trim().toLowerCase();
      const matchingStudents = ws.students
        .filter((s) => {
          if (!state.includeInactiveStudents && s.active !== true) return false;
          if (!state.selectedClassroomIds.has(s.classroomId)) return false;
          if (!queryText) return true;
          return (
            String(s.studentId).toLowerCase().includes(queryText) ||
            String(s.fullName).toLowerCase().includes(queryText)
          );
        })
        .sort((a, b) => {
          const rA = classroomById.get(a.classroomId)?.sortOrder ?? 0;
          const rB = classroomById.get(b.classroomId)?.sortOrder ?? 0;
          return rA !== rB ? rA - rB : (a.number ?? 0) - (b.number ?? 0);
        });

      const pickerBox = createEl('div', { className: 'export-student-picker mt-2' });
      const searchBar = createEl('div', { className: 'export-inline-controls mb-2' });
      const searchInput = createEl('input', {
        className: 'app-input',
        attrs: {
          type: 'search',
          placeholder: 'ค้นหารหัสนักเรียนหรือชื่อ-นามสกุล...',
          'aria-label': 'ค้นหานักเรียนเพื่อเลือกส่งออก',
          value: state.studentSearchQuery,
        },
      });
      searchInput.addEventListener('input', () => {
        state.studentSearchQuery = searchInput.value;
        render();
      });

      const pickAllBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: `เลือกทั้งหมดที่แสดง (${matchingStudents.length})`,
        attrs: { type: 'button' },
      });
      pickAllBtn.addEventListener('click', () => {
        for (const s of matchingStudents) {
          state.selectedStudentIds.add(s.studentId);
        }
        render();
      });
      const clearPickBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ล้างรายชื่อ',
        attrs: { type: 'button' },
      });
      clearPickBtn.addEventListener('click', () => {
        state.selectedStudentIds.clear();
        render();
      });
      searchBar.append(searchInput, pickAllBtn, clearPickBtn);
      pickerBox.append(searchBar);

      const listWrap = createEl('div', { className: 'export-student-list' });
      if (matchingStudents.length === 0) {
        listWrap.append(createEl('p', { className: 'app-muted small mb-0 p-2', text: 'ไม่พบนักเรียนที่ตรงกับคำค้นหา' }));
      } else {
        for (const s of matchingStudents) {
          const roomName = classroomById.get(s.classroomId)?.name || s.classroomId;
          const lbl = createEl('label', { className: 'publish-check-item' });
          const cb = createEl('input', {
            attrs: {
              type: 'checkbox',
              'data-student-checkbox': s.studentId,
              ...(state.selectedStudentIds.has(s.studentId) ? { checked: 'checked' } : {}),
            },
          });
          cb.addEventListener('change', () => {
            if (cb.checked) {
              state.selectedStudentIds.add(s.studentId);
            } else {
              state.selectedStudentIds.delete(s.studentId);
            }
            render();
          });
          lbl.append(cb, createEl('span', { text: `${roomName} · เลขที่ ${s.number} · ${s.studentId} ${s.fullName}` }));
          listWrap.append(lbl);
        }
      }
      pickerBox.append(listWrap);
      card.append(pickerBox);
    }

    return card;
  }

  function buildSection3ColumnsAndPresets(matrix) {
    const ws = state.workspace;
    const catalog = matrix.catalog;
    const card = createEl('section', { className: 'app-card' });

    const head = createEl('div', { className: 'app-section-header mb-3' });
    head.append(
      createEl('h2', { className: 'app-section-title mb-0', text: '3. เลือกคอลัมน์และจัดการ Preset' })
    );
    const quickBtns = createEl('div', { className: 'app-header-actions' });
    const stdBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'คอลัมน์มาตรฐาน',
      attrs: { type: 'button', 'data-action': 'cols-default' },
    });
    stdBtn.addEventListener('click', () => {
      state.selectedColumns = createDefaultExportColumns(catalog);
      render();
    });
    const allBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'เลือกทั้งหมด',
      attrs: { type: 'button', 'data-action': 'cols-select-all' },
    });
    allBtn.addEventListener('click', () => {
      state.selectedColumns = toggleGroupInSelection(state.selectedColumns, catalog.fields, true);
      render();
    });
    const clearBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ล้างคอลัมน์',
      attrs: { type: 'button', 'data-action': 'cols-clear' },
    });
    clearBtn.addEventListener('click', () => {
      state.selectedColumns = [];
      render();
    });
    quickBtns.append(stdBtn, allBtn, clearBtn);
    head.append(quickBtns);
    card.append(head);

    // Preset bar
    const presetPanel = createEl('div', { className: 'export-preset-panel mb-3' });
    const presetLoadRow = createEl('div', { className: 'export-inline-controls mb-2' });
    const presetSelect = createEl('select', {
      className: 'app-input',
      attrs: { 'aria-label': 'เลือก Preset ที่บันทึกไว้', 'data-preset-select': 'true' },
    });
    presetSelect.append(
      createEl('option', {
        text: ws.presets.length > 0 ? '-- เลือก Preset ที่บันทึกไว้ --' : '-- ยังไม่มี Preset ที่บันทึกไว้ --',
        attrs: { value: '' },
      })
    );
    for (const p of ws.presets) {
      presetSelect.append(
        createEl('option', {
          text: `${p.name} (${p.format.toUpperCase()} · ${p.columns.length} คอลัมน์)`,
          attrs: { value: p.id, ...(state.activePresetId === p.id ? { selected: 'selected' } : {}) },
        })
      );
    }
    presetSelect.addEventListener('change', () => {
      const nextId = presetSelect.value;
      if (nextId) {
        handleApplyPreset(nextId);
      } else {
        state.activePresetId = '';
        render();
      }
    });

    const deletePresetBtn = createEl('button', {
      className: 'app-btn app-btn--danger',
      text: 'ลบ Preset',
      attrs: {
        type: 'button',
        'data-action': 'request-delete-preset',
        ...(!state.activePresetId || state.busy ? { disabled: 'disabled' } : {}),
      },
    });
    deletePresetBtn.addEventListener('click', () => {
      const preset = ws.presets.find((p) => p.id === state.activePresetId);
      if (preset) {
        state.confirmDeletePreset = preset;
        render();
      }
    });
    presetLoadRow.append(presetSelect, deletePresetBtn);
    presetPanel.append(presetLoadRow);

    const presetSaveRow = createEl('div', { className: 'export-inline-controls' });
    const presetNameInput = createEl('input', {
      className: 'app-input',
      attrs: {
        type: 'text',
        maxlength: '80',
        placeholder: 'ตั้งชื่อ Preset เช่น ส่งคะแนนกลางภาค...',
        'aria-label': 'ชื่อ Preset สำหรับบันทึก',
        'data-preset-name-input': 'true',
        value: state.presetNameInput,
      },
    });
    presetNameInput.addEventListener('input', () => {
      state.presetNameInput = presetNameInput.value;
    });
    const saveNewPresetBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'บันทึกเป็น Preset ใหม่',
      attrs: {
        type: 'button',
        'data-action': 'save-preset-new',
        ...(state.busy ? { disabled: 'disabled' } : {}),
      },
    });
    saveNewPresetBtn.addEventListener('click', () => {
      handleSavePreset({ updateExisting: false });
    });
    presetSaveRow.append(presetNameInput, saveNewPresetBtn);

    if (state.activePresetId) {
      const updatePresetBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'อัปเดต Preset เดิม',
        attrs: {
          type: 'button',
          'data-action': 'save-preset-update',
          ...(state.busy ? { disabled: 'disabled' } : {}),
        },
      });
      updatePresetBtn.addEventListener('click', () => {
        handleSavePreset({ updateExisting: true });
      });
      presetSaveRow.append(updatePresetBtn);
    }
    presetPanel.append(presetSaveRow);

    // Inline alertdialog for Preset deletion
    if (state.confirmDeletePreset) {
      const dialog = createEl('div', {
        className: 'app-confirm-dialog mt-3',
        attrs: { role: 'alertdialog', 'aria-modal': 'false', 'aria-label': 'ยืนยันการลบ Preset' },
      });
      dialog.append(
        createEl('p', {
          className: 'mb-2 fw-semibold',
          text: `ยืนยันการลบ Preset "${state.confirmDeletePreset.name}"? (ลบเฉพาะรูปแบบการส่งออก ไม่มีผลต่อคะแนนนักเรียน)`,
        })
      );
      const dActions = createEl('div', { className: 'app-actions mt-2' });
      const confirmBtn = createEl('button', {
        className: 'app-btn app-btn--danger',
        text: 'ยืนยันลบ Preset',
        attrs: { type: 'button', 'data-action': 'confirm-delete-preset' },
      });
      confirmBtn.addEventListener('click', () => {
        handleConfirmDeletePreset();
      });
      const cancelBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ยกเลิก',
        attrs: { type: 'button' },
      });
      cancelBtn.addEventListener('click', () => {
        state.confirmDeletePreset = null;
        render();
      });
      dActions.append(confirmBtn, cancelBtn);
      dialog.append(dActions);
      presetPanel.append(dialog);
    }

    card.append(presetPanel);

    // T13 Warning Box
    if (matrix.reconciliation.hasWarnings) {
      const warnBox = createEl('div', {
        className: 'app-alert app-alert--warning mb-3',
        attrs: { role: 'alert', 'data-preset-warning': 'true' },
      });
      warnBox.append(
        createEl('p', {
          className: 'fw-semibold mb-1',
          text: 'พบคอลัมน์จาก Preset หรือรายการเดิมที่ต้องตรวจสอบ (T13 — ระบบไม่จับคู่แทนด้วยชื่อโดยอัตโนมัติ):',
        })
      );
      const list = createEl('ul', { className: 'mb-2 ps-3' });
      for (const w of matrix.reconciliation.warnings) {
        list.append(createEl('li', { text: w }));
      }
      warnBox.append(list);

      if (matrix.reconciliation.hasBlockingIssues) {
        const cleanBtn = createEl('button', {
          className: 'app-btn app-btn--secondary',
          text: 'ลบคอลัมน์ที่ไม่พบ / ใช้ไม่ได้ออก',
          attrs: { type: 'button', 'data-action': 'clean-invalid-columns' },
        });
        cleanBtn.addEventListener('click', () => {
          state.selectedColumns = [...matrix.reconciliation.cleanColumns];
          render();
        });
        warnBox.append(cleanBtn);
      }
      card.append(warnBox);
    }

    // Dynamic field groups
    const selectedKeySet = new Set(state.selectedColumns.map((c) => makeColKey(c.fieldId, c.variant)));
    for (const group of catalog.groups) {
      const grpBox = createEl('div', { className: 'export-field-group mb-3' });
      const grpState = getGroupSelectionState(group.fields, state.selectedColumns);

      const grpHead = createEl('div', { className: 'export-field-group-head' });
      const grpLbl = createEl('label', { className: 'publish-check-item fw-semibold' });
      const grpCb = createEl('input', {
        attrs: {
          type: 'checkbox',
          'data-group-checkbox': group.key,
          ...(grpState.checked ? { checked: 'checked' } : {}),
        },
      });
      grpCb.indeterminate = grpState.indeterminate;
      grpCb.addEventListener('change', () => {
        state.selectedColumns = toggleGroupInSelection(
          state.selectedColumns,
          group.fields,
          grpCb.checked
        );
        render();
      });
      grpLbl.append(grpCb, createEl('span', { text: group.title }));
      grpHead.append(
        grpLbl,
        createEl('span', {
          className: 'app-muted small',
          text: `เลือก ${grpState.selectedCount} / ${grpState.totalCount}`,
        })
      );
      grpBox.append(grpHead);

      if (group.kind === 'assessment_group') {
        const asmtList = createEl('div', { className: 'export-asmt-rows' });
        for (const item of group.assessments) {
          const row = createEl('div', { className: 'export-asmt-row' });
          row.append(
            createEl('div', {
              className: 'export-asmt-title',
              text: item.assessment.title,
            })
          );
          const variantsWrap = createEl('div', { className: 'export-variant-checks' });
          for (const field of item.variants) {
            const isChecked = selectedKeySet.has(makeColKey(field.fieldId, field.variant));
            const vLbl = createEl('label', { className: 'export-chip-check' });
            const vCb = createEl('input', {
              attrs: {
                type: 'checkbox',
                'data-field-checkbox': `${field.fieldId}:${field.variant}`,
                ...(isChecked ? { checked: 'checked' } : {}),
              },
            });
            vCb.addEventListener('change', () => {
              state.selectedColumns = toggleFieldInSelection(state.selectedColumns, field, vCb.checked);
              render();
            });
            vLbl.append(vCb, createEl('span', { text: field.shortVariantLabel }));
            variantsWrap.append(vLbl);
          }
          row.append(variantsWrap);
          asmtList.append(row);
        }
        grpBox.append(asmtList);
      } else {
        const grid = createEl('div', { className: 'publish-checkbox-grid export-group-body' });
        for (const field of group.fields) {
          const isChecked = selectedKeySet.has(makeColKey(field.fieldId, field.variant));
          const fLbl = createEl('label', { className: 'publish-check-item' });
          const fCb = createEl('input', {
            attrs: {
              type: 'checkbox',
              'data-field-checkbox': `${field.fieldId}:${field.variant}`,
              ...(isChecked ? { checked: 'checked' } : {}),
            },
          });
          fCb.addEventListener('change', () => {
            state.selectedColumns = toggleFieldInSelection(state.selectedColumns, field, fCb.checked);
            render();
          });
          fLbl.append(fCb, createEl('span', { text: field.defaultLabel }));
          grid.append(fLbl);
        }
        grpBox.append(grid);
      }

      card.append(grpBox);
    }

    return card;
  }

  function buildSection4ColumnOrder(matrix) {
    const card = createEl('section', { className: 'app-card' });
    card.append(
      createEl('h2', { className: 'app-section-title', text: '4. ลำดับคอลัมน์และชื่อหัวคอลัมน์' }),
      createEl('p', {
        className: 'app-muted small mb-3',
        text: 'ใช้ปุ่ม ขึ้น / ลง (รองรับคีย์บอร์ด) หรือลากวางเพื่อจัดลำดับคอลัมน์ และปรับชื่อหัวคอลัมน์ให้ตรงกับแบบฟอร์มที่ต้องการ',
      })
    );

    if (state.selectedColumns.length === 0) {
      card.append(createEl('p', { className: 'app-muted mb-0', text: 'ยังไม่ได้เลือกคอลัมน์ กรุณาติ๊กเลือกในข้อ 3' }));
      return card;
    }

    const list = createEl('ol', { className: 'export-order-list' });
    state.selectedColumns.forEach((col, index) => {
      const recon = matrix.reconciliation.entries[index];
      const li = createEl('li', {
        className: `export-order-item ${recon && recon.status !== 'ok' ? 'export-order-item--warn' : ''}`,
        attrs: { draggable: 'true', 'data-order-index': String(index) },
      });

      li.addEventListener('dragstart', () => {
        dragFromIndex = index;
      });
      li.addEventListener('dragover', (event) => {
        event.preventDefault();
      });
      li.addEventListener('drop', (event) => {
        event.preventDefault();
        if (dragFromIndex !== null && dragFromIndex !== index) {
          state.selectedColumns = moveSelectedColumn(state.selectedColumns, dragFromIndex, index);
          dragFromIndex = null;
          render();
        }
      });

      const idxBadge = createEl('span', {
        className: 'export-order-num',
        text: String(index + 1),
      });

      const inputWrap = createEl('div', { className: 'export-order-label-wrap' });
      const labelInput = createEl('input', {
        className: 'app-input',
        attrs: {
          type: 'text',
          maxlength: '80',
          'aria-label': `ชื่อหัวคอลัมน์ลำดับที่ ${index + 1}`,
          'data-column-label-input': String(index),
          value: col.label,
        },
      });
      const labelErr = createEl('span', {
        className: 'export-inline-error small',
        text: validateColumnLabel(col.label).error || '',
      });
      labelInput.addEventListener('input', () => {
        state.selectedColumns = updateSelectedColumnLabel(state.selectedColumns, index, labelInput.value);
        const check = validateColumnLabel(labelInput.value);
        labelErr.textContent = check.error || '';
        refreshPreviewOnly();
      });
      inputWrap.append(
        labelInput,
        createEl('span', {
          className: 'app-muted small d-block',
          text: `${col.fieldId} (${col.variant})${recon && recon.status !== 'ok' ? ` · ${recon.status}` : ''}`,
        }),
        labelErr
      );

      const controls = createEl('div', { className: 'export-order-controls' });
      const upBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ขึ้น',
        attrs: {
          type: 'button',
          'data-action': 'move-col-up',
          'data-col-index': String(index),
          'aria-label': `เลื่อนคอลัมน์ ${col.label} ขึ้น`,
          ...(index === 0 ? { disabled: 'disabled' } : {}),
        },
      });
      upBtn.addEventListener('click', () => {
        state.selectedColumns = moveSelectedColumn(state.selectedColumns, index, index - 1);
        render();
      });

      const downBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ลง',
        attrs: {
          type: 'button',
          'data-action': 'move-col-down',
          'data-col-index': String(index),
          'aria-label': `เลื่อนคอลัมน์ ${col.label} ลง`,
          ...(index === state.selectedColumns.length - 1 ? { disabled: 'disabled' } : {}),
        },
      });
      downBtn.addEventListener('click', () => {
        state.selectedColumns = moveSelectedColumn(state.selectedColumns, index, index + 1);
        render();
      });

      const delBtn = createEl('button', {
        className: 'app-btn app-btn--danger',
        text: 'ลบ',
        attrs: {
          type: 'button',
          'data-action': 'remove-col',
          'data-col-index': String(index),
          'aria-label': `ลบคอลัมน์ ${col.label}`,
        },
      });
      delBtn.addEventListener('click', () => {
        state.selectedColumns = state.selectedColumns.filter((_, i) => i !== index);
        render();
      });

      controls.append(upBtn, downBtn, delBtn);
      li.append(idxBadge, inputWrap, controls);
      list.append(li);
    });

    card.append(list);
    return card;
  }

  function buildSection5Format(matrix) {
    const actionState = getExportActionState({
      matrix,
      busy: state.busy,
      loading: state.loading,
      format: state.format,
    });
    const card = createEl('section', { className: 'app-card' });
    card.append(
      createEl('h2', { className: 'app-section-title', text: '5. รูปแบบไฟล์และชื่อไฟล์' })
    );

    const fmtRow = createEl('div', { className: 'export-inline-controls mb-3' });
    for (const [val, labelText] of [
      [EXPORT_FORMATS.XLSX, 'XLSX (.xlsx — แนะนำ คงเลข 0 นำหน้าและชนิดตัวเลข)'],
      [EXPORT_FORMATS.CSV, 'CSV (.csv — UTF-8 BOM ตารางเดียว)'],
    ]) {
      const lbl = createEl('label', { className: 'publish-check-item' });
      const radio = createEl('input', {
        attrs: {
          type: 'radio',
          name: 'export-format',
          value: val,
          'data-export-format': val,
          ...(state.format === val ? { checked: 'checked' } : {}),
        },
      });
      radio.addEventListener('change', () => {
        if (radio.checked) {
          state.format = val;
          if (val === EXPORT_FORMATS.CSV) {
            state.splitRooms = false;
          }
          render();
        }
      });
      lbl.append(radio, createEl('span', { text: labelText }));
      fmtRow.append(lbl);
    }

    const splitLbl = createEl('label', { className: 'publish-check-item' });
    const splitCb = createEl('input', {
      attrs: {
        type: 'checkbox',
        'data-export-split-rooms': 'true',
        ...(state.splitRooms && !actionState.splitRoomsDisabled ? { checked: 'checked' } : {}),
        ...(actionState.splitRoomsDisabled ? { disabled: 'disabled' } : {}),
      },
    });
    splitCb.addEventListener('change', () => {
      state.splitRooms = splitCb.checked;
      render();
    });
    splitLbl.append(
      splitCb,
      createEl('span', {
        text: actionState.splitRoomsDisabled
          ? 'แยก Sheet ตามห้อง (ใช้ได้เฉพาะ XLSX)'
          : 'แยก Sheet ตามห้องเรียน',
      })
    );
    fmtRow.append(splitLbl);
    card.append(fmtRow);

    if (actionState.showCsvWarning) {
      const csvWarn = createEl('div', {
        className: 'app-alert app-alert--warning mb-3',
        attrs: { 'data-csv-warning': 'true' },
      });
      csvWarn.append(
        createEl('p', {
          className: 'mb-0 small',
          text: 'หมายเหตุไฟล์ CSV: Excel ไม่สามารถบังคับชนิดข้อความโดยอัตโนมัติได้ รหัสนักเรียนที่มีเลข 0 นำหน้า (เช่น 00123) อาจถูกตัดเลข 0 เมื่อดับเบิลคลิกเปิดตรง แนะนำใช้ไฟล์ XLSX หรือเปิดใน Excel ผ่าน Data → From Text/CSV และตั้งคอลัมน์รหัสเป็น Text',
        })
      );
      card.append(csvWarn);
    }

    const { filename } = validateExportFilename(state.filenameBase, state.format);
    const nameGroup = createEl('div', { className: 'export-filename-field' });
    const nameLabel = createEl('label', {
      className: 'app-label',
      text: 'ชื่อไฟล์ส่งออก',
      attrs: { for: 'export-filename-input' },
    });
    const nameInput = createEl('input', {
      className: 'app-input',
      attrs: {
        id: 'export-filename-input',
        type: 'text',
        maxlength: '80',
        value: state.filenameBase,
      },
    });
    const previewFileHint = createEl('span', {
      className: 'app-muted small d-block mt-1',
      text: `ไฟล์ที่จะดาวน์โหลดในเครื่อง: ${filename} (สร้างไฟล์ภายในเบราว์เซอร์ ไม่ส่งออกไปบริการภายนอก)`,
    });
    nameInput.addEventListener('input', () => {
      state.filenameBase = nameInput.value;
      state.filenameCustomized = true;
      const updated = validateExportFilename(state.filenameBase, state.format).filename;
      previewFileHint.textContent = `ไฟล์ที่จะดาวน์โหลดในเครื่อง: ${updated} (สร้างไฟล์ภายในเบราว์เซอร์ ไม่ส่งออกไปบริการภายนอก)`;
    });
    nameGroup.append(nameLabel, nameInput, previewFileHint);
    card.append(nameGroup);

    return card;
  }

  function render() {
    if (!rootContainer || !mounted) {
      return;
    }

    if (state.loading && !state.workspace) {
      rootContainer.replaceChildren(buildSkeletonCard(progress.overlay(LOAD_SCOPE, { label: LOAD_LABEL })));
      return;
    }

    const wrapper = createEl('div', { className: 'app-page-stack' });

    if (state.loadError && !state.workspace) {
      const errCard = createEl('section', { className: 'app-card' });
      errCard.append(
        createEl('h1', { className: 'app-page-title', text: 'ตัวสร้างไฟล์ส่งออกคะแนน', attrs: { id: 'page-heading' } }),
        createEl('div', { className: 'app-alert app-alert--error mb-3', text: state.loadError, attrs: { role: 'alert' } })
      );
      const retryBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        text: 'ลองโหลดใหม่',
        attrs: { type: 'button' },
      });
      retryBtn.addEventListener('click', () => loadWorkspace());
      errCard.append(retryBtn);
      wrapper.append(errCard);
      rootContainer.replaceChildren(wrapper);
      return;
    }

    if (!state.workspace) {
      rootContainer.replaceChildren(wrapper);
      return;
    }

    const ws = state.workspace;
    const matrix = computeCurrentMatrix();

    // Header card
    const headerCard = createEl('section', { className: 'app-card' });
    const headerTop = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    const eyebrow = createEl('span', { className: 'kt-eyebrow teacher-page-eyebrow' });
    eyebrow.append(createIcon('file-export', { className: 'teacher-page-eyebrow-icon' }), document.createTextNode('CUSTOM EXPORT'));
    titleWrap.append(
      eyebrow,
      createEl('h1', {
        className: 'app-page-title mb-1',
        text: 'ตัวสร้างไฟล์ส่งออกคะแนน (Custom Export Builder)',
        attrs: { id: 'page-heading' },
      }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: `${ws.course.title} (${ws.course.subjectCode || ws.course.id}) · ภาคเรียนที่ ${ws.course.term}/${ws.course.academicYear}`,
      })
    );
    const refreshBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      attrs: {
        type: 'button',
        'data-action': 'refresh-export',
        ...(state.loading || state.busy ? { disabled: 'disabled' } : {}),
      },
    });
    refreshBtn.append(
      createIcon('rotate-right'),
      createEl('span', { text: state.loading ? 'กำลังรีเฟรช...' : 'รีเฟรชข้อมูลล่าสุด' })
    );
    refreshBtn.addEventListener('click', () => {
      loadWorkspace({ preserveSelection: true, preserveBanner: false });
    });
    headerTop.append(titleWrap, refreshBtn);
    headerCard.append(headerTop);
    if (state.loading) {
      const refreshBar = progress.bar(LOAD_SCOPE, { label: LOAD_LABEL });
      refreshBar.classList.add('mt-3');
      headerCard.append(refreshBar);
    }

    if (state.banner) {
      const cls =
        state.banner.type === 'error'
          ? 'app-alert--error'
          : state.banner.type === 'success'
            ? 'app-alert--success'
            : 'app-alert--info';
      headerCard.append(
        createEl('div', {
          className: `app-alert ${cls} mt-3 mb-0`,
          text: state.banner.message,
          attrs: { role: state.banner.type === 'error' ? 'alert' : 'status', 'data-export-banner': state.banner.type },
        })
      );
    }
    wrapper.append(headerCard);

    wrapper.append(
      buildSection1Source(),
      buildSection2Filters(),
      buildSection3ColumnsAndPresets(matrix),
      buildSection4ColumnOrder(matrix),
      buildSection5Format(matrix)
    );

    // Section 6: Exact Preview & Download
    const previewCard = createEl('section', { className: 'app-card' });
    previewCard.append(
      createEl('h2', { className: 'app-section-title', text: '6. ตัวอย่างไฟล์จริง (Exact Preview) และดาวน์โหลด' })
    );
    previewHostEl = createEl('div', { attrs: { 'data-export-preview-host': 'true' } });
    previewHostEl.append(renderPreviewContent(matrix));
    previewCard.append(previewHostEl);
    wrapper.append(previewCard);

    rootContainer.replaceChildren(wrapper);
  }

  return {
    mount(authState) {
      if (!rootContainer) {
        rootContainer = createEl('div', { className: 'app-page-host' });
      }
      mounted = true;
      progress.attach();
      const nextCourseId = authState?.courseId || null;
      const nextUid = authState?.uid || null;
      const changedSession = nextCourseId !== activeCourseId || nextUid !== activeTeacherUid;
      if (changedSession) {
        activeCourseId = nextCourseId;
        activeTeacherUid = nextUid;
        state = createInitialState();
        loadWorkspace({ preserveSelection: false });
      } else if (!state.workspace && !state.loading) {
        loadWorkspace({ preserveSelection: true });
      } else {
        render();
      }
      return rootContainer;
    },
    unmount() {
      mounted = false;
      progress.detach();
      previewHostEl = null;
    },
  };
}
