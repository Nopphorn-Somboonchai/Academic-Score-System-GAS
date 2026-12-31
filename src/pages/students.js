import {
  MAX_ENROLLMENT_BATCH,
  createDefaultStudentService,
  mapStudentServiceError,
} from '../services/student-service.js';
import {
  IMPORT_ROW_STATUS,
  MAX_IMPORT_FILE_BYTES,
  buildRosterImportPreview,
  parseCsvText,
  parseExcelArrayBuffer,
  suggestColumnMapping,
} from '../utils/roster-import.js';
import { validateClassroomInput, validateStudentInput } from '../utils/validation.js';
import { createIcon } from '../components/icons.js';
import { createPageProgress } from '../components/teacher-progress.js';
import { PROGRESS_MODE, formatBatchProgress, runTrackedParallel } from '../utils/progress-tracker.js';

const LOAD_SCOPE = 'students:load';
const LOAD_LABEL = 'กำลังโหลดห้องเรียนและทะเบียนนักเรียน...';
const IMPORT_SCOPE = 'students:import';
const IMPORT_LABEL = 'กำลังนำเข้าข้อมูลนักเรียน...';

let sheetJsModulePromise = null;

function loadSheetJsModule() {
  if (!sheetJsModulePromise) {
    sheetJsModulePromise = import('xlsx').catch((err) => {
      sheetJsModulePromise = null;
      throw err;
    });
  }
  return sheetJsModulePromise;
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

function createInitialState() {
  return {
    courseId: null,
    teacherUid: null,
    loading: false,
    loaded: false,
    saving: false,
    loadError: null,
    banner: null,
    classrooms: [],
    students: [],
    studentIdsWithScores: new Set(),
    searchQuery: '',
    classroomFilter: 'all',
    showInactiveStudents: false,
    selectedStudentIds: new Set(),
    pendingBulkAction: null,
    classroomForm: null,
    studentForm: null,
    importPanel: null,
    enrollPanel: null,
    pendingArchive: null,
  };
}

export const ROSTER_BULK_ACTION = Object.freeze({
  DEACTIVATE: 'deactivate',
  WITHDRAW: 'withdraw',
  REACTIVATE: 'reactivate',
});

/** Summarizes roster checklist selection and eligibility for each course-level bulk action. */
export function summarizeRosterSelection({
  students = [],
  visibleStudents = [],
  selectedIds = new Set(),
  studentIdsWithScores = new Set(),
  maxBatchSize = MAX_ENROLLMENT_BATCH,
} = {}) {
  const selectedSet = selectedIds instanceof Set ? selectedIds : new Set(selectedIds || []);
  const scoresSet =
    studentIdsWithScores instanceof Set
      ? studentIdsWithScores
      : new Set(studentIdsWithScores || []);

  const selectedStudents = students.filter((student) => selectedSet.has(student.studentId));
  const selectedVisibleCount = visibleStudents.filter((student) =>
    selectedSet.has(student.studentId)
  ).length;
  const selectedTotal = selectedStudents.length;
  const selectedHiddenCount = Math.max(0, selectedTotal - selectedVisibleCount);

  const allVisibleSelected =
    visibleStudents.length > 0 && selectedVisibleCount === visibleStudents.length;
  const someVisibleSelected =
    selectedVisibleCount > 0 && selectedVisibleCount < visibleStudents.length;

  const deactivateEligible = [];
  const deactivateSkipped = [];
  const withdrawEligible = [];
  const withdrawBlocked = [];
  const reactivateEligible = [];
  const reactivateSkipped = [];

  for (const student of selectedStudents) {
    if (student.active) {
      deactivateEligible.push(student);
    } else {
      deactivateSkipped.push(student);
    }

    if (scoresSet.has(student.studentId)) {
      withdrawBlocked.push(student);
    } else {
      withdrawEligible.push(student);
    }

    if (student.schoolActive !== false && !student.active) {
      reactivateEligible.push(student);
    } else {
      reactivateSkipped.push(student);
    }
  }

  return {
    selectedTotal,
    selectedVisibleCount,
    selectedHiddenCount,
    visibleCount: visibleStudents.length,
    allVisibleSelected,
    someVisibleSelected,
    selectedStudents,
    deactivateEligible,
    deactivateSkipped,
    withdrawEligible,
    withdrawBlocked,
    reactivateEligible,
    reactivateSkipped,
    exceedsBatchLimit: selectedTotal > maxBatchSize,
    maxBatchSize,
  };
}

/** Course-level and school-level status of a roster row. */
export function describeStudentStatus(student) {
  if (student.schoolActive === false) {
    return { tone: 'error', text: 'ออกจากโรงเรียน' };
  }
  if (!student.active) {
    return { tone: 'warning', text: 'ปิดในรายวิชานี้' };
  }
  return { tone: 'success', text: 'ใช้งาน' };
}

function sortDisplayedStudents(students, classroomsById) {
  return [...students].sort((a, b) => {
    const roomA = classroomsById.get(a.classroomId);
    const roomB = classroomsById.get(b.classroomId);
    const roomOrderA = roomA ? roomA.sortOrder : Number.MAX_SAFE_INTEGER;
    const roomOrderB = roomB ? roomB.sortOrder : Number.MAX_SAFE_INTEGER;
    if (roomOrderA !== roomOrderB) {
      return roomOrderA - roomOrderB;
    }
    const numDiff = (a.number ?? 0) - (b.number ?? 0);
    if (numDiff !== 0) {
      return numDiff;
    }
    return String(a.studentId || '').localeCompare(String(b.studentId || ''), 'en');
  });
}

function buildSectionSkeleton(title, progressOverlay = null) {
  const card = createEl('section', {
    className: 'app-card',
    attrs: { role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' },
  });
  card.append(
    createEl('span', {
      className: 'status-badge status-badge--info mb-3',
      text: 'กำลังโหลดข้อมูลทะเบียน',
    }),
    createEl('h2', { className: 'app-section-title', text: title }),
    createEl('p', {
      className: 'app-muted mb-0',
      text: 'กำลังดึงรายชื่อห้องเรียนและทะเบียนนักเรียนจากฐานข้อมูล...',
    })
  );
  if (progressOverlay) card.classList.add('kt-content-loading-host');

  const skeleton = createEl('div', {
    className: 'app-skeleton-group',
    attrs: { 'aria-hidden': 'true' },
  });
  skeleton.append(
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--title' }),
    createEl('div', { className: 'app-skeleton-line' }),
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--short' }),
    createEl('div', { className: 'app-skeleton-line' })
  );
  card.append(skeleton);
  if (progressOverlay) card.append(progressOverlay);
  return card;
}

export function createStudentsPageController({
  authService,
  createService = createDefaultStudentService,
  progressController = null,
} = {}) {
  const progress = createPageProgress({ controller: progressController, zone: 'T' });
  let importInFlight = false;
  let state = createInitialState();
  let loadSeq = 0;
  let hostEl = null;
  let rosterResultsEl = null;
  let bulkConfirmHostEl = null;
  let activeAuthState = null;

  function resetState() {
    loadSeq += 1;
    importInFlight = false;
    progress.detach();
    state = createInitialState();
    rosterResultsEl = null;
    bulkConfirmHostEl = null;
  }

  if (authService && typeof authService.registerCleanup === 'function') {
    authService.registerCleanup(() => {
      resetState();
    });
  }

  function getService() {
    return createService({
      courseId: activeAuthState?.courseId,
      teacherUid: activeAuthState?.uid,
    });
  }

  async function loadData({ force = false } = {}) {
    const courseId = activeAuthState?.courseId || null;
    const teacherUid = activeAuthState?.uid || null;
    if (!courseId || !teacherUid) {
      return;
    }

    const sameSession =
      state.loaded && state.courseId === courseId && state.teacherUid === teacherUid;
    if (sameSession && !force) {
      return;
    }

    const switchedCourse = state.courseId !== null && state.courseId !== courseId;
    if (switchedCourse) {
      state.selectedStudentIds = new Set();
      state.pendingBulkAction = null;
      state.pendingArchive = null;
      state.classroomForm = null;
      state.studentForm = null;
      state.importPanel = null;
      state.enrollPanel = null;
      state.banner = null;
    }

    const seq = ++loadSeq;
    state.courseId = courseId;
    state.teacherUid = teacherUid;
    state.loading = true;
    state.loadError = null;
    const op = progress.begin(LOAD_SCOPE, { label: LOAD_LABEL });
    renderCurrent();

    try {
      const service = getService();
      // No service hook here: count the same 2 real reads as they settle (zero extra reads).
      const [classrooms, students] = await runTrackedParallel(
        [
          () => service.listClassrooms({ includeInactive: true }),
          () => service.listStudents({ includeInactive: true }),
        ],
        {
          onProgress: (p) =>
            op.onProgress({
              ...p,
              detail: formatBatchProgress({
                mode: PROGRESS_MODE.TASK_BASED,
                actionLabel: 'โหลดแล้ว',
                unitLabel: 'รายการ',
                completed: p.completed,
                total: p.total,
              }),
            }),
        }
      );
      const studentIdsWithScores =
        typeof service.listStudentIdsWithScores === 'function'
          ? await service.listStudentIdsWithScores()
          : new Set();
      op.succeed();
      if (seq !== loadSeq) {
        return;
      }
      state.classrooms = classrooms;
      state.students = students;
      state.studentIdsWithScores =
        studentIdsWithScores instanceof Set
          ? studentIdsWithScores
          : new Set(studentIdsWithScores || []);
      const validIds = new Set(students.map((item) => item.studentId));
      state.selectedStudentIds = new Set(
        [...state.selectedStudentIds].filter((id) => validIds.has(id))
      );
      if (state.selectedStudentIds.size === 0) {
        state.pendingBulkAction = null;
      }
      state.loaded = true;
      state.loading = false;
      state.loadError = null;
    } catch (error) {
      op.fail(error);
      if (seq !== loadSeq) {
        return;
      }
      state.loading = false;
      state.loadError = mapStudentServiceError(error);
    }

    renderCurrent();
  }

  function nextClassroomSortOrder() {
    if (state.classrooms.length === 0) {
      return 1;
    }
    const maxOrder = state.classrooms.reduce(
      (max, room) => Math.max(max, Number.isInteger(room.sortOrder) ? room.sortOrder : 0),
      0
    );
    return maxOrder + 1;
  }

  function nextStudentNumberForClassroom(classroomId) {
    const inRoom = state.students.filter((s) => s.classroomId === classroomId && s.active);
    if (inRoom.length === 0) {
      return 1;
    }
    const maxNum = inRoom.reduce(
      (max, s) => Math.max(max, Number.isInteger(s.number) ? s.number : 0),
      0
    );
    return maxNum + 1;
  }

  function openCreateClassroomForm() {
    state.banner = null;
    state.pendingArchive = null;
    state.pendingBulkAction = null;
    state.studentForm = null;
    state.importPanel = null;
    state.enrollPanel = null;
    state.classroomForm = {
      mode: 'create',
      classroomId: null,
      name: '',
      sortOrder: String(nextClassroomSortOrder()),
      errors: {},
      formError: null,
    };
    renderCurrent({ focusSelector: '[data-focus-target="classroom-name"]' });
  }

  function openEditClassroomForm(room) {
    state.banner = null;
    state.pendingArchive = null;
    state.pendingBulkAction = null;
    state.studentForm = null;
    state.importPanel = null;
    state.enrollPanel = null;
    state.classroomForm = {
      mode: 'edit',
      classroomId: room.id,
      name: room.name || '',
      sortOrder: String(room.sortOrder ?? 1),
      errors: {},
      formError: null,
    };
    renderCurrent({ focusSelector: '[data-focus-target="classroom-name"]' });
  }

  function openCreateStudentForm() {
    const activeRooms = state.classrooms.filter((room) => room.active);
    if (activeRooms.length === 0) {
      return;
    }
    const defaultRoomId =
      state.classroomFilter !== 'all' &&
      activeRooms.some((room) => room.id === state.classroomFilter)
        ? state.classroomFilter
        : activeRooms[0].id;

    state.banner = null;
    state.pendingArchive = null;
    state.pendingBulkAction = null;
    state.classroomForm = null;
    state.importPanel = null;
    state.enrollPanel = null;
    state.studentForm = {
      mode: 'create',
      studentId: '',
      fullName: '',
      classroomId: defaultRoomId,
      originalClassroomId: defaultRoomId,
      number: String(nextStudentNumberForClassroom(defaultRoomId)),
      errors: {},
      formError: null,
    };
    renderCurrent({ focusSelector: '[data-focus-target="student-id"]' });
  }

  function openEditStudentForm(student) {
    state.banner = null;
    state.pendingArchive = null;
    state.pendingBulkAction = null;
    state.classroomForm = null;
    state.importPanel = null;
    state.enrollPanel = null;
    state.studentForm = {
      mode: 'edit',
      studentId: student.studentId,
      fullName: student.fullName || '',
      classroomId: student.classroomId || '',
      originalClassroomId: student.classroomId || '',
      number: String(student.number ?? 1),
      errors: {},
      formError: null,
    };
    renderCurrent({ focusSelector: '[data-focus-target="student-fullname"]' });
  }

  function openImportPanel() {
    const activeRooms = state.classrooms.filter((room) => room.active);
    if (activeRooms.length === 0) {
      return;
    }
    state.banner = null;
    state.pendingArchive = null;
    state.pendingBulkAction = null;
    state.classroomForm = null;
    state.studentForm = null;
    state.enrollPanel = null;
    state.importPanel = {
      parsing: false,
      fileName: '',
      fileType: null,
      rawBuffer: null,
      sheetNames: [],
      selectedSheet: null,
      headers: [],
      rows: [],
      mapping: { studentId: null, fullName: null, classroom: null, number: null },
      defaultClassroomId: '',
      filterStatus: 'all',
      parseError: null,
      submitError: null,
    };
    renderCurrent({ focusSelector: '[data-focus-target="import-file"]' });
  }

  async function handleImportFileSelected(file) {
    if (!state.importPanel || !file) {
      return;
    }

    const panel = state.importPanel;
    const lowerName = String(file.name || '').toLowerCase();
    const isCsv = lowerName.endsWith('.csv');
    const isExcel = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls');

    panel.fileName = file.name || '';
    panel.parseError = null;
    panel.submitError = null;
    panel.headers = [];
    panel.rows = [];
    panel.sheetNames = [];
    panel.selectedSheet = null;
    panel.rawBuffer = null;

    if (!isCsv && !isExcel) {
      panel.parseError = 'รองรับเฉพาะไฟล์ .csv, .xlsx หรือ .xls เท่านั้น';
      renderCurrent();
      return;
    }

    if (file.size > MAX_IMPORT_FILE_BYTES) {
      panel.parseError = 'ไฟล์มีขนาดเกิน 5 MB กรุณาแยกไฟล์หรือลดขนาดก่อนนำเข้า';
      renderCurrent();
      return;
    }

    panel.parsing = true;
    panel.fileType = isCsv ? 'csv' : 'xlsx';
    renderCurrent();

    try {
      if (isCsv) {
        const text = await file.text();
        if (state.importPanel !== panel) {
          return;
        }
        const parsed = parseCsvText(text);
        if (parsed.headers.length === 0 || parsed.rows.length === 0) {
          panel.parseError = 'ไม่พบหัวตารางหรือแถวข้อมูลนักเรียนในไฟล์ CSV ที่เลือก';
        } else {
          panel.headers = parsed.headers;
          panel.rows = parsed.rows;
          panel.mapping = suggestColumnMapping(parsed.headers);
        }
      } else {
        const [buffer, xlsxModule] = await Promise.all([
          file.arrayBuffer(),
          loadSheetJsModule(),
        ]);
        if (state.importPanel !== panel) {
          return;
        }
        const parsed = parseExcelArrayBuffer(buffer, xlsxModule);
        panel.rawBuffer = buffer;
        panel.sheetNames = parsed.sheetNames;
        panel.selectedSheet = parsed.selectedSheet;
        if (parsed.headers.length === 0 || parsed.rows.length === 0) {
          panel.parseError = 'ไม่พบหัวตารางหรือแถวข้อมูลนักเรียนในชีตที่เลือก';
        } else {
          panel.headers = parsed.headers;
          panel.rows = parsed.rows;
          panel.mapping = suggestColumnMapping(parsed.headers);
        }
      }
    } catch {
      if (state.importPanel !== panel) {
        return;
      }
      panel.parseError =
        'ไม่สามารถอ่านไฟล์ได้ กรุณาตรวจสอบว่าไฟล์ไม่เสียหายและบันทึกเป็น UTF-8 CSV หรือ Excel (.xlsx)';
    } finally {
      if (state.importPanel === panel) {
        panel.parsing = false;
        renderCurrent();
      }
    }
  }

  async function handleImportSheetChange(nextSheetName) {
    const panel = state.importPanel;
    if (!panel || !panel.rawBuffer || panel.parsing) {
      return;
    }

    panel.parsing = true;
    panel.parseError = null;
    panel.submitError = null;
    renderCurrent();

    try {
      const xlsxModule = await loadSheetJsModule();
      if (state.importPanel !== panel) {
        return;
      }
      const parsed = parseExcelArrayBuffer(panel.rawBuffer, xlsxModule, {
        sheetName: nextSheetName,
      });
      panel.selectedSheet = parsed.selectedSheet;
      panel.headers = parsed.headers;
      panel.rows = parsed.rows;
      panel.mapping = suggestColumnMapping(parsed.headers);
      if (parsed.headers.length === 0 || parsed.rows.length === 0) {
        panel.parseError = 'ไม่พบหัวตารางหรือแถวข้อมูลนักเรียนในชีตที่เลือก';
      }
    } catch {
      if (state.importPanel === panel) {
        panel.parseError = 'ไม่สามารถอ่านชีตที่เลือกได้';
      }
    } finally {
      if (state.importPanel === panel) {
        panel.parsing = false;
        renderCurrent();
      }
    }
  }

  async function handleConfirmImport(preview) {
    const panel = state.importPanel;
    if (
      !panel ||
      state.saving ||
      panel.parsing ||
      preview.exceededRowLimit ||
      preview.committableStudents.length === 0
    ) {
      return;
    }

    state.saving = true;
    panel.submitError = null;
    panel.submitOutcome = '';
    importInFlight = true;
    const op = progress.begin(IMPORT_SCOPE, { label: IMPORT_LABEL, hold: true });
    renderCurrent();

    try {
      const service = getService();
      const result = await service.importRosterStudents(preview.committableStudents, {
        filename: panel.fileName,
        onProgress: op.onProgress,
      });
      op.succeed();
      importInFlight = false;
      const skippedCount =
        result.skippedConflicts.length +
        preview.summary.conflictCount +
        preview.summary.duplicateInFileCount +
        preview.summary.errorCount;

      state.importPanel = null;
      await loadData({ force: true });
      state.saving = false;
      state.banner = {
        tone: 'success',
        title: `นำเข้านักเรียนสำเร็จ ${result.importedCount} รายการ`,
        detail:
          skippedCount > 0
            ? `ข้ามรายการที่ซ้ำกับทะเบียนเดิมหรือมีข้อผิดพลาด ${skippedCount} แถวโดยไม่เขียนทับข้อมูลเดิม`
            : 'เพิ่มข้อมูลนักเรียนครบทุกรายการที่ผ่านการตรวจแล้ว',
      };
      renderCurrent();
    } catch (error) {
      op.fail(error);
      importInFlight = false;
      panel.submitOutcome = progress.outcome(IMPORT_SCOPE);
      const mapped = mapStudentServiceError(error);
      const partial = error?.partialResult;
      if (partial && partial.importedCount > 0) {
        await loadData({ force: true });
        if (state.importPanel === panel) {
          panel.submitError = `${mapped.message} (บันทึกสำเร็จไปแล้ว ${partial.importedCount} รายการก่อนเกิดข้อผิดพลาด ระบบจะข้ามรายการที่บันทึกแล้วหากกดนำเข้าซ้ำ)`;
        }
      } else if (state.importPanel === panel) {
        panel.submitError = mapped.message;
      }
      state.saving = false;
      renderCurrent();
    }
  }

  async function handleSaveClassroom(event) {
    event.preventDefault();
    if (state.saving || !state.classroomForm) {
      return;
    }

    const formData = {
      name: state.classroomForm.name,
      sortOrder: state.classroomForm.sortOrder,
    };
    const validated = validateClassroomInput(formData);
    if (!validated.valid) {
      state.classroomForm.errors = validated.errors;
      state.classroomForm.formError = 'กรุณาตรวจสอบข้อมูลห้องเรียนที่กรอก';
      renderCurrent();
      return;
    }

    state.saving = true;
    state.classroomForm.errors = {};
    state.classroomForm.formError = null;
    renderCurrent();

    try {
      const service = getService();
      let successBanner = null;
      if (state.classroomForm.mode === 'create') {
        const created = await service.createClassroom(validated.value);
        state.classrooms = [...state.classrooms, created];
        successBanner = {
          tone: 'success',
          title: `เพิ่มห้องเรียน "${created.name}" เรียบร้อยแล้ว`,
          detail: null,
        };
      } else {
        const updated = await service.updateClassroom(
          state.classroomForm.classroomId,
          validated.value
        );
        state.classrooms = state.classrooms.map((room) =>
          room.id === updated.id ? updated : room
        );
        successBanner = {
          tone: 'success',
          title: `บันทึกการแก้ไขห้องเรียน "${updated.name}" เรียบร้อยแล้ว`,
          detail: null,
        };
      }
      state.classroomForm = null;
      await loadData({ force: true });
      state.saving = false;
      state.banner = successBanner;
      renderCurrent();
    } catch (error) {
      const mapped = mapStudentServiceError(error);
      state.saving = false;
      if (state.classroomForm) {
        state.classroomForm.errors = mapped.fieldErrors || {};
        state.classroomForm.formError = mapped.message;
      }
      renderCurrent();
    }
  }

  async function handleSaveStudent(event) {
    event.preventDefault();
    if (state.saving || !state.studentForm) {
      return;
    }

    const payload = {
      studentId: state.studentForm.studentId,
      fullName: state.studentForm.fullName,
      classroomId: state.studentForm.classroomId,
      number: state.studentForm.number,
    };
    const validated = validateStudentInput(payload);
    if (!validated.valid) {
      state.studentForm.errors = validated.errors;
      state.studentForm.formError = 'กรุณาตรวจสอบข้อมูลนักเรียนที่กรอก';
      renderCurrent();
      return;
    }

    state.saving = true;
    state.studentForm.errors = {};
    state.studentForm.formError = null;
    renderCurrent();

    try {
      const service = getService();
      let successBanner = null;
      if (state.studentForm.mode === 'create') {
        const created = await service.createStudent(validated.value);
        state.students = [...state.students, created];
        successBanner = {
          tone: 'success',
          title: `เพิ่มนักเรียนรหัส ${created.studentId} เรียบร้อยแล้ว`,
          detail: null,
        };
      } else {
        const result = await service.updateStudent(state.studentForm.studentId, validated.value);
        state.students = state.students.map((item) =>
          item.studentId === result.student.studentId ? result.student : item
        );
        successBanner = {
          tone: 'success',
          title: `บันทึกข้อมูลนักเรียนรหัส ${result.student.studentId} เรียบร้อยแล้ว`,
          detail: result.draftSynced
            ? 'อัปเดตห้องเรียนในคะแนนร่างของนักเรียนเรียบร้อยแล้ว'
            : null,
        };
      }
      state.studentForm = null;
      await loadData({ force: true });
      state.saving = false;
      state.banner = successBanner;
      renderCurrent();
    } catch (error) {
      const mapped = mapStudentServiceError(error);
      state.saving = false;
      if (state.studentForm) {
        state.studentForm.errors = mapped.fieldErrors || {};
        state.studentForm.formError = mapped.message;
      }
      renderCurrent();
    }
  }

  async function handleToggleActive(targetType, targetId, nextActive, displayLabel) {
    if (state.saving) {
      return;
    }

    state.saving = true;
    state.banner = null;
    renderCurrent();

    try {
      const service = getService();
      let successBanner = null;
      if (targetType === 'classroom') {
        const updated = await service.setClassroomActive(targetId, nextActive);
        state.classrooms = state.classrooms.map((room) =>
          room.id === updated.id ? updated : room
        );
        successBanner = {
          tone: 'success',
          title: nextActive
            ? `เปิดใช้งานห้องเรียน "${displayLabel}" อีกครั้งแล้ว`
            : `ปิดใช้งานห้องเรียน "${displayLabel}" เรียบร้อยแล้ว`,
          detail: null,
        };
      } else {
        const updated = await service.setStudentActive(targetId, nextActive);
        state.students = state.students.map((item) =>
          item.studentId === updated.studentId ? updated : item
        );
        successBanner = {
          tone: 'success',
          title: nextActive
            ? `เปิดนักเรียนรหัส ${targetId} ในรายวิชานี้อีกครั้งแล้ว`
            : `ปิดนักเรียนรหัส ${targetId} ในรายวิชานี้เรียบร้อยแล้ว`,
          detail: !nextActive
            ? 'คะแนนเดิมยังคงเก็บไว้ในระบบและไม่ถูกลบ'
            : null,
        };
      }
      state.pendingArchive = null;
      await loadData({ force: true });
      state.saving = false;
      state.banner = successBanner;
      renderCurrent();
    } catch (error) {
      const mapped = mapStudentServiceError(error);
      state.saving = false;
      state.banner = {
        tone: 'error',
        title: mapped.message,
        detail: null,
      };
      renderCurrent();
    }
  }

  function buildBanner() {
    if (!state.banner) {
      return null;
    }
    const isError = state.banner.tone === 'error';
    const box = createEl('div', {
      className: `app-alert app-alert--${state.banner.tone}`,
      attrs: { role: isError ? 'alert' : 'status' },
    });
    const headerRow = createEl('div', { className: 'app-alert-row' });
    const textWrap = createEl('div');
    textWrap.append(
      createEl('p', {
        className: state.banner.detail ? 'app-alert-title mb-1' : 'app-alert-title mb-0',
        text: state.banner.title,
      })
    );
    if (state.banner.detail) {
      textWrap.append(createEl('p', { className: 'mb-0', text: state.banner.detail }));
    }

    const dismissBtn = createEl('button', {
      className: 'app-btn app-btn--secondary app-btn--sm',
      text: 'ปิดข้อความ',
      attrs: { type: 'button' },
    });
    dismissBtn.addEventListener('click', () => {
      state.banner = null;
      renderCurrent();
    });

    headerRow.append(textWrap, dismissBtn);
    box.append(headerRow);
    return box;
  }

  async function handleEnrollmentAction(kind, studentId, label) {
    if (state.saving) {
      return;
    }
    state.saving = true;
    state.banner = null;
    renderCurrent();
    try {
      const service = getService();
      let title;
      let detail = null;
      if (kind === 'withdraw') {
        await service.withdrawStudent(studentId);
        title = `ถอนนักเรียนรหัส ${studentId} (${label}) ออกจากรายวิชานี้แล้ว`;
        detail = 'ข้อมูลนักเรียนยังอยู่ในระบบสำหรับรายวิชาอื่น';
      } else if (kind === 'leave-school') {
        await service.setStudentSchoolActive(studentId, false);
        title = `บันทึกว่านักเรียนรหัส ${studentId} ออกจากโรงเรียนแล้ว`;
        detail = 'นักเรียนถูกปิดในทุกรายวิชา คะแนนเดิมยังเก็บไว้และอยู่ในไฟล์สำรอง';
      } else {
        await service.setStudentSchoolActive(studentId, true);
        title = `เปิดสถานะนักเรียนรหัส ${studentId} ในโรงเรียนอีกครั้งแล้ว`;
        detail = 'การลงทะเบียนในแต่ละรายวิชาคงสถานะเดิม';
      }
      state.pendingArchive = null;
      await loadData({ force: true });
      state.saving = false;
      state.banner = { tone: 'success', title, detail };
      renderCurrent();
    } catch (error) {
      const mapped = mapStudentServiceError(error);
      state.saving = false;
      state.pendingArchive = null;
      state.banner = { tone: 'error', title: mapped.message, detail: null };
      renderCurrent();
    }
  }

  const CONFIRM_TEXT = Object.freeze({
    classroom: {
      title: (item) => `ยืนยันการปิดใช้งานห้องเรียน "${item.label}"`,
      body: 'ห้องเรียนที่ปิดใช้งานจะไม่แสดงให้เลือกเมื่อเพิ่มนักเรียนใหม่ แต่ข้อมูลนักเรียนเดิมจะไม่ถูกลบ',
      confirm: 'ยืนยันปิดใช้งาน',
    },
    student: {
      title: (item) => `ยืนยันการปิดนักเรียนรหัส ${item.id} (${item.label}) ในรายวิชานี้`,
      body: 'นักเรียนจะไม่แสดงในหน้ากรอกคะแนนและหน้าตรวจคะแนนของรายวิชานี้ คะแนนเดิมยังเก็บไว้ครบถ้วนและกลับมาเมื่อเปิดใช้งานอีกครั้ง',
      confirm: 'ยืนยันปิดในรายวิชานี้',
    },
    withdraw: {
      title: (item) => `ยืนยันการถอนนักเรียนรหัส ${item.id} (${item.label}) ออกจากรายวิชานี้`,
      body: 'ใช้เมื่อเพิ่มผิดรายวิชา ระบบถอนได้เฉพาะนักเรียนที่ยังไม่มีคะแนนในรายวิชานี้ หากมีคะแนนแล้วให้ใช้ "ปิดในรายวิชา" แทน',
      confirm: 'ยืนยันถอนออก',
    },
    'leave-school': {
      title: (item) => `ยืนยันว่านักเรียนรหัส ${item.id} (${item.label}) ออกจากโรงเรียน`,
      body: 'นักเรียนจะถูกปิดในทุกรายวิชาและค้นหาคะแนนไม่ได้ ข้อมูลและคะแนนเดิมยังเก็บไว้ เปิดกลับได้ภายหลัง',
      confirm: 'ยืนยันออกจากโรงเรียน',
    },
  });

  function buildArchiveConfirmDialog() {
    if (!state.pendingArchive) {
      return null;
    }
    const item = state.pendingArchive;
    const copy = CONFIRM_TEXT[item.type] || CONFIRM_TEXT.student;
    const dialog = createEl('div', {
      className: 'app-alert app-alert--warning',
      attrs: {
        role: 'alertdialog',
        'aria-labelledby': 'archive-confirm-heading',
      },
    });
    dialog.append(
      createEl('p', {
        className: 'app-alert-title mb-1',
        text: copy.title(item),
        attrs: { id: 'archive-confirm-heading' },
      }),
      createEl('p', {
        className: 'mb-2',
        text: copy.body,
      })
    );

    const actions = createEl('div', { className: 'app-actions mt-3' });
    const confirmAttrs = {
      type: 'button',
      'data-action': 'confirm-archive',
      'data-focus-target': 'archive-confirm',
    };
    if (state.saving) {
      confirmAttrs.disabled = 'disabled';
      confirmAttrs['aria-disabled'] = 'true';
    }
    const confirmBtn = createEl('button', {
      className: 'app-btn app-btn--danger',
      text: state.saving ? 'กำลังดำเนินการ...' : copy.confirm,
      attrs: confirmAttrs,
    });
    confirmBtn.addEventListener('click', () => {
      if (item.type === 'classroom' || item.type === 'student') {
        handleToggleActive(item.type, item.id, false, item.label);
      } else {
        handleEnrollmentAction(item.type, item.id, item.label);
      }
    });

    const cancelAttrs = { type: 'button', 'data-action': 'cancel-archive' };
    if (state.saving) {
      cancelAttrs.disabled = 'disabled';
    }
    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ยกเลิก',
      attrs: cancelAttrs,
    });
    cancelBtn.addEventListener('click', () => {
      state.pendingArchive = null;
      renderCurrent();
    });

    actions.append(confirmBtn, cancelBtn);
    dialog.append(actions);
    return dialog;
  }

  function getRosterViewContext() {
    const classroomsById = new Map(state.classrooms.map((room) => [room.id, room]));
    const sortedAll = sortDisplayedStudents(state.students, classroomsById);
    const normalizedSearch = state.searchQuery.trim().toLowerCase();

    const sortedVisible = sortedAll.filter((student) => {
      if (!state.showInactiveStudents && !student.active) {
        return false;
      }
      if (state.classroomFilter !== 'all' && student.classroomId !== state.classroomFilter) {
        return false;
      }
      if (normalizedSearch !== '') {
        const idMatch = String(student.studentId || '').toLowerCase().includes(normalizedSearch);
        const nameMatch = String(student.fullName || '').toLowerCase().includes(normalizedSearch);
        if (!idMatch && !nameMatch) {
          return false;
        }
      }
      return true;
    });

    const summary = summarizeRosterSelection({
      students: sortedAll,
      visibleStudents: sortedVisible,
      selectedIds: state.selectedStudentIds,
      studentIdsWithScores: state.studentIdsWithScores,
    });

    return { classroomsById, sortedAll, sortedVisible, summary };
  }

  function formatRoomLabel(classroomsById, classroomId) {
    const room = classroomsById.get(classroomId);
    if (!room) {
      return classroomId;
    }
    return room.active ? room.name : `${room.name} (ปิดใช้งาน)`;
  }

  function openBulkConfirmDialog(action) {
    if (state.saving || state.selectedStudentIds.size === 0) {
      return;
    }
    state.banner = null;
    state.classroomForm = null;
    state.studentForm = null;
    state.importPanel = null;
    state.enrollPanel = null;
    state.pendingArchive = null;
    state.pendingBulkAction = action;
    renderCurrent({
      focusSelector: '[data-focus-target="bulk-confirm-heading"]',
      scrollIntoView: true,
    });
  }

  async function handleConfirmBulkAction(action, targetStudents, skippedCount = 0) {
    if (state.saving || !Array.isArray(targetStudents) || targetStudents.length === 0) {
      return;
    }
    const targetIds = targetStudents.map((student) => student.studentId);
    state.saving = true;
    state.banner = null;
    renderCurrent();

    try {
      const service = getService();
      let result;
      let title;
      let detail = null;
      if (action === ROSTER_BULK_ACTION.DEACTIVATE) {
        result = await service.deactivateStudents(targetIds);
        const affected = result?.affected ?? targetIds.length;
        title = `ปิดนักเรียนในรายวิชานี้เรียบร้อยแล้ว ${affected} คน`;
        detail =
          skippedCount > 0
            ? `ข้าม ${skippedCount} คนที่ปิดใช้งานอยู่แล้วหรือออกจากโรงเรียน คะแนนเดิมยังเก็บไว้ครบถ้วนและไม่กระทบรายวิชาอื่น`
            : 'คะแนนเดิมยังคงเก็บไว้ในระบบและไม่ถูกลบ ไม่กระทบรายวิชาอื่น';
      } else if (action === ROSTER_BULK_ACTION.WITHDRAW) {
        result = await service.withdrawStudents(targetIds);
        const affected = result?.affected ?? targetIds.length;
        title = `ถอนนักเรียนออกจากรายวิชานี้เรียบร้อยแล้ว ${affected} คน`;
        detail =
          skippedCount > 0
            ? `คงการเลือกนักเรียน ${skippedCount} คนที่มีคะแนนหรือหมายเหตุในรายวิชานี้ไว้ เพื่อให้กด "ปิดในรายวิชา" ต่อได้ทันที`
            : 'ข้อมูลนักเรียนยังอยู่ในระบบสำหรับรายวิชาอื่น';
      } else {
        result = await service.reactivateStudents(targetIds);
        const affected = result?.affected ?? targetIds.length;
        title = `เปิดใช้งานนักเรียนในรายวิชานี้อีกครั้งแล้ว ${affected} คน`;
        detail =
          skippedCount > 0
            ? `ข้าม ${skippedCount} คนที่เปิดใช้งานอยู่แล้วหรือออกจากโรงเรียนแล้ว`
            : null;
      }

      state.pendingBulkAction = null;
      if (action === ROSTER_BULK_ACTION.WITHDRAW && skippedCount > 0) {
        const removedSet = new Set(targetIds);
        state.selectedStudentIds = new Set(
          [...state.selectedStudentIds].filter((id) => !removedSet.has(id))
        );
      } else {
        state.selectedStudentIds = new Set();
      }
      await loadData({ force: true });
      state.saving = false;
      state.banner = { tone: 'success', title, detail };
      renderCurrent();
    } catch (error) {
      const mapped = mapStudentServiceError(error);
      state.saving = false;
      state.pendingBulkAction = null;
      state.banner = { tone: 'error', title: mapped.message, detail: null };
      renderCurrent();
    }
  }

  function buildStudentPreviewList(students, classroomsById, { role = null } = {}) {
    const list = createEl('ul', {
      className: 'roster-bulk-preview-list',
      attrs: role ? { 'data-role': role } : null,
    });
    for (const student of students) {
      const li = createEl('li', {
        className: 'roster-bulk-preview-item',
        attrs: { 'data-preview-student-id': student.studentId },
      });
      const roomName = formatRoomLabel(classroomsById, student.classroomId);
      const status = describeStudentStatus(student);
      li.append(
        createEl('span', {
          className: 'app-num fw-semibold',
          text: student.studentId,
        }),
        createEl('span', {
          className: 'roster-bulk-preview-name',
          text: student.fullName,
        }),
        createEl('span', {
          className: 'app-muted small app-num',
          text: `${roomName} · เลขที่ ${student.number ?? '—'} · ${status.text}`,
        })
      );
      list.append(li);
    }
    return list;
  }

  function buildBulkConfirmDialog() {
    const action = state.pendingBulkAction;
    if (!action) {
      return null;
    }
    const { classroomsById, summary } = getRosterViewContext();
    if (summary.selectedTotal === 0) {
      return null;
    }

    let headingText = '';
    let bodyText = '';
    let targetStudents = [];
    let skippedCount = 0;
    let skipNote = null;
    let confirmLabel = '';
    let confirmBtnClass = 'app-btn app-btn--danger';
    let blockedStudents = [];

    if (action === ROSTER_BULK_ACTION.DEACTIVATE) {
      targetStudents = summary.deactivateEligible;
      skippedCount = summary.deactivateSkipped.length;
      headingText =
        targetStudents.length > 0
          ? `ยืนยันการปิดนักเรียน ${targetStudents.length} คน ในรายวิชานี้`
          : 'ไม่มีนักเรียนที่เปิดใช้งานอยู่ในรายการที่เลือก';
      bodyText =
        'นักเรียนที่เลือกจะไม่แสดงในหน้ากรอกคะแนนและหน้าตรวจคะแนนของรายวิชานี้ คะแนนเดิมยังเก็บไว้ครบถ้วนและกลับมาเมื่อเปิดใช้งานอีกครั้ง ไม่กระทบรายวิชาอื่น';
      if (skippedCount > 0) {
        skipNote = `จะข้าม ${skippedCount} คน ที่ปิดใช้งานอยู่แล้วหรือออกจากโรงเรียน`;
      }
      confirmLabel = `ยืนยันปิดในรายวิชา (${targetStudents.length} คน)`;
    } else if (action === ROSTER_BULK_ACTION.WITHDRAW) {
      targetStudents = summary.withdrawEligible;
      blockedStudents = summary.withdrawBlocked;
      skippedCount = blockedStudents.length;
      if (targetStudents.length > 0 && blockedStudents.length === 0) {
        headingText = `ยืนยันการถอนนักเรียน ${targetStudents.length} คน ออกจากรายวิชานี้`;
      } else if (targetStudents.length > 0 && blockedStudents.length > 0) {
        headingText = `พบนักเรียนที่มีคะแนนแล้ว ${blockedStudents.length} คน (พร้อมถอนออก ${targetStudents.length} คน)`;
      } else {
        headingText = `ไม่สามารถถอนนักเรียนที่เลือกทั้ง ${blockedStudents.length} คน ออกจากรายวิชานี้ได้`;
      }
      bodyText =
        'ใช้เมื่อเพิ่มนักเรียนผิดรายวิชา ระบบจะลบการลงทะเบียนออกจากรายวิชานี้เท่านั้น (ไม่กระทบรายวิชาอื่น) ทำได้เฉพาะนักเรียนที่ยังไม่มีคะแนนหรือหมายเหตุในรายวิชานี้';
      confirmLabel =
        blockedStudents.length > 0
          ? `ยืนยันถอนออกเฉพาะ ${targetStudents.length} คนที่ยังไม่มีคะแนน`
          : `ยืนยันถอนออก (${targetStudents.length} คน)`;
    } else {
      targetStudents = summary.reactivateEligible;
      skippedCount = summary.reactivateSkipped.length;
      headingText =
        targetStudents.length > 0
          ? `ยืนยันการเปิดใช้งานนักเรียน ${targetStudents.length} คน ในรายวิชานี้อีกครั้ง`
          : 'ไม่มีนักเรียนที่พร้อมเปิดใช้งานในรายการที่เลือก';
      bodyText =
        'นักเรียนที่เลือกจะกลับมาใช้งานในรายวิชานี้ หากระบบตรวจคะแนนนักเรียน (Student Portal) เปิดอยู่ กรุณาปิดระบบตรวจคะแนนก่อนเปิดใช้งานอีกครั้ง';
      if (skippedCount > 0) {
        skipNote = `จะข้าม ${skippedCount} คน ที่เปิดใช้งานอยู่แล้วหรือออกจากโรงเรียนแล้ว`;
      }
      confirmLabel = `ยืนยันเปิดใช้งาน (${targetStudents.length} คน)`;
      confirmBtnClass = 'app-btn app-btn--primary';
    }

    const exceedsLimit = targetStudents.length > MAX_ENROLLMENT_BATCH;
    const dialog = createEl('div', {
      className: 'app-alert app-alert--warning roster-bulk-dialog',
      attrs: {
        role: 'alertdialog',
        'aria-labelledby': 'bulk-confirm-heading',
        'data-role': 'bulk-confirm-dialog',
        'data-bulk-action': action,
      },
    });

    dialog.append(
      createEl('p', {
        className: 'app-alert-title mb-1',
        text: headingText,
        attrs: {
          id: 'bulk-confirm-heading',
          tabindex: '-1',
          'data-focus-target': 'bulk-confirm-heading',
        },
      }),
      createEl('p', {
        className: 'mb-2',
        text: bodyText,
      })
    );

    if (summary.selectedHiddenCount > 0) {
      dialog.append(
        createEl('p', {
          className: 'small fw-semibold mb-2',
          text: `หมายเหตุ: ในรายการที่เลือกทั้งหมด ${summary.selectedTotal} คน มี ${summary.selectedHiddenCount} คนที่อยู่นอกตัวกรองการแสดงผลปัจจุบัน กรุณาตรวจสอบรายชื่อด้านล่างก่อนยืนยัน`,
        })
      );
    }

    if (skipNote) {
      dialog.append(
        createEl('p', {
          className: 'small mb-2',
          text: skipNote,
        })
      );
    }

    if (exceedsLimit) {
      dialog.append(
        createEl('p', {
          className: 'app-field-error mb-2',
          text: `เลือกรายการเกินขีดจำกัดสูงสุด ${MAX_ENROLLMENT_BATCH} คนต่อครั้ง กรุณาลดจำนวนที่เลือกก่อนดำเนินการ`,
        })
      );
    }

    if (blockedStudents.length > 0) {
      const blockedBox = createEl('div', {
        className: 'roster-bulk-blocked mt-2',
        attrs: { 'data-role': 'bulk-withdraw-blocked' },
      });
      blockedBox.append(
        createEl('p', {
          className: 'small fw-semibold mb-1',
          text: `นักเรียนที่มีคะแนนหรือหมายเหตุในรายวิชานี้แล้ว (${blockedStudents.length} คน — ถอนออกไม่ได้ ให้ใช้ "ปิดในรายวิชา" แทน):`,
        }),
        buildStudentPreviewList(blockedStudents, classroomsById, { role: 'bulk-blocked-list' })
      );
      dialog.append(blockedBox);
    }

    if (targetStudents.length > 0) {
      const listSection = createEl('div', { className: 'mt-2' });
      listSection.append(
        createEl('p', {
          className: 'small fw-semibold mb-1',
          text: `รายชื่อนักเรียนที่จะดำเนินการ (${targetStudents.length} คน):`,
        }),
        buildStudentPreviewList(targetStudents, classroomsById, { role: 'bulk-confirm-list' })
      );
      dialog.append(listSection);
    }

    const actions = createEl('div', { className: 'app-actions mt-3' });

    if (targetStudents.length > 0) {
      const confirmAttrs = {
        type: 'button',
        'data-action': 'confirm-bulk-action',
      };
      if (state.saving || exceedsLimit) {
        confirmAttrs.disabled = 'disabled';
        confirmAttrs['aria-disabled'] = 'true';
      }
      const confirmBtn = createEl('button', {
        className: confirmBtnClass,
        text: state.saving ? 'กำลังดำเนินการ...' : confirmLabel,
        attrs: confirmAttrs,
      });
      confirmBtn.addEventListener('click', () => {
        handleConfirmBulkAction(action, targetStudents, skippedCount);
      });
      actions.append(confirmBtn);
    }

    if (
      action === ROSTER_BULK_ACTION.WITHDRAW &&
      blockedStudents.length > 0 &&
      summary.deactivateEligible.length > 0
    ) {
      const switchAttrs = {
        type: 'button',
        'data-action': 'switch-bulk-to-deactivate',
      };
      if (state.saving) {
        switchAttrs.disabled = 'disabled';
        switchAttrs['aria-disabled'] = 'true';
      }
      const switchBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: `เปลี่ยนไปปิดในรายวิชาแทน (${summary.deactivateEligible.length} คน)`,
        attrs: switchAttrs,
      });
      switchBtn.addEventListener('click', () => {
        state.pendingBulkAction = ROSTER_BULK_ACTION.DEACTIVATE;
        syncBulkConfirmDialog({ focusHeading: true });
      });
      actions.append(switchBtn);
    }

    const cancelAttrs = { type: 'button', 'data-action': 'cancel-bulk-action' };
    if (state.saving) {
      cancelAttrs.disabled = 'disabled';
    }
    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ยกเลิก',
      attrs: cancelAttrs,
    });
    cancelBtn.addEventListener('click', () => {
      state.pendingBulkAction = null;
      syncBulkConfirmDialog();
    });
    actions.append(cancelBtn);

    dialog.append(actions);
    return dialog;
  }

  function syncBulkConfirmDialog({ focusHeading = false } = {}) {
    if (!bulkConfirmHostEl) {
      return;
    }
    const dialog = buildBulkConfirmDialog();
    if (dialog) {
      bulkConfirmHostEl.replaceChildren(dialog);
      bulkConfirmHostEl.hidden = false;
      if (focusHeading) {
        const heading = bulkConfirmHostEl.querySelector('[data-focus-target="bulk-confirm-heading"]');
        heading?.focus?.();
        heading?.scrollIntoView?.({ block: 'nearest' });
      }
    } else {
      bulkConfirmHostEl.replaceChildren();
      bulkConfirmHostEl.hidden = true;
    }
  }

  function buildClassroomFormPanel() {
    if (!state.classroomForm) {
      return null;
    }
    const formState = state.classroomForm;
    const isCreate = formState.mode === 'create';

    const form = createEl('form', {
      className: 'app-form-panel',
      attrs: { novalidate: 'novalidate', 'data-form': 'classroom' },
    });
    form.addEventListener('submit', handleSaveClassroom);

    form.append(
      createEl('h3', {
        className: 'app-subsection-title',
        text: isCreate ? 'เพิ่มห้องเรียนใหม่' : 'แก้ไขข้อมูลห้องเรียน',
      })
    );

    if (formState.formError) {
      const errBox = createEl('div', {
        className: 'app-alert app-alert--error mt-0 mb-3',
        attrs: { role: 'alert' },
      });
      errBox.append(createEl('p', { className: 'mb-0', text: formState.formError }));
      form.append(errBox);
    }

    const grid = createEl('div', { className: 'app-form-grid' });

    // Name field
    const nameGroup = createEl('div', { className: 'app-field' });
    nameGroup.append(
      createEl('label', {
        className: 'app-label',
        text: 'ชื่อห้องเรียน',
        attrs: { for: 'classroom-name-input' },
      })
    );
    const nameInput = createEl('input', {
      className: `form-control app-input${formState.errors.name ? ' is-invalid' : ''}`,
      attrs: {
        id: 'classroom-name-input',
        name: 'name',
        type: 'text',
        maxlength: '60',
        placeholder: 'เช่น ม.6/1',
        required: 'required',
        'data-focus-target': 'classroom-name',
        'aria-invalid': formState.errors.name ? 'true' : 'false',
        'aria-describedby': formState.errors.name ? 'classroom-name-error' : null,
      },
    });
    nameInput.value = formState.name;
    nameInput.addEventListener('input', (e) => {
      formState.name = e.target.value;
    });
    nameGroup.append(nameInput);
    if (formState.errors.name) {
      nameGroup.append(
        createEl('p', {
          className: 'app-field-error',
          text: formState.errors.name,
          attrs: { id: 'classroom-name-error' },
        })
      );
    }

    // Rooms are listed in name order (ม.6/1, ม.6/2, ...); the order field of the original is not stored.
    grid.append(nameGroup);
    form.append(grid);

    const actions = createEl('div', { className: 'app-actions' });
    const submitAttrs = { type: 'submit', 'data-action': 'save-classroom' };
    if (state.saving) {
      submitAttrs.disabled = 'disabled';
      submitAttrs['aria-disabled'] = 'true';
    }
    const submitBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      text: state.saving
        ? 'กำลังบันทึก...'
        : isCreate
          ? 'บันทึกห้องเรียน'
          : 'บันทึกการแก้ไข',
      attrs: submitAttrs,
    });

    const cancelAttrs = { type: 'button', 'data-action': 'cancel-classroom' };
    if (state.saving) {
      cancelAttrs.disabled = 'disabled';
    }
    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ยกเลิก',
      attrs: cancelAttrs,
    });
    cancelBtn.addEventListener('click', () => {
      state.classroomForm = null;
      renderCurrent();
    });

    actions.append(submitBtn, cancelBtn);
    form.append(actions);
    return form;
  }

  function buildClassroomsSection() {
    const section = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'classrooms-heading' },
    });

    const header = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    titleWrap.append(
      createEl('h2', {
        className: 'app-section-title',
        text: 'ห้องเรียนในรายวิชา',
        attrs: { id: 'classrooms-heading' },
      }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: 'สร้างและจัดลำดับห้องเรียนจริงของภาคเรียนนี้ (ปิดใช้งานได้โดยไม่ลบประวัตินักเรียน)',
      })
    );

    const addRoomBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      text: 'เพิ่มห้องเรียน',
      attrs: {
        type: 'button',
        'data-action': 'open-add-classroom',
        disabled: state.saving ? 'disabled' : null,
      },
    });
    addRoomBtn.addEventListener('click', openCreateClassroomForm);

    header.append(titleWrap, addRoomBtn);
    section.append(header);

    const formEl = buildClassroomFormPanel();
    if (formEl) {
      section.append(formEl);
    }

    if (state.pendingArchive && state.pendingArchive.type === 'classroom') {
      section.append(buildArchiveConfirmDialog());
    }

    if (state.classrooms.length === 0) {
      const empty = createEl('div', { className: 'app-empty-state' });
      empty.append(
        createIcon('database', { className: 'teacher-empty-icon' }),
        createEl('p', {
          className: 'app-alert-title mb-1',
          text: 'ยังไม่มีห้องเรียนในระบบ',
        }),
        createEl('p', {
          className: 'app-muted mb-0',
          text: 'เริ่มต้นด้วยการกด "เพิ่มห้องเรียน" เพื่อกำหนดห้องเรียนจริงก่อนเพิ่มทะเบียนนักเรียน',
        })
      );
      section.append(empty);
      return section;
    }

    const activeCountByRoom = new Map();
    for (const student of state.students) {
      if (student.active) {
        activeCountByRoom.set(
          student.classroomId,
          (activeCountByRoom.get(student.classroomId) || 0) + 1
        );
      }
    }

    const tableWrap = createEl('div', { className: 'table-scroll-x mt-3' });
    const table = createEl('table', { className: 'app-table' });
    const thead = createEl('thead');
    const headRow = createEl('tr');
    for (const label of ['ลำดับ', 'ชื่อห้องเรียน', 'นักเรียนใช้งาน', 'สถานะ', 'การจัดการ']) {
      headRow.append(createEl('th', { text: label, attrs: { scope: 'col' } }));
    }
    thead.append(headRow);
    table.append(thead);

    const tbody = createEl('tbody');
    for (const room of state.classrooms) {
      const tr = createEl('tr', {
        className: room.active ? '' : 'app-row-inactive',
      });
      tr.append(
        createEl('td', {
          className: 'app-num',
          text: String((room.sortOrder ?? 0) + 1),
        }),
        createEl('td', {
          className: 'fw-semibold',
          text: room.name,
        }),
        createEl('td', {
          className: 'app-num',
          text: `${activeCountByRoom.get(room.id) || 0} คน`,
        })
      );

      const statusTd = createEl('td');
      statusTd.append(
        createEl('span', {
          className: `status-badge status-badge--${room.active ? 'success' : 'warning'}`,
          text: room.active ? 'ใช้งาน' : 'ปิดใช้งาน',
        })
      );
      tr.append(statusTd);

      const actionTd = createEl('td');
      const actionGroup = createEl('div', { className: 'app-table-actions' });

      const editBtn = createEl('button', {
        className: 'app-btn app-btn--secondary app-btn--sm',
        text: 'แก้ไข',
        attrs: {
          type: 'button',
          'data-action': 'edit-classroom',
          'data-classroom-id': room.id,
          disabled: state.saving ? 'disabled' : null,
        },
      });
      editBtn.addEventListener('click', () => openEditClassroomForm(room));
      actionGroup.append(editBtn);

      if (room.active) {
        const archiveBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'ปิดใช้งาน',
          attrs: {
            type: 'button',
            'data-action': 'archive-classroom',
            'data-classroom-id': room.id,
            disabled: state.saving ? 'disabled' : null,
          },
        });
        archiveBtn.addEventListener('click', () => {
          state.classroomForm = null;
          state.studentForm = null;
          state.importPanel = null;
          state.enrollPanel = null;
          state.pendingBulkAction = null;
          state.pendingArchive = {
            type: 'classroom',
            id: room.id,
            label: room.name,
          };
          renderCurrent({ focusSelector: '[data-focus-target="archive-confirm"]' });
        });
        actionGroup.append(archiveBtn);
      } else {
        const reactivateBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'เปิดใช้งาน',
          attrs: {
            type: 'button',
            'data-action': 'reactivate-classroom',
            'data-classroom-id': room.id,
            disabled: state.saving ? 'disabled' : null,
          },
        });
        reactivateBtn.addEventListener('click', () => {
          handleToggleActive('classroom', room.id, true, room.name);
        });
        actionGroup.append(reactivateBtn);
      }

      actionTd.append(actionGroup);
      tr.append(actionTd);
      tbody.append(tr);
    }

    table.append(tbody);
    tableWrap.append(table);
    section.append(tableWrap);
    return section;
  }

  function buildStudentFormPanel() {
    if (!state.studentForm) {
      return null;
    }
    const formState = state.studentForm;
    const isCreate = formState.mode === 'create';

    const form = createEl('form', {
      className: 'app-form-panel',
      attrs: { novalidate: 'novalidate', 'data-form': 'student' },
    });
    form.addEventListener('submit', handleSaveStudent);

    form.append(
      createEl('h3', {
        className: 'app-subsection-title',
        text: isCreate
          ? 'เพิ่มนักเรียนเข้าทะเบียน'
          : `แก้ไขข้อมูลนักเรียนรหัส ${formState.studentId}`,
      })
    );

    if (formState.formError) {
      const errBox = createEl('div', {
        className: 'app-alert app-alert--error mt-0 mb-3',
        attrs: { role: 'alert' },
      });
      errBox.append(createEl('p', { className: 'mb-0', text: formState.formError }));
      form.append(errBox);
    }

    const grid = createEl('div', { className: 'app-form-grid' });

    // Student ID field
    const idGroup = createEl('div', { className: 'app-field' });
    idGroup.append(
      createEl('label', {
        className: 'app-label',
        text: 'รหัสนักเรียน',
        attrs: { for: 'student-id-input' },
      })
    );
    const idInput = createEl('input', {
      className: `form-control app-input app-num${formState.errors.studentId ? ' is-invalid' : ''}`,
      attrs: {
        id: 'student-id-input',
        name: 'studentId',
        type: 'text',
        inputmode: 'text',
        autocomplete: 'off',
        maxlength: '40',
        placeholder: 'เช่น 00123',
        required: 'required',
        disabled: isCreate ? null : 'disabled',
        'data-focus-target': isCreate ? 'student-id' : null,
        'aria-invalid': formState.errors.studentId ? 'true' : 'false',
        'aria-describedby': formState.errors.studentId ? 'student-id-error' : 'student-id-help',
      },
    });
    idInput.value = formState.studentId;
    if (isCreate) {
      idInput.addEventListener('input', (e) => {
        formState.studentId = e.target.value;
      });
    }
    idGroup.append(idInput);
    if (formState.errors.studentId) {
      idGroup.append(
        createEl('p', {
          className: 'app-field-error',
          text: formState.errors.studentId,
          attrs: { id: 'student-id-error' },
        })
      );
    } else {
      idGroup.append(
        createEl('p', {
          className: 'app-field-help',
          text: isCreate
            ? 'เก็บเป็นข้อความเพื่อคงเลข 0 นำหน้า เช่น 00123'
            : 'รหัสนักเรียนเป็นรหัสอ้างอิงหลัก ไม่สามารถแก้ไขได้',
          attrs: { id: 'student-id-help' },
        })
      );
    }

    // Full name field
    const nameGroup = createEl('div', { className: 'app-field' });
    nameGroup.append(
      createEl('label', {
        className: 'app-label',
        text: 'ชื่อ-นามสกุล',
        attrs: { for: 'student-fullname-input' },
      })
    );
    const nameInput = createEl('input', {
      className: `form-control app-input${formState.errors.fullName ? ' is-invalid' : ''}`,
      attrs: {
        id: 'student-fullname-input',
        name: 'fullName',
        type: 'text',
        maxlength: '120',
        placeholder: 'เช่น นายสมมติ ตัวอย่าง',
        required: 'required',
        'data-focus-target': isCreate ? null : 'student-fullname',
        'aria-invalid': formState.errors.fullName ? 'true' : 'false',
        'aria-describedby': formState.errors.fullName ? 'student-fullname-error' : null,
      },
    });
    nameInput.value = formState.fullName;
    nameInput.addEventListener('input', (e) => {
      formState.fullName = e.target.value;
    });
    nameGroup.append(nameInput);
    if (formState.errors.fullName) {
      nameGroup.append(
        createEl('p', {
          className: 'app-field-error',
          text: formState.errors.fullName,
          attrs: { id: 'student-fullname-error' },
        })
      );
    }

    // Classroom select
    const roomGroup = createEl('div', { className: 'app-field' });
    roomGroup.append(
      createEl('label', {
        className: 'app-label',
        text: 'ห้องเรียน',
        attrs: { for: 'student-classroom-select' },
      })
    );
    const roomSelect = createEl('select', {
      className: `form-select app-input${formState.errors.classroomId ? ' is-invalid' : ''}`,
      attrs: {
        id: 'student-classroom-select',
        name: 'classroomId',
        required: 'required',
        'aria-invalid': formState.errors.classroomId ? 'true' : 'false',
        'aria-describedby': formState.errors.classroomId ? 'student-classroom-error' : null,
      },
    });

    const selectableRooms = state.classrooms.filter(
      (room) => room.active || (!isCreate && room.id === formState.originalClassroomId)
    );
    for (const room of selectableRooms) {
      const opt = createEl('option', {
        text: room.active ? room.name : `${room.name} (ปิดใช้งาน)`,
        attrs: { value: room.id },
      });
      if (room.id === formState.classroomId) {
        opt.selected = true;
      }
      roomSelect.append(opt);
    }
    roomSelect.addEventListener('change', (e) => {
      formState.classroomId = e.target.value;
      if (isCreate && formState.number.trim() === '') {
        formState.number = String(nextStudentNumberForClassroom(formState.classroomId));
      }
      renderCurrent();
    });
    roomGroup.append(roomSelect);
    if (formState.errors.classroomId) {
      roomGroup.append(
        createEl('p', {
          className: 'app-field-error',
          text: formState.errors.classroomId,
          attrs: { id: 'student-classroom-error' },
        })
      );
    }

    // Student number field
    const numGroup = createEl('div', { className: 'app-field' });
    numGroup.append(
      createEl('label', {
        className: 'app-label',
        text: 'เลขที่',
        attrs: { for: 'student-number-input' },
      })
    );
    const numInput = createEl('input', {
      className: `form-control app-input app-num${formState.errors.number ? ' is-invalid' : ''}`,
      attrs: {
        id: 'student-number-input',
        name: 'number',
        type: 'number',
        min: '1',
        max: '9999',
        step: '1',
        required: 'required',
        'aria-invalid': formState.errors.number ? 'true' : 'false',
        'aria-describedby': formState.errors.number ? 'student-number-error' : null,
      },
    });
    numInput.value = formState.number;
    numInput.addEventListener('input', (e) => {
      formState.number = e.target.value;
    });
    numGroup.append(numInput);
    if (formState.errors.number) {
      numGroup.append(
        createEl('p', {
          className: 'app-field-error',
          text: formState.errors.number,
          attrs: { id: 'student-number-error' },
        })
      );
    }

    grid.append(idGroup, nameGroup, roomGroup, numGroup);
    form.append(grid);

    const actions = createEl('div', { className: 'app-actions' });
    const submitAttrs = { type: 'submit', 'data-action': 'save-student' };
    if (state.saving) {
      submitAttrs.disabled = 'disabled';
      submitAttrs['aria-disabled'] = 'true';
    }
    const submitBtn = createEl('button', {
      className: 'app-btn app-btn--luxury',
      attrs: submitAttrs,
    });
    submitBtn.append(
      createIcon('floppy-disk'),
      createEl('span', {
        text: state.saving
          ? 'กำลังบันทึก...'
          : isCreate
            ? 'เพิ่มนักเรียน'
            : 'บันทึกการแก้ไข',
      })
    );

    const cancelAttrs = { type: 'button', 'data-action': 'cancel-student' };
    if (state.saving) {
      cancelAttrs.disabled = 'disabled';
    }
    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ยกเลิก',
      attrs: cancelAttrs,
    });
    cancelBtn.addEventListener('click', () => {
      state.studentForm = null;
      renderCurrent();
    });

    actions.append(submitBtn, cancelBtn);
    form.append(actions);
    return form;
  }

  function buildImportStatusBadge(status) {
    if (status === IMPORT_ROW_STATUS.VALID) {
      return createEl('span', {
        className: 'status-badge status-badge--success',
        text: 'พร้อมนำเข้า',
      });
    }
    if (status === IMPORT_ROW_STATUS.CONFLICT) {
      return createEl('span', {
        className: 'status-badge status-badge--warning',
        text: 'ชนทะเบียนเดิม',
      });
    }
    if (status === IMPORT_ROW_STATUS.DUPLICATE_IN_FILE) {
      return createEl('span', {
        className: 'status-badge status-badge--warning',
        text: 'ซ้ำในไฟล์',
      });
    }
    return createEl('span', {
      className: 'status-badge status-badge--error',
      text: 'ข้อมูลผิดพลาด',
    });
  }

  function buildImportPanel() {
    const panel = state.importPanel;
    if (!panel) {
      return null;
    }

    const wrap = createEl('section', {
      className: 'app-form-panel',
      attrs: { 'aria-labelledby': 'import-roster-heading', 'data-panel': 'roster-import' },
    });

    const topRow = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    titleWrap.append(
      createEl('h3', {
        className: 'app-subsection-title mb-1',
        text: 'นำเข้าทะเบียนนักเรียนจากไฟล์ CSV หรือ Excel (.xlsx)',
        attrs: { id: 'import-roster-heading' },
      }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: 'ตรวจสอบตัวอย่างข้อมูลและรายงานแถวผิดก่อนยืนยัน ระบบจะคงเลข 0 นำหน้ารหัสนักเรียนและไม่เขียนทับรายชื่อที่มีอยู่แล้ว',
      })
    );
    const closeBtn = createEl('button', {
      className: 'app-btn app-btn--secondary app-btn--sm',
      text: 'ปิดหน้าต่างนำเข้า',
      attrs: {
        type: 'button',
        'data-action': 'close-import-roster',
        disabled: state.saving || panel.parsing ? 'disabled' : null,
      },
    });
    closeBtn.addEventListener('click', () => {
      state.importPanel = null;
      renderCurrent();
    });
    topRow.append(titleWrap, closeBtn);
    wrap.append(topRow);

    // File input
    const fileField = createEl('div', { className: 'app-field mt-3' });
    fileField.append(
      createEl('label', {
        className: 'app-label',
        text: 'เลือกไฟล์รายชื่อ (.csv, .xlsx, .xls ขนาดไม่เกิน 5 MB)',
        attrs: { for: 'roster-import-file' },
      })
    );
    const fileInput = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id: 'roster-import-file',
        type: 'file',
        accept: '.csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'data-focus-target': 'import-file',
        disabled: state.saving || panel.parsing ? 'disabled' : null,
      },
    });
    fileInput.addEventListener('change', (e) => {
      const selected = e.target.files?.[0];
      if (selected) {
        handleImportFileSelected(selected);
      }
    });
    fileField.append(
      fileInput,
      createEl('p', {
        className: 'app-field-help',
        text: panel.fileName
          ? `ไฟล์ที่เลือก: ${panel.fileName}`
          : 'แนะนำให้บันทึกไฟล์ CSV เป็น UTF-8 หรือตั้งรูปแบบคอลัมน์รหัสนักเรียนใน Excel เป็น Text เพื่อคงเลข 0 นำหน้า',
      })
    );
    wrap.append(fileField);

    if (panel.parsing) {
      const loadingBox = createEl('div', {
        className: 'app-alert app-alert--info mt-3',
        attrs: { role: 'status', 'aria-live': 'polite' },
      });
      loadingBox.append(
        createEl('p', {
          className: 'mb-0',
          text:
            panel.fileType === 'xlsx'
              ? 'กำลังโหลดตัวอ่านไฟล์ Excel และตรวจสอบข้อมูล...'
              : 'กำลังอ่านและตรวจสอบข้อมูลจากไฟล์ CSV...',
        })
      );
      wrap.append(loadingBox);
      return wrap;
    }

    if (panel.parseError) {
      const errBox = createEl('div', {
        className: 'app-alert app-alert--error mt-3',
        attrs: { role: 'alert' },
      });
      errBox.append(createEl('p', { className: 'mb-0', text: panel.parseError }));
      wrap.append(errBox);
      return wrap;
    }

    if (panel.headers.length === 0) {
      return wrap;
    }

    // Sheet picker for multi-sheet Excel workbooks
    if (panel.sheetNames.length > 1) {
      const sheetGroup = createEl('div', { className: 'app-field mt-3' });
      sheetGroup.append(
        createEl('label', {
          className: 'app-label',
          text: 'เลือกแผ่นงาน (Sheet)',
          attrs: { for: 'import-sheet-select' },
        })
      );
      const sheetSelect = createEl('select', {
        className: 'form-select app-input',
        attrs: {
          id: 'import-sheet-select',
          disabled: state.saving ? 'disabled' : null,
        },
      });
      for (const name of panel.sheetNames) {
        const opt = createEl('option', { text: name, attrs: { value: name } });
        if (name === panel.selectedSheet) {
          opt.selected = true;
        }
        sheetSelect.append(opt);
      }
      sheetSelect.addEventListener('change', (e) => {
        handleImportSheetChange(e.target.value);
      });
      sheetGroup.append(sheetSelect);
      wrap.append(sheetGroup);
    }

    // Column mapping grid
    const mappingTitle = createEl('h4', {
      className: 'app-label mt-4 mb-2',
      text: 'จับคู่คอลัมน์จากไฟล์ให้ตรงกับข้อมูลระบบ',
    });
    wrap.append(mappingTitle);

    const mapGrid = createEl('div', { className: 'app-form-grid' });
    const mappingFields = [
      { key: 'studentId', label: 'คอลัมน์รหัสนักเรียน', id: 'map-student-id' },
      { key: 'fullName', label: 'คอลัมน์ชื่อ-นามสกุล', id: 'map-full-name' },
      { key: 'classroom', label: 'คอลัมน์ห้องเรียน', id: 'map-classroom' },
      { key: 'number', label: 'คอลัมน์เลขที่', id: 'map-number' },
    ];

    for (const field of mappingFields) {
      const group = createEl('div', { className: 'app-field' });
      group.append(
        createEl('label', {
          className: 'app-label',
          text: field.label,
          attrs: { for: field.id },
        })
      );
      const select = createEl('select', {
        className: 'form-select app-input',
        attrs: {
          id: field.id,
          disabled:
            state.saving || (field.key === 'classroom' && panel.defaultClassroomId !== '')
              ? 'disabled'
              : null,
        },
      });
      const noneOpt = createEl('option', { text: '-- ไม่เลือก --', attrs: { value: '' } });
      if (panel.mapping[field.key] === null) {
        noneOpt.selected = true;
      }
      select.append(noneOpt);

      panel.headers.forEach((hdr, idx) => {
        const label = hdr ? `คอลัมน์ ${idx + 1}: ${hdr}` : `คอลัมน์ ${idx + 1}`;
        const opt = createEl('option', { text: label, attrs: { value: String(idx) } });
        if (panel.mapping[field.key] === idx) {
          opt.selected = true;
        }
        select.append(opt);
      });

      select.addEventListener('change', (e) => {
        panel.mapping = {
          ...panel.mapping,
          [field.key]: e.target.value === '' ? null : Number.parseInt(e.target.value, 10),
        };
        panel.submitError = null;
        renderCurrent();
      });
      group.append(select);
      mapGrid.append(group);
    }
    wrap.append(mapGrid);

    // Optional single-classroom override for room-specific files
    const defaultRoomField = createEl('div', { className: 'app-field mt-3' });
    defaultRoomField.append(
      createEl('label', {
        className: 'app-label',
        text: 'ห้องเรียนเป้าหมาย (ตัวเลือกกรณีไฟล์ไม่มีคอลัมน์ห้องเรียน)',
        attrs: { for: 'import-default-classroom' },
      })
    );
    const defaultRoomSelect = createEl('select', {
      className: 'form-select app-input',
      attrs: {
        id: 'import-default-classroom',
        disabled: state.saving ? 'disabled' : null,
      },
    });
    const byColumnOpt = createEl('option', {
      text: 'ใช้ชื่อห้องเรียนจากคอลัมน์ในไฟล์',
      attrs: { value: '' },
    });
    if (panel.defaultClassroomId === '') {
      byColumnOpt.selected = true;
    }
    defaultRoomSelect.append(byColumnOpt);

    for (const room of state.classrooms.filter((r) => r.active)) {
      const opt = createEl('option', {
        text: `กำหนดทุกแถวเป็นห้อง ${room.name}`,
        attrs: { value: room.id },
      });
      if (room.id === panel.defaultClassroomId) {
        opt.selected = true;
      }
      defaultRoomSelect.append(opt);
    }
    defaultRoomSelect.addEventListener('change', (e) => {
      panel.defaultClassroomId = e.target.value;
      panel.submitError = null;
      renderCurrent();
    });
    defaultRoomField.append(defaultRoomSelect);
    wrap.append(defaultRoomField);

    // Build live preview
    const preview = buildRosterImportPreview({
      headers: panel.headers,
      rows: panel.rows,
      mapping: panel.mapping,
      existingStudents: state.students,
      classrooms: state.classrooms,
      defaultClassroomId: panel.defaultClassroomId,
    });

    if (preview.exceededRowLimit) {
      const limitBox = createEl('div', {
        className: 'app-alert app-alert--error mt-3',
        attrs: { role: 'alert' },
      });
      limitBox.append(
        createEl('p', {
          className: 'mb-0',
          text: `ไฟล์มีจำนวน ${preview.summary.totalRows} แถว เกินขีดจำกัด ${preview.maxRows} แถวต่อครั้ง กรุณาแบ่งไฟล์ก่อนนำเข้า`,
        })
      );
      wrap.append(limitBox);
      return wrap;
    }

    // Summary strip
    const summaryStrip = createEl('div', {
      className: 'app-import-summary mt-4',
      attrs: { 'data-summary': 'import-preview' },
    });
    summaryStrip.append(
      createEl('span', {
        className: 'status-badge status-badge--info',
        text: `ทั้งหมด ${preview.summary.totalRows} แถว`,
      }),
      createEl('span', {
        className: 'status-badge status-badge--success',
        text: `พร้อมนำเข้า ${preview.summary.validCount} แถว`,
      }),
      createEl('span', {
        className: 'status-badge status-badge--warning',
        text: `ชนทะเบียนเดิม ${preview.summary.conflictCount} แถว`,
      }),
      createEl('span', {
        className: 'status-badge status-badge--warning',
        text: `ซ้ำในไฟล์ ${preview.summary.duplicateInFileCount} แถว`,
      }),
      createEl('span', {
        className: 'status-badge status-badge--error',
        text: `ข้อมูลผิดพลาด ${preview.summary.errorCount} แถว`,
      })
    );
    wrap.append(summaryStrip);

    // Preview filter
    const filterRow = createEl('div', { className: 'app-field mt-3' });
    filterRow.append(
      createEl('label', {
        className: 'app-label',
        text: 'กรองแถวในตัวอย่าง (Preview)',
        attrs: { for: 'import-preview-filter' },
      })
    );
    const filterSelect = createEl('select', {
      className: 'form-select app-input',
      attrs: { id: 'import-preview-filter' },
    });
    const filterOptions = [
      ['all', `แสดงทุกแถว (${preview.summary.totalRows})`],
      [
        'issues',
        `เฉพาะแถวที่ซ้ำหรือผิดพลาด (${preview.summary.conflictCount + preview.summary.duplicateInFileCount + preview.summary.errorCount})`,
      ],
      ['valid', `เฉพาะแถวที่พร้อมนำเข้า (${preview.summary.validCount})`],
    ];
    for (const [val, label] of filterOptions) {
      const opt = createEl('option', { text: label, attrs: { value: val } });
      if (panel.filterStatus === val) {
        opt.selected = true;
      }
      filterSelect.append(opt);
    }
    filterSelect.addEventListener('change', (e) => {
      panel.filterStatus = e.target.value;
      renderCurrent();
    });
    filterRow.append(filterSelect);
    wrap.append(filterRow);

    const visiblePreviewRows = preview.previewRows.filter((row) => {
      if (panel.filterStatus === 'valid') {
        return row.status === IMPORT_ROW_STATUS.VALID;
      }
      if (panel.filterStatus === 'issues') {
        return row.status !== IMPORT_ROW_STATUS.VALID;
      }
      return true;
    });

    const displayedRows = visiblePreviewRows.slice(0, 200);
    const tableWrap = createEl('div', { className: 'table-scroll-x mt-3' });
    const table = createEl('table', {
      className: 'app-table',
      attrs: { 'data-table': 'import-preview' },
    });
    const thead = createEl('thead');
    const headRow = createEl('tr');
    for (const col of [
      'แถว',
      'สถานะ',
      'รหัสนักเรียน',
      'ชื่อ-นามสกุล',
      'ห้องเรียน',
      'เลขที่',
      'รายละเอียด',
    ]) {
      headRow.append(createEl('th', { text: col, attrs: { scope: 'col' } }));
    }
    thead.append(headRow);
    table.append(thead);

    const tbody = createEl('tbody');
    if (displayedRows.length === 0) {
      const emptyTr = createEl('tr');
      const emptyTd = createEl('td', {
        className: 'app-muted',
        text: 'ไม่มีแถวที่ตรงกับตัวกรองที่เลือก',
        attrs: { colspan: '7' },
      });
      emptyTr.append(emptyTd);
      tbody.append(emptyTr);
    } else {
      for (const row of displayedRows) {
        const tr = createEl('tr', {
          className: row.status === IMPORT_ROW_STATUS.VALID ? '' : 'app-row-inactive',
          attrs: { 'data-import-status': row.status },
        });
        tr.append(
          createEl('td', { className: 'app-num', text: String(row.rowNumber) })
        );
        const statusTd = createEl('td');
        statusTd.append(buildImportStatusBadge(row.status));
        tr.append(statusTd);
        tr.append(
          createEl('td', { className: 'app-num fw-semibold', text: row.raw.studentId || '—' }),
          createEl('td', { className: 'app-cell-name', text: row.raw.fullName || '—' }),
          createEl('td', { text: row.classroomName || '—' }),
          createEl('td', { className: 'app-num', text: row.raw.number || '—' }),
          createEl('td', {
            text:
              row.messages.length > 0
                ? row.messages.join(' · ')
                : 'ข้อมูลครบถ้วน พร้อมนำเข้า',
          })
        );
        tbody.append(tr);
      }
    }
    table.append(tbody);
    tableWrap.append(table);
    wrap.append(tableWrap);

    if (visiblePreviewRows.length > 200) {
      wrap.append(
        createEl('p', {
          className: 'app-field-help mt-2',
          text: `แสดงตัวอย่าง 200 แถวแรกจาก ${visiblePreviewRows.length} แถว (ตัวเลขสรุปด้านบนคำนวณครบทุกแถวในไฟล์แล้ว)`,
        })
      );
    }

    if (panel.submitError) {
      const submitErr = createEl('div', {
        className: 'app-alert app-alert--error mt-3',
        attrs: { role: 'alert' },
      });
      submitErr.append(createEl('p', { className: 'mb-0', text: panel.submitError }));
      if (panel.submitOutcome) {
        submitErr.append(
          createEl('p', { className: 'small mb-0 mt-1', text: panel.submitOutcome, attrs: { 'data-role': 'progress-outcome' } })
        );
      }
      wrap.append(submitErr);
    }

    const skippedTotal =
      preview.summary.conflictCount +
      preview.summary.duplicateInFileCount +
      preview.summary.errorCount;
    if (skippedTotal > 0 && preview.summary.validCount > 0) {
      const note = createEl('div', { className: 'app-alert app-alert--warning mt-3' });
      note.append(
        createEl('p', {
          className: 'mb-0',
          text: `ระบบจะนำเข้าเฉพาะ ${preview.summary.validCount} แถวที่ผ่านการตรวจเท่านั้น ส่วน ${skippedTotal} แถวที่ซ้ำหรือผิดพลาดจะถูกข้ามโดยไม่เขียนทับข้อมูลเดิม`,
        })
      );
      wrap.append(note);
    }

    const actions = createEl('div', { className: 'app-actions' });
    const confirmAttrs = {
      type: 'button',
      'data-action': 'confirm-import-roster',
    };
    if (state.saving || preview.summary.validCount === 0) {
      confirmAttrs.disabled = 'disabled';
      confirmAttrs['aria-disabled'] = 'true';
    }
    const confirmBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      text: state.saving
        ? 'กำลังนำเข้าข้อมูล...'
        : `ยืนยันนำเข้า ${preview.summary.validCount} รายการที่ผ่านการตรวจ`,
      attrs: confirmAttrs,
    });
    if (!state.saving && preview.summary.validCount > 0) {
      confirmBtn.addEventListener('click', () => handleConfirmImport(preview));
    }

    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ยกเลิก',
      attrs: {
        type: 'button',
        disabled: state.saving ? 'disabled' : null,
      },
    });
    cancelBtn.addEventListener('click', () => {
      state.importPanel = null;
      renderCurrent();
    });

    actions.append(confirmBtn, cancelBtn);
    if (importInFlight) {
      const importBar = progress.bar(IMPORT_SCOPE, { label: IMPORT_LABEL });
      importBar.classList.add('mt-3');
      wrap.append(importBar);
    }
    wrap.append(actions);
    return wrap;
  }

  function formatSelectionMetaText(summary) {
    if (summary.selectedTotal === 0) {
      return '';
    }
    if (summary.selectedHiddenCount > 0) {
      return `เลือกแล้ว ${summary.selectedTotal} คน · นอกตัวกรองปัจจุบัน ${summary.selectedHiddenCount} คน`;
    }
    return `เลือกแล้ว ${summary.selectedTotal} คน`;
  }

  function populateRosterBulkBar(barEl, summary) {
    if (!barEl) {
      return;
    }
    if (summary.selectedTotal === 0) {
      barEl.hidden = true;
      barEl.replaceChildren();
      return;
    }
    barEl.hidden = false;

    const infoWrap = createEl('div', {
      className: 'roster-bulk-info',
      attrs: { 'data-role': 'roster-bulk-summary' },
    });
    infoWrap.append(
      createEl('strong', {
        className: 'roster-bulk-count app-num',
        text: `เลือกแล้ว ${summary.selectedTotal} คน`,
      })
    );
    if (summary.selectedHiddenCount > 0) {
      infoWrap.append(
        createEl('span', {
          className: 'app-muted small',
          text: `อยู่ในรายการที่แสดง ${summary.selectedVisibleCount} คน · อยู่นอกตัวกรองปัจจุบัน ${summary.selectedHiddenCount} คน`,
        })
      );
    } else if (summary.withdrawBlocked.length > 0) {
      infoWrap.append(
        createEl('span', {
          className: 'app-muted small',
          text: `มีคะแนนแล้วในวิชานี้ ${summary.withdrawBlocked.length} คน (ถอนออกไม่ได้ ใช้ "ปิดในรายวิชา" แทน)`,
        })
      );
    }

    const btnGroup = createEl('div', { className: 'roster-bulk-btn-group' });

    if (summary.deactivateEligible.length > 0) {
      const deactivateBtn = createEl('button', {
        className: 'app-btn app-btn--secondary app-btn--sm',
        text: `ปิดในรายวิชา (${summary.deactivateEligible.length} คน)`,
        attrs: {
          type: 'button',
          'data-action': 'bulk-deactivate-students',
          disabled: state.saving ? 'disabled' : null,
        },
      });
      deactivateBtn.addEventListener('click', () => {
        openBulkConfirmDialog(ROSTER_BULK_ACTION.DEACTIVATE);
      });
      btnGroup.append(deactivateBtn);
    }

    const withdrawLabel =
      summary.withdrawBlocked.length > 0
        ? `ถอนออกจากรายวิชา (${summary.withdrawEligible.length}/${summary.selectedTotal} คน)`
        : `ถอนออกจากรายวิชา (${summary.withdrawEligible.length} คน)`;
    const withdrawBtn = createEl('button', {
      className: 'app-btn app-btn--danger app-btn--sm',
      text: withdrawLabel,
      attrs: {
        type: 'button',
        'data-action': 'bulk-withdraw-students',
        title: 'ถอนนักเรียนที่เพิ่มผิดรายวิชา (เฉพาะที่ยังไม่มีคะแนน)',
        disabled: state.saving ? 'disabled' : null,
      },
    });
    withdrawBtn.addEventListener('click', () => {
      openBulkConfirmDialog(ROSTER_BULK_ACTION.WITHDRAW);
    });
    btnGroup.append(withdrawBtn);

    if (summary.reactivateEligible.length > 0) {
      const reactivateBtn = createEl('button', {
        className: 'app-btn app-btn--primary app-btn--sm',
        text: `เปิดใช้งานในรายวิชา (${summary.reactivateEligible.length} คน)`,
        attrs: {
          type: 'button',
          'data-action': 'bulk-reactivate-students',
          disabled: state.saving ? 'disabled' : null,
        },
      });
      reactivateBtn.addEventListener('click', () => {
        openBulkConfirmDialog(ROSTER_BULK_ACTION.REACTIVATE);
      });
      btnGroup.append(reactivateBtn);
    }

    const clearBtn = createEl('button', {
      className: 'app-btn app-btn--secondary app-btn--sm',
      text: 'ล้างการเลือก',
      attrs: {
        type: 'button',
        'data-action': 'clear-roster-selection',
        disabled: state.saving ? 'disabled' : null,
      },
    });
    clearBtn.addEventListener('click', () => {
      state.selectedStudentIds.clear();
      state.pendingBulkAction = null;
      syncRosterSelectionUI();
    });
    btnGroup.append(clearBtn);

    barEl.replaceChildren(infoWrap, btnGroup);
  }

  function syncRosterSelectionUI() {
    if (!rosterResultsEl) {
      return;
    }
    const { summary } = getRosterViewContext();

    if (summary.selectedTotal === 0) {
      state.pendingBulkAction = null;
    }

    const masterCb = rosterResultsEl.querySelector('[data-action="roster-select-all-visible"]');
    if (masterCb) {
      masterCb.checked = summary.allVisibleSelected;
      masterCb.indeterminate = summary.someVisibleSelected;
    }

    for (const tr of rosterResultsEl.querySelectorAll('tbody tr[data-student-id]')) {
      const id = tr.getAttribute('data-student-id');
      const checked = Boolean(id && state.selectedStudentIds.has(id));
      tr.classList.toggle('roster-row-selected', checked);
      const cb = tr.querySelector('input[data-roster-select]');
      if (cb && cb.checked !== checked) {
        cb.checked = checked;
      }
    }

    const metaEl = rosterResultsEl.querySelector('[data-role="roster-selection-meta"]');
    if (metaEl) {
      metaEl.textContent = formatSelectionMetaText(summary);
    }

    const barEl = rosterResultsEl.querySelector('[data-role="roster-bulk-bar"]');
    populateRosterBulkBar(barEl, summary);
    syncBulkConfirmDialog();
  }

  function renderRosterResults() {
    if (!rosterResultsEl) {
      return;
    }

    const { classroomsById, sortedVisible: sorted, summary } = getRosterViewContext();

    const frag = document.createDocumentFragment();
    const metaBar = createEl('div', {
      className: 'roster-meta-bar',
      attrs: { 'data-role': 'roster-meta-bar' },
    });
    metaBar.append(
      createEl('p', {
        className: 'app-muted app-result-count',
        text: `แสดง ${sorted.length} รายการ จากทั้งหมด ${state.students.length} รายการ`,
      }),
      createEl('span', {
        className: 'app-muted roster-selection-meta app-num',
        text: formatSelectionMetaText(summary),
        attrs: { 'data-role': 'roster-selection-meta', 'aria-live': 'polite' },
      })
    );
    frag.append(metaBar);

    const bulkBar = createEl('div', {
      className: 'roster-bulk-actions',
      attrs: {
        role: 'region',
        'aria-label': 'จัดการรายชื่อนักเรียนที่เลือกแบบกลุ่ม',
        'data-role': 'roster-bulk-bar',
      },
    });
    populateRosterBulkBar(bulkBar, summary);

    if (state.students.length === 0) {
      const empty = createEl('div', { className: 'app-empty-state' });
      const hasActiveRoom = state.classrooms.some((room) => room.active);
      empty.append(
        createIcon('database', { className: 'teacher-empty-icon' }),
        createEl('p', {
          className: 'app-alert-title mb-1',
          text: 'ยังไม่มีรายชื่อนักเรียนในรายวิชานี้',
        }),
        createEl('p', {
          className: 'app-muted mb-0',
          text: hasActiveRoom
            ? 'กด "เพิ่มนักเรียน" หรือ "นำเข้าจากไฟล์ CSV / Excel" ด้านบนเพื่อเริ่มบันทึกรายชื่อนักเรียน'
            : 'กรุณาสร้างห้องเรียนอย่างน้อย 1 ห้องด้านบนก่อนเพิ่มรายชื่อนักเรียน',
        })
      );
      frag.append(empty, bulkBar);
      rosterResultsEl.replaceChildren(frag);
      syncBulkConfirmDialog();
      return;
    }

    if (sorted.length === 0) {
      const emptyFilter = createEl('div', { className: 'app-empty-state' });
      emptyFilter.append(
        createIcon('database', { className: 'teacher-empty-icon' }),
        createEl('p', {
          className: 'app-alert-title mb-1',
          text: 'ไม่พบนักเรียนที่ตรงกับเงื่อนไขการค้นหา',
        }),
        createEl('p', {
          className: 'app-muted mb-3',
          text: 'ลองเปลี่ยนคำค้นหา เลือกดูทุกห้องเรียน หรือเปิดแสดงรายการที่ปิดใช้งาน',
        })
      );
      const resetBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ล้างตัวกรอง',
        attrs: { type: 'button', 'data-action': 'reset-roster-filters' },
      });
      resetBtn.addEventListener('click', () => {
        state.searchQuery = '';
        state.classroomFilter = 'all';
        state.showInactiveStudents = false;
        renderCurrent();
      });
      emptyFilter.append(resetBtn);
      frag.append(emptyFilter, bulkBar);
      rosterResultsEl.replaceChildren(frag);
      syncBulkConfirmDialog();
      return;
    }

    const tableWrap = createEl('div', { className: 'table-scroll-x' });
    const table = createEl('table', { className: 'app-table', attrs: { 'data-table': 'students' } });

    const thead = createEl('thead');
    const headRow = createEl('tr');

    const selectTh = createEl('th', {
      className: 'roster-select-col',
      attrs: { scope: 'col' },
    });
    const selectAllLabel = createEl('label', {
      className: 'roster-select-label',
      attrs: { title: 'เลือกทั้งหมดที่แสดง' },
    });
    const selectAllCb = createEl('input', {
      className: 'form-check-input app-checkbox',
      attrs: {
        type: 'checkbox',
        'data-action': 'roster-select-all-visible',
        'aria-label': 'เลือกนักเรียนทั้งหมดที่แสดง',
        disabled: state.saving ? 'disabled' : null,
      },
    });
    selectAllCb.checked = summary.allVisibleSelected;
    selectAllCb.indeterminate = summary.someVisibleSelected;
    selectAllCb.addEventListener('change', () => {
      const currentContext = getRosterViewContext();
      const shouldSelectAll = !currentContext.summary.allVisibleSelected;
      for (const student of currentContext.sortedVisible) {
        if (shouldSelectAll) {
          state.selectedStudentIds.add(student.studentId);
        } else {
          state.selectedStudentIds.delete(student.studentId);
        }
      }
      syncRosterSelectionUI();
    });
    selectAllLabel.append(selectAllCb);
    selectTh.append(selectAllLabel);
    headRow.append(selectTh);

    for (const heading of [
      'เลขที่',
      'รหัสนักเรียน',
      'ชื่อ-นามสกุล',
      'ห้องเรียน',
      'สถานะทะเบียน',
      'การจัดการ',
    ]) {
      headRow.append(createEl('th', { text: heading, attrs: { scope: 'col' } }));
    }
    thead.append(headRow);
    table.append(thead);

    const tbody = createEl('tbody');
    for (const student of sorted) {
      const isSelected = state.selectedStudentIds.has(student.studentId);
      const rowClasses = [];
      if (!student.active) {
        rowClasses.push('app-row-inactive');
      }
      if (isSelected) {
        rowClasses.push('roster-row-selected');
      }
      const tr = createEl('tr', {
        className: rowClasses.join(' '),
        attrs: { 'data-student-id': student.studentId },
      });

      const selectTd = createEl('td', { className: 'roster-select-col' });
      const rowLabel = createEl('label', { className: 'roster-select-label' });
      const rowCb = createEl('input', {
        className: 'form-check-input app-checkbox',
        attrs: {
          type: 'checkbox',
          'data-roster-select': student.studentId,
          'aria-label': `เลือก ${student.studentId} ${student.fullName}`,
          disabled: state.saving ? 'disabled' : null,
        },
      });
      rowCb.checked = isSelected;
      rowCb.addEventListener('change', () => {
        if (rowCb.checked) {
          state.selectedStudentIds.add(student.studentId);
        } else {
          state.selectedStudentIds.delete(student.studentId);
        }
        syncRosterSelectionUI();
      });
      rowLabel.append(rowCb);
      selectTd.append(rowLabel);
      tr.append(selectTd);

      const roomLabel = formatRoomLabel(classroomsById, student.classroomId);

      tr.append(
        createEl('td', {
          className: 'app-num',
          text: String(student.number ?? '—'),
        }),
        createEl('td', {
          className: 'app-num fw-semibold',
          text: student.studentId,
        }),
        createEl('td', {
          className: 'app-cell-name',
          text: student.fullName,
        }),
        createEl('td', {
          text: roomLabel,
        })
      );

      const activeTd = createEl('td');
      const status = describeStudentStatus(student);
      activeTd.append(
        createEl('span', {
          className: `status-badge status-badge--${status.tone}`,
          text: status.text,
          attrs: { 'data-role': 'student-status' },
        })
      );
      if (student.enrollmentCount > 1) {
        activeTd.append(
          createEl('span', {
            className: 'app-muted small d-block',
            text: `เรียน ${student.enrollmentCount} รายวิชา`,
          })
        );
      }
      tr.append(activeTd);

      const actionsTd = createEl('td');
      const actionGroup = createEl('div', { className: 'app-table-actions' });

      const editBtn = createEl('button', {
        className: 'app-btn app-btn--secondary app-btn--sm',
        text: 'แก้ไข',
        attrs: {
          type: 'button',
          'data-action': 'edit-student',
          'data-student-id': student.studentId,
          disabled: state.saving ? 'disabled' : null,
        },
      });
      editBtn.addEventListener('click', () => openEditStudentForm(student));
      actionGroup.append(editBtn);

      if (student.active) {
        const archiveBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'ปิดในรายวิชา',
          attrs: {
            type: 'button',
            'data-action': 'archive-student',
            'data-student-id': student.studentId,
            disabled: state.saving ? 'disabled' : null,
          },
        });
        archiveBtn.addEventListener('click', () => {
          state.classroomForm = null;
          state.studentForm = null;
          state.importPanel = null;
          state.enrollPanel = null;
          state.pendingBulkAction = null;
          state.pendingArchive = {
            type: 'student',
            id: student.studentId,
            label: student.fullName,
          };
          renderCurrent({ focusSelector: '[data-focus-target="archive-confirm"]' });
        });
        actionGroup.append(archiveBtn);
      } else {
        const reactivateBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'เปิดใช้งาน',
          attrs: {
            type: 'button',
            'data-action': 'reactivate-student',
            'data-student-id': student.studentId,
            disabled: state.saving ? 'disabled' : null,
          },
        });
        reactivateBtn.addEventListener('click', () => {
          handleToggleActive('student', student.studentId, true, student.fullName);
        });
        actionGroup.append(reactivateBtn);
      }

      const askConfirm = (type) => {
        state.classroomForm = null;
        state.studentForm = null;
        state.importPanel = null;
        state.enrollPanel = null;
        state.pendingBulkAction = null;
        state.pendingArchive = { type, id: student.studentId, label: student.fullName };
        renderCurrent({ focusSelector: '[data-focus-target="archive-confirm"]' });
      };
      const withdrawBtn = createEl('button', {
        className: 'app-btn app-btn--secondary app-btn--sm',
        text: 'ถอนออก',
        attrs: {
          type: 'button',
          'data-action': 'withdraw-student',
          'data-student-id': student.studentId,
          title: 'ถอนออกจากรายวิชานี้ (เฉพาะที่ยังไม่มีคะแนน)',
          disabled: state.saving ? 'disabled' : null,
        },
      });
      withdrawBtn.addEventListener('click', () => askConfirm('withdraw'));
      actionGroup.append(withdrawBtn);

      if (student.schoolActive === false) {
        const backBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'กลับเข้าเรียน',
          attrs: {
            type: 'button',
            'data-action': 'rejoin-school',
            'data-student-id': student.studentId,
            disabled: state.saving ? 'disabled' : null,
          },
        });
        backBtn.addEventListener('click', () =>
          handleEnrollmentAction('rejoin-school', student.studentId, student.fullName)
        );
        actionGroup.append(backBtn);
      } else {
        const leaveBtn = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'ออกจากโรงเรียน',
          attrs: {
            type: 'button',
            'data-action': 'leave-school',
            'data-student-id': student.studentId,
            disabled: state.saving ? 'disabled' : null,
          },
        });
        leaveBtn.addEventListener('click', () => askConfirm('leave-school'));
        actionGroup.append(leaveBtn);
      }

      actionsTd.append(actionGroup);
      tr.append(actionsTd);
      tbody.append(tr);
    }

    table.append(tbody);
    tableWrap.append(table);
    frag.append(tableWrap, bulkBar);
    rosterResultsEl.replaceChildren(frag);
    syncBulkConfirmDialog();
  }

  async function openEnrollPanel() {
    state.classroomForm = null;
    state.studentForm = null;
    state.importPanel = null;
    state.pendingArchive = null;
    state.pendingBulkAction = null;
    state.enrollPanel = { loading: true, students: [], selected: new Set(), roomFilter: 'all', error: null };
    renderCurrent();
    try {
      const students = await getService().listEnrollableStudents();
      if (!state.enrollPanel) return;
      state.enrollPanel.students = students;
      state.enrollPanel.loading = false;
    } catch (error) {
      if (!state.enrollPanel) return;
      state.enrollPanel.loading = false;
      state.enrollPanel.error = mapStudentServiceError(error).message;
    }
    renderCurrent({ focusSelector: '#enroll-panel-heading' });
  }

  async function handleConfirmEnroll() {
    const panel = state.enrollPanel;
    if (!panel || state.saving || panel.selected.size === 0) return;
    state.saving = true;
    panel.error = null;
    renderCurrent();
    try {
      const ids = [...panel.selected];
      const result = await getService().enrollStudents(ids);
      state.enrollPanel = null;
      await loadData({ force: true });
      state.saving = false;
      state.banner = {
        tone: 'success',
        title: `เพิ่มนักเรียนเข้ารายวิชานี้แล้ว ${result?.affected ?? ids.length} คน`,
        detail: 'ข้อมูลนักเรียนใช้ร่วมกันทุกรายวิชา คะแนนแยกตามรายวิชา',
      };
      renderCurrent();
    } catch (error) {
      state.saving = false;
      if (state.enrollPanel) state.enrollPanel.error = mapStudentServiceError(error).message;
      renderCurrent();
    }
  }

  function buildEnrollPanel() {
    const panel = state.enrollPanel;
    if (!panel) return null;
    const box = createEl('div', { className: 'app-form-panel', attrs: { 'data-role': 'enroll-panel' } });
    box.append(
      createEl('h3', {
        className: 'app-section-title h6 mb-1',
        text: 'เพิ่มนักเรียนที่มีในระบบแล้ว (จากรายวิชาอื่น)',
        attrs: { id: 'enroll-panel-heading', tabindex: '-1' },
      }),
      createEl('p', {
        className: 'app-muted small mb-2',
        text: 'เลือกนักเรียนที่ยังไม่ได้ลงทะเบียนในรายวิชานี้ ระบบใช้ห้องและเลขที่เดิมของนักเรียน',
      })
    );
    if (panel.error) {
      box.append(createEl('div', { className: 'app-alert app-alert--error mb-2', text: panel.error, attrs: { role: 'alert' } }));
    }
    if (panel.loading) {
      box.append(createEl('p', { className: 'app-muted mb-0', text: 'กำลังโหลดรายชื่อ...' }));
      return box;
    }
    const roomsById = new Map(state.classrooms.map((room) => [room.id, room]));
    const visible = panel.students.filter((st) => panel.roomFilter === 'all' || st.classroomId === panel.roomFilter);

    const toolbar = createEl('div', { className: 'app-filter-bar' });
    const roomGroup = createEl('div', { className: 'app-field' });
    roomGroup.append(createEl('label', { className: 'app-label', text: 'ห้องเรียน', attrs: { for: 'enroll-room-filter' } }));
    const roomSelect = createEl('select', { className: 'form-select app-input', attrs: { id: 'enroll-room-filter' } });
    roomSelect.append(createEl('option', { text: 'ทุกห้อง', attrs: { value: 'all' } }));
    for (const room of state.classrooms) {
      roomSelect.append(createEl('option', { text: room.name, attrs: { value: room.id } }));
    }
    roomSelect.value = panel.roomFilter;
    roomSelect.addEventListener('change', (e) => {
      panel.roomFilter = e.target.value;
      renderCurrent({ focusSelector: '#enroll-room-filter' });
    });
    roomGroup.append(roomSelect);
    toolbar.append(roomGroup);
    box.append(toolbar);

    if (panel.students.length === 0) {
      box.append(createEl('p', { className: 'app-muted', text: 'ไม่มีนักเรียนในระบบที่ยังไม่ได้ลงทะเบียนในรายวิชานี้' }));
    } else {
      const allVisibleSelected = visible.length > 0 && visible.every((st) => panel.selected.has(st.studentId));
      const toggleAll = createEl('button', {
        className: 'app-btn app-btn--secondary app-btn--sm mb-2',
        text: allVisibleSelected ? 'ยกเลิกเลือกทั้งหมดที่แสดง' : `เลือกทั้งหมดที่แสดง (${visible.length})`,
        attrs: { type: 'button', 'data-action': 'enroll-toggle-all' },
      });
      toggleAll.addEventListener('click', () => {
        for (const st of visible) {
          if (allVisibleSelected) panel.selected.delete(st.studentId);
          else panel.selected.add(st.studentId);
        }
        renderCurrent();
      });
      box.append(toggleAll);

      const wrap = createEl('div', { className: 'table-scroll-x' });
      const table = createEl('table', { className: 'app-table' });
      const head = createEl('tr');
      for (const h of ['เลือก', 'ห้อง', 'เลขที่', 'รหัส', 'ชื่อ-นามสกุล', 'รายวิชาที่เรียน']) {
        head.append(createEl('th', { text: h, attrs: { scope: 'col' } }));
      }
      const thead = createEl('thead');
      thead.append(head);
      const tbody = createEl('tbody');
      for (const st of visible) {
        const tr = createEl('tr');
        const td = createEl('td');
        const cb = createEl('input', {
          attrs: { type: 'checkbox', 'aria-label': `เลือก ${st.studentId}`, 'data-enroll-id': st.studentId },
        });
        cb.checked = panel.selected.has(st.studentId);
        cb.addEventListener('change', () => {
          if (cb.checked) panel.selected.add(st.studentId);
          else panel.selected.delete(st.studentId);
          renderCurrent();
        });
        td.append(cb);
        tr.append(
          td,
          createEl('td', { text: roomsById.get(st.classroomId)?.name || st.classroomId }),
          createEl('td', { className: 'app-num', text: String(st.number) }),
          createEl('td', { className: 'app-num', text: st.studentId }),
          createEl('td', { text: st.fullName }),
          createEl('td', { className: 'app-num', text: `${st.enrollmentCount} วิชา` })
        );
        tbody.append(tr);
      }
      table.append(thead, tbody);
      wrap.append(table);
      box.append(wrap);
    }

    const actions = createEl('div', { className: 'app-actions mt-3' });
    const confirmBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      text: state.saving ? 'กำลังเพิ่ม...' : `เพิ่มเข้ารายวิชานี้ (${panel.selected.size} คน)`,
      attrs: {
        type: 'button',
        'data-action': 'confirm-enroll',
        ...(state.saving || panel.selected.size === 0 ? { disabled: 'disabled' } : {}),
      },
    });
    confirmBtn.addEventListener('click', handleConfirmEnroll);
    const cancelBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ปิด',
      attrs: { type: 'button', 'data-action': 'close-enroll', ...(state.saving ? { disabled: 'disabled' } : {}) },
    });
    cancelBtn.addEventListener('click', () => {
      state.enrollPanel = null;
      renderCurrent();
    });
    actions.append(confirmBtn, cancelBtn);
    box.append(actions);
    return box;
  }

  function buildRosterSection() {
    const section = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'roster-heading' },
    });

    const hasActiveClassroom = state.classrooms.some((room) => room.active);
    const header = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    titleWrap.append(
      createEl('h2', {
        className: 'app-section-title',
        text: 'ทะเบียนนักเรียน',
        attrs: { id: 'roster-heading' },
      }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: 'นักเรียนที่ลงทะเบียนในรายวิชานี้ ค้นหา เพิ่ม แก้ไข ย้ายห้อง ปิดในรายวิชา หรือเพิ่มจากรายวิชาอื่น',
      })
    );

    const addBtnAttrs = {
      type: 'button',
      'data-action': 'open-add-student',
    };
    if (state.saving || !hasActiveClassroom) {
      addBtnAttrs.disabled = 'disabled';
      addBtnAttrs['aria-disabled'] = 'true';
    }
    const addStudentBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      text: 'เพิ่มนักเรียน',
      attrs: addBtnAttrs,
    });
    if (hasActiveClassroom) {
      addStudentBtn.addEventListener('click', openCreateStudentForm);
    }

    const importBtnAttrs = {
      type: 'button',
      'data-action': 'open-import-roster',
    };
    if (state.saving || !hasActiveClassroom) {
      importBtnAttrs.disabled = 'disabled';
      importBtnAttrs['aria-disabled'] = 'true';
    }
    const importBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'นำเข้าจากไฟล์ CSV / Excel',
      attrs: importBtnAttrs,
    });
    if (hasActiveClassroom) {
      importBtn.addEventListener('click', openImportPanel);
    }

    const enrollBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'เพิ่มจากรายวิชาอื่น',
      attrs: {
        type: 'button',
        'data-action': 'open-enroll-existing',
        ...(state.saving ? { disabled: 'disabled', 'aria-disabled': 'true' } : {}),
      },
    });
    enrollBtn.addEventListener('click', openEnrollPanel);

    const headerActions = createEl('div', { className: 'app-header-actions' });
    headerActions.append(addStudentBtn, importBtn, enrollBtn);

    header.append(titleWrap, headerActions);
    section.append(header);

    if (!hasActiveClassroom) {
      const hint = createEl('p', {
        className: 'app-field-help mt-2 mb-0',
        text: 'กรุณาสร้างหรือเปิดใช้งานห้องเรียนอย่างน้อย 1 ห้องก่อนเพิ่มหรือนำเข้านักเรียน',
      });
      section.append(hint);
    }

    const formEl = buildStudentFormPanel();
    if (formEl) {
      section.append(formEl);
    }

    const importEl = buildImportPanel();
    if (importEl) {
      section.append(importEl);
    }

    const enrollEl = buildEnrollPanel();
    if (enrollEl) {
      section.append(enrollEl);
    }

    if (state.pendingArchive && state.pendingArchive.type !== 'classroom') {
      section.append(buildArchiveConfirmDialog());
    }

    bulkConfirmHostEl = createEl('div', {
      attrs: { 'data-role': 'bulk-confirm-host' },
    });
    syncBulkConfirmDialog();
    section.append(bulkConfirmHostEl);

    // Filter toolbar
    const toolbar = createEl('div', { className: 'app-filter-bar' });

    const searchGroup = createEl('div', { className: 'app-field' });
    searchGroup.append(
      createEl('label', {
        className: 'app-label',
        text: 'ค้นหารหัสนักเรียน หรือ ชื่อ-นามสกุล',
        attrs: { for: 'roster-search-input' },
      })
    );
    const searchInput = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id: 'roster-search-input',
        type: 'search',
        placeholder: 'พิมพ์รหัส เช่น 00123 หรือชื่อนักเรียน',
      },
    });
    searchInput.value = state.searchQuery;
    searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      renderRosterResults();
    });
    searchGroup.append(searchInput);

    const roomFilterGroup = createEl('div', { className: 'app-field' });
    roomFilterGroup.append(
      createEl('label', {
        className: 'app-label',
        text: 'กรองตามห้องเรียน',
        attrs: { for: 'roster-classroom-filter' },
      })
    );
    const roomSelect = createEl('select', {
      className: 'form-select app-input',
      attrs: { id: 'roster-classroom-filter' },
    });
    const allOpt = createEl('option', { text: 'ทุกห้องเรียน', attrs: { value: 'all' } });
    if (state.classroomFilter === 'all') {
      allOpt.selected = true;
    }
    roomSelect.append(allOpt);
    for (const room of state.classrooms) {
      const opt = createEl('option', {
        text: room.active ? room.name : `${room.name} (ปิดใช้งาน)`,
        attrs: { value: room.id },
      });
      if (room.id === state.classroomFilter) {
        opt.selected = true;
      }
      roomSelect.append(opt);
    }
    roomSelect.addEventListener('change', (e) => {
      state.classroomFilter = e.target.value;
      renderRosterResults();
    });
    roomFilterGroup.append(roomSelect);

    const inactiveGroup = createEl('div', { className: 'app-checkbox-field' });
    const inactiveCheckbox = createEl('input', {
      className: 'form-check-input app-checkbox',
      attrs: { id: 'roster-show-inactive', type: 'checkbox' },
    });
    inactiveCheckbox.checked = state.showInactiveStudents;
    inactiveCheckbox.addEventListener('change', (e) => {
      state.showInactiveStudents = e.target.checked;
      renderRosterResults();
    });
    inactiveGroup.append(
      inactiveCheckbox,
      createEl('label', {
        className: 'app-checkbox-label',
        text: 'แสดงรายการที่ปิดใช้งาน',
        attrs: { for: 'roster-show-inactive' },
      })
    );

    toolbar.append(searchGroup, roomFilterGroup, inactiveGroup);
    section.append(toolbar);

    rosterResultsEl = createEl('div', { className: 'mt-3' });
    renderRosterResults();
    section.append(rosterResultsEl);

    return section;
  }

  function buildSummaryHeader() {
    const activeRooms = state.classrooms.filter((room) => room.active).length;
    const activeStudents = state.students.filter((student) => student.active);
    const inactiveStudentsCount = state.students.length - activeStudents.length;

    const card = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'page-heading' },
    });

    const header = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    const courseLabel = activeAuthState?.course?.title || 'รายวิชา';
    const subjectCode = activeAuthState?.course?.subjectCode
      ? ` (${activeAuthState.course.subjectCode})`
      : '';
    const eyebrow = createEl('span', { className: 'kt-eyebrow teacher-page-eyebrow' });
    eyebrow.append(createIcon('users', { className: 'teacher-page-eyebrow-icon' }), document.createTextNode('STUDENT ROSTER'));
    const badgeRow = createEl('div', { className: 'mb-2' });
    badgeRow.append(
      createEl('span', {
        className: 'status-badge status-badge--info',
        text: `รายวิชา ${courseLabel}${subjectCode}`,
      })
    );
    titleWrap.append(
      eyebrow,
      badgeRow,
      createEl('h1', {
        className: 'app-page-title',
        text: 'จัดการห้องเรียนและทะเบียนนักเรียน',
        attrs: { id: 'page-heading' },
      }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: 'จัดการห้องเรียนและรายชื่อนักเรียนจริงของภาคเรียน รหัสนักเรียนเก็บเป็นข้อความเพื่อคงเลข 0 นำหน้า',
      })
    );

    const refreshAttrs = {
      type: 'button',
      'data-action': 'refresh-roster',
    };
    if (state.loading || state.saving) {
      refreshAttrs.disabled = 'disabled';
      refreshAttrs['aria-disabled'] = 'true';
    }
    const refreshBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      attrs: refreshAttrs,
    });
    refreshBtn.append(
      createIcon('rotate-right'),
      createEl('span', { text: state.loading ? 'กำลังโหลด...' : 'รีเฟรชข้อมูล' })
    );
    refreshBtn.addEventListener('click', () => {
      state.banner = null;
      loadData({ force: true });
    });

    header.append(titleWrap, refreshBtn);
    card.append(header);

    const statsGrid = createEl('div', { className: 'app-stats-grid' });
    const statItems = [
      {
        label: 'ห้องเรียนที่ใช้งาน',
        value: `${activeRooms} ห้อง`,
        detail: `ทั้งหมด ${state.classrooms.length} ห้อง`,
      },
      {
        label: 'นักเรียนที่ใช้งาน',
        value: `${activeStudents.length} คน`,
        detail: `ทะเบียนทั้งหมด ${state.students.length} คน`,
      },
      {
        label: 'นักเรียนที่ปิดใช้งาน',
        value: `${inactiveStudentsCount} คน`,
        detail: 'ระงับการค้นหาสาธารณะโดยไม่ลบประวัติ',
      },
    ];

    for (const stat of statItems) {
      const box = createEl('div', { className: 'app-stat-box' });
      box.append(
        createEl('span', { className: 'app-stat-label', text: stat.label }),
        createEl('strong', { className: 'app-stat-value app-num', text: stat.value }),
        createEl('span', { className: 'app-stat-detail', text: stat.detail })
      );
      statsGrid.append(box);
    }

    card.append(statsGrid);
    if (state.loading && state.loaded) {
      const refreshBar = progress.bar(LOAD_SCOPE, { label: LOAD_LABEL });
      refreshBar.classList.add('mt-3');
      card.append(refreshBar);
    }
    return card;
  }

  function renderCurrent({ focusSelector = null, scrollIntoView = false } = {}) {
    if (!hostEl) {
      return;
    }

    const stack = createEl('div', { className: 'app-page-stack' });
    stack.append(buildSummaryHeader());

    const bannerEl = buildBanner();
    if (bannerEl) {
      stack.append(bannerEl);
    }

    if (state.loading && !state.loaded) {
      stack.append(
        buildSectionSkeleton('กำลังโหลดห้องเรียนและทะเบียนนักเรียน', progress.overlay(LOAD_SCOPE, { label: LOAD_LABEL }))
      );
    } else if (state.loadError && !state.loaded) {
      const errCard = createEl('section', {
        className: 'app-card',
        attrs: { role: 'alert' },
      });
      errCard.append(
        createEl('h2', {
          className: 'app-section-title',
          text: 'ไม่สามารถโหลดข้อมูลทะเบียนได้',
        }),
        createEl('p', {
          className: 'app-muted mb-0',
          text: state.loadError.message,
        })
      );
      const actions = createEl('div', { className: 'app-actions' });
      const retryBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        text: 'ลองโหลดใหม่',
        attrs: { type: 'button', 'data-action': 'retry-load-roster' },
      });
      retryBtn.addEventListener('click', () => loadData({ force: true }));
      actions.append(retryBtn);
      errCard.append(actions);
      stack.append(errCard);
    } else {
      stack.append(buildClassroomsSection(), buildRosterSection());
    }

    hostEl.replaceChildren(stack);

    if (focusSelector) {
      const target = hostEl.querySelector(focusSelector);
      if (target && typeof target.focus === 'function') {
        target.focus();
        if (scrollIntoView && typeof target.scrollIntoView === 'function') {
          target.scrollIntoView({ block: 'nearest' });
        }
      }
    }
  }

  function mount(authState) {
    activeAuthState = authState;
    progress.attach();
    hostEl = createEl('div', { className: 'app-students-page' });
    renderCurrent();
    loadData();
    return hostEl;
  }

  function unmount() {
    progress.detach();
    hostEl = null;
    rosterResultsEl = null;
    bulkConfirmHostEl = null;
  }

  return {
    mount,
    unmount,
    resetState,
  };
}
