import { validateCourseMetadataInput } from '../utils/course-metadata.js';
import {
  createDefaultBackupService,
  executeSystemRestore,
  exportSystemBackup,
  mapBackupServiceError,
  previewSystemRestore,
  readBackupFile,
} from '../services/backup-service.js';
import {
  cloneCourse,
  createCourse,
  loadSystemOverview,
  mapSystemServiceError,
  saveSchoolName,
  setPortalEnabled,
} from '../services/system-service.js';
import { formatScoreDisplay } from '../utils/score-calculator.js';
import { createIcon } from '../components/icons.js';
import { createPageProgress } from '../components/teacher-progress.js';

function createEl(tag, options = {}) {
  const el = document.createElement(tag);
  if (options.className) el.className = options.className;
  if (options.text !== undefined) el.textContent = options.text;
  if (options.attrs) {
    for (const [k, v] of Object.entries(options.attrs)) {
      if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    }
  }
  return el;
}

function bangkokDateStamp(date = new Date()) {
  const safeDate = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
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
    return `${y}${m}${d}`;
  } catch {
    return safeDate.toISOString().slice(0, 10).replace(/-/g, '');
  }
}

/** System backups cover every course, so the name carries the date only. */
export function buildBackupFilename({ date = new Date() } = {}) {
  return `AcademicScore_backup_${bangkokDateStamp(date)}.json`;
}

export function getRestoreActionState({ preview = null, confirmPreBackupDone = false, busy = false } = {}) {
  return { canExecuteRestore: !busy && Boolean(preview) && confirmPreBackupDone === true };
}

function triggerJsonDownload(jsonString, filename) {
  const blob = new Blob([jsonString], { type: 'application/json;charset=utf-8' });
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
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

const LOAD_SCOPE = 'settings:load';
const LOAD_LABEL = 'กำลังโหลดการตั้งค่า...';
const OP_SCOPE = 'settings:op';

const COUNT_ROWS = Object.freeze([
  ['courses', 'รายวิชา'],
  ['classrooms', 'ห้องเรียน'],
  ['students', 'นักเรียน'],
  ['chapters', 'บทเรียน'],
  ['assessments', 'รายการประเมิน'],
  ['scores', 'ช่องคะแนนที่บันทึก'],
  ['gradingPolicies', 'เกณฑ์ตัดเกรด'],
  ['exportPresets', 'Preset ส่งออก'],
]);

function emptyCourseForm(defaults = {}) {
  return {
    title: defaults.title ?? '',
    subjectCode: defaults.subjectCode ?? '',
    academicYear: String(defaults.academicYear ?? ''),
    term: String(defaults.term ?? '1'),
    semesterMax: String(defaults.semesterMax ?? '100'),
    status: defaults.status ?? 'active',
  };
}

function formToInput(form) {
  return {
    title: form.title,
    subjectCode: form.subjectCode,
    academicYear: Number(form.academicYear),
    term: Number(form.term),
    semesterMax: Number(form.semesterMax),
    status: form.status,
  };
}

export function createSettingsPageController({
  authService,
  serviceFactory = createDefaultBackupService,
  downloadJson = triggerJsonDownload,
  progressController = null,
}) {
  const progress = createPageProgress({ controller: progressController, zone: 'T' });
  // Which card hosts the operation progress bar while the shared busy guard is set.
  let busyOp = null;
  let rootContainer = null;
  let mounted = false;
  let activeCourseId = null;
  let activeTeacherUid = null;
  let loadToken = 0;

  let state = createInitialState();

  function createInitialState() {
    return {
      loading: false,
      busy: false,
      loadError: null,
      banner: null,
      overview: null,
      settings: null,
      schoolNameDraft: '',
      form: emptyCourseForm(),
      formErrors: {},
      newCourse: { mode: 'blank', sourceCourseId: '', form: emptyCourseForm(), errors: {} },
      uploadedFilename: '',
      uploadedFile: null,
      preview: null,
      parseError: null,
      confirmPreBackupDone: false,
      showRestoreDialog: false,
      showPortalDialog: false,
    };
  }

  function resetAllState() {
    loadToken += 1;
    activeCourseId = null;
    activeTeacherUid = null;
    state = createInitialState();
    if (rootContainer) {
      rootContainer.replaceChildren();
    }
  }

  authService.registerCleanup(() => {
    mounted = false;
    busyOp = null;
    progress.detach();
    resetAllState();
  });

  function getService() {
    return serviceFactory({ courseId: activeCourseId, teacherUid: activeTeacherUid });
  }

  async function loadSettings({ preserveBanner = false } = {}) {
    if (!activeTeacherUid) return;
    const token = ++loadToken;
    state.loading = true;
    state.loadError = null;
    if (!preserveBanner) state.banner = null;
    const op = progress.begin(LOAD_SCOPE, { label: LOAD_LABEL });
    render();
    try {
      const overview = await loadSystemOverview();
      const settings = activeCourseId ? await getService().loadCourseSettings({ onProgress: op.onProgress }) : null;
      op.succeed();
      if (token !== loadToken || !mounted) return;
      state.overview = overview;
      state.settings = settings;
      state.schoolNameDraft = overview.schoolName;
      if (settings) {
        state.form = emptyCourseForm(settings.course);
      }
      state.formErrors = {};
      if (!state.newCourse.sourceCourseId && overview.courses.length > 0) {
        state.newCourse.sourceCourseId = activeCourseId || overview.courses[0].id;
      }
    } catch (err) {
      op.fail(err);
      if (token !== loadToken || !mounted) return;
      state.loadError = mapBackupServiceError(err).message;
    } finally {
      // PRG-04: clear the busy flag even if unmounted meanwhile (no stuck loading on remount).
      if (token === loadToken) {
        state.loading = false;
        if (mounted) render();
      }
    }
  }

  async function runBusy(task, { op = null } = {}) {
    if (state.busy) return;
    state.busy = true;
    state.banner = null;
    busyOp = op;
    render();
    try {
      await task();
    } finally {
      state.busy = false;
      busyOp = null;
      if (mounted) render();
    }
  }

  function handleSaveSchoolName() {
    return runBusy(async () => {
      try {
        const name = await saveSchoolName(state.schoolNameDraft);
        state.banner = { type: 'success', message: `บันทึกชื่อโรงเรียน "${name}" แล้ว` };
        await loadSettings({ preserveBanner: true });
      } catch (err) {
        state.banner = { type: 'error', message: mapSystemServiceError(err).message };
      }
    });
  }

  function handleSetPortal(enabled) {
    state.showPortalDialog = false;
    return runBusy(async () => {
      try {
        await setPortalEnabled(enabled);
        state.banner = {
          type: enabled ? 'success' : 'warning',
          message: enabled
            ? 'เปิดระบบตรวจคะแนนแล้ว นักเรียนดูคะแนนล่าสุดของทุกรายวิชาได้ทันที'
            : 'ปิดระบบตรวจคะแนนแล้ว นักเรียนจะเห็นข้อความว่าระบบปิดอยู่',
        };
        await loadSettings({ preserveBanner: true });
      } catch (err) {
        state.banner = { type: 'error', message: mapSystemServiceError(err).message };
      }
    });
  }

  function handleSaveCourseMetadata() {
    if (!state.settings) return undefined;
    const validation = validateCourseMetadataInput(formToInput(state.form));
    if (!validation.valid) {
      state.formErrors = validation.errors;
      render();
      return undefined;
    }
    state.formErrors = {};
    return runBusy(async () => {
      try {
        const res = await getService().updateCourseMetadata(validation.value);
        state.banner = {
          type: res.policyAutoUnconfirmed ? 'warning' : 'success',
          message: res.policyAutoUnconfirmed
            ? 'บันทึกข้อมูลรายวิชาแล้ว และยกเลิกการยืนยันเกณฑ์เกรดอัตโนมัติ (D014) เนื่องจากคะแนนเต็มตลอดภาคเรียนเปลี่ยนไป กรุณาตรวจสอบที่หน้าโครงสร้างคะแนน'
            : 'บันทึกข้อมูลรายวิชาเรียบร้อยแล้ว',
        };
        await loadSettings({ preserveBanner: true });
      } catch (err) {
        state.banner = { type: 'error', message: mapBackupServiceError(err).message };
      }
    });
  }

  function handleCreateCourse() {
    const draft = state.newCourse;
    const validation = validateCourseMetadataInput(formToInput({ ...draft.form, status: 'active' }));
    if (!validation.valid) {
      draft.errors = validation.errors;
      render();
      return undefined;
    }
    draft.errors = {};
    return runBusy(async () => {
      try {
        if (draft.mode === 'clone' && draft.sourceCourseId) {
          const result = await cloneCourse(draft.sourceCourseId, validation.value);
          state.banner = {
            type: 'success',
            message: `สร้างรายวิชา ${result.course.subjectCode} ${result.course.title} แล้ว (คัดลอก ${result.chapters} บทเรียน · ${result.assessments} รายการประเมิน${result.policyCopied ? ' · เกณฑ์ตัดเกรด' : ''}) ยังไม่มีนักเรียน กรุณาเพิ่มนักเรียนที่หน้าจัดการนักเรียน`,
          };
        } else {
          const course = await createCourse(validation.value);
          state.banner = {
            type: 'success',
            message: `สร้างรายวิชา ${course.subjectCode} ${course.title} แล้ว เลือกจัดการรายวิชานี้จากตารางด้านบนหรือเมนูรายวิชาที่หัวหน้า`,
          };
        }
        state.newCourse = { ...createInitialState().newCourse, sourceCourseId: draft.sourceCourseId };
        await loadSettings({ preserveBanner: true });
      } catch (err) {
        state.banner = { type: 'error', message: mapSystemServiceError(err).message };
      }
    });
  }

  async function handleExportBackup() {
    if (state.busy) return;
    state.busy = true;
    state.banner = null;
    busyOp = 'backup';
    const op = progress.begin(OP_SCOPE, { label: 'กำลังสร้างไฟล์สำรองข้อมูลทุกรายวิชา...', hold: true });
    render();
    try {
      const { file, summary } = await exportSystemBackup({ onProgress: op.onProgress });
      op.succeed();
      const filename = buildBackupFilename();
      downloadJson(JSON.stringify(file), filename);
      state.banner = {
        type: 'success',
        message: `สร้างไฟล์สำรอง ${filename} (${summary.courses} รายวิชา · ${summary.students} นักเรียน · ${summary.scores} ช่องคะแนน · SHA-256 ${String(file.checksum).slice(0, 12)}…) และส่งดาวน์โหลดไปยังเบราว์เซอร์แล้ว กรุณาเก็บไฟล์ไว้ในที่ปลอดภัย เพราะมีชื่อนักเรียนและคะแนน`,
      };
    } catch (err) {
      op.fail(err);
      state.banner = { type: 'error', message: mapBackupServiceError(err).message, outcome: progress.outcome(OP_SCOPE) };
    } finally {
      state.busy = false;
      busyOp = null;
      if (mounted) render();
    }
  }

  async function handleFileSelected(fileHandle) {
    if (!fileHandle || state.busy) return;
    state.uploadedFilename = fileHandle.name;
    state.uploadedFile = null;
    state.preview = null;
    state.parseError = null;
    state.confirmPreBackupDone = false;
    state.showRestoreDialog = false;
    state.busy = true;
    busyOp = 'restore';
    const op = progress.begin(OP_SCOPE, { label: 'กำลังตรวจสอบไฟล์สำรองข้อมูล (Dry-Run)...' });
    render();
    try {
      const file = await readBackupFile(fileHandle);
      const preview = await previewSystemRestore(file);
      op.succeed();
      state.uploadedFile = file;
      state.preview = preview;
    } catch (err) {
      op.fail(err);
      state.parseError = mapBackupServiceError(err).message;
    } finally {
      state.busy = false;
      busyOp = null;
      if (mounted) render();
    }
  }

  async function handleConfirmExecuteRestore() {
    if (!state.uploadedFile || state.busy) return;
    state.showRestoreDialog = false;
    state.busy = true;
    state.banner = null;
    busyOp = 'restore';
    const op = progress.begin(OP_SCOPE, { label: 'กำลังกู้คืนข้อมูลทุกรายวิชา...', hold: true });
    render();
    try {
      await executeSystemRestore(state.uploadedFile, { confirmPreBackupDone: state.confirmPreBackupDone });
      op.succeed();
      busyOp = null;
      state.preview = null;
      state.uploadedFile = null;
      state.confirmPreBackupDone = false;
      state.banner = {
        type: 'success',
        message:
          'กู้คืนข้อมูลเสร็จสมบูรณ์ ระบบปิดระบบตรวจคะแนนให้อัตโนมัติ และล้างการยืนยันเกรดทั้งหมด กรุณาตรวจทานคะแนนก่อนเปิดระบบตรวจคะแนนอีกครั้ง',
      };
      authService.refreshCourses?.();
      await loadSettings({ preserveBanner: true });
    } catch (err) {
      op.fail(err);
      state.banner = { type: 'error', message: mapBackupServiceError(err).message, outcome: progress.outcome(OP_SCOPE) };
    } finally {
      state.busy = false;
      busyOp = null;
      if (mounted) render();
    }
  }

  function buildField({ id, label, value, type = 'text', maxLength = null, step = null, error = null, onInput }) {
    const group = createEl('div', { className: 'app-field' });
    group.append(createEl('label', { className: 'app-label', text: label, attrs: { for: id } }));
    const input = createEl('input', {
      className: 'form-control app-input',
      attrs: {
        id,
        type,
        value,
        ...(maxLength ? { maxlength: maxLength } : {}),
        ...(step ? { step } : {}),
        ...(error ? { 'aria-invalid': 'true' } : {}),
      },
    });
    input.addEventListener('input', () => onInput(input.value));
    group.append(input);
    if (error) {
      group.append(createEl('span', { className: 'export-inline-error small', text: error }));
    }
    return group;
  }

  function buildCourseFields(prefix, form, errors) {
    const grid = createEl('div', { className: 'app-form-grid' });
    const fields = [
      { key: 'subjectCode', label: 'รหัสวิชา (เช่น ว33205)', type: 'text', maxLength: '20' },
      { key: 'title', label: 'ชื่อรายวิชา', type: 'text', maxLength: '120' },
      { key: 'term', label: 'ภาคเรียน (1–3)', type: 'number' },
      { key: 'academicYear', label: 'ปีการศึกษา (พ.ศ.)', type: 'number' },
      { key: 'semesterMax', label: 'คะแนนเต็มตลอดภาคเรียน', type: 'number', step: 'any' },
    ];
    for (const f of fields) {
      grid.append(
        buildField({
          id: `${prefix}-${f.key}`,
          label: f.label,
          value: form[f.key],
          type: f.type,
          maxLength: f.maxLength,
          step: f.step,
          error: errors[f.key],
          onInput: (value) => {
            form[f.key] = value;
          },
        })
      );
    }
    return grid;
  }

  function buildBanner() {
    if (!state.banner) return null;
    const tone =
      state.banner.type === 'error'
        ? 'app-alert--error'
        : state.banner.type === 'warning'
          ? 'app-alert--warning'
          : 'app-alert--success';
    const bannerEl = createEl('div', {
      className: `app-alert ${tone} mt-3 mb-0`,
      text: state.banner.message,
      attrs: { role: state.banner.type === 'error' ? 'alert' : 'status', 'data-settings-banner': state.banner.type },
    });
    if (state.banner.outcome) {
      bannerEl.append(
        createEl('span', { className: 'd-block small mt-1', text: state.banner.outcome, attrs: { 'data-role': 'progress-outcome' } })
      );
    }
    return bannerEl;
  }

  function buildPortalCard(overview) {
    const card = createEl('section', { className: 'app-card', attrs: { 'data-role': 'portal-card' } });
    card.append(createEl('h2', { className: 'app-section-title', text: '1. ระบบตรวจคะแนนของนักเรียนและชื่อโรงเรียน' }));

    const statusRow = createEl('div', { className: 'd-flex flex-wrap align-items-center gap-2 mb-2' });
    const badge = createEl('span', {
      className: `status-badge ${overview.portalEnabled ? 'status-badge--success' : 'status-badge--warning'}`,
      attrs: { 'data-portal-state': overview.portalEnabled ? 'on' : 'off' },
    });
    badge.append(
      createIcon(overview.portalEnabled ? 'circle-check' : 'triangle-exclamation'),
      document.createTextNode(overview.portalEnabled ? 'เปิดอยู่: นักเรียนตรวจคะแนนได้' : 'ปิดอยู่: นักเรียนยังตรวจคะแนนไม่ได้')
    );
    statusRow.append(badge);
    card.append(
      statusRow,
      createEl('p', {
        className: 'app-muted small mb-3',
        text: 'สวิตช์เดียวควบคุมทุกรายวิชา เมื่อเปิด นักเรียนเห็นคะแนนล่าสุดที่บันทึกแล้วทันที (ไม่มีขั้นตอนเผยแพร่แยก) แนะนำให้ปิดระหว่างบันทึกหรือตรวจทานคะแนนจำนวนมาก',
      })
    );
    const portalActions = createEl('div', { className: 'app-actions mt-0' });
    const toggleBtn = createEl('button', {
      className: overview.portalEnabled ? 'app-btn app-btn--secondary' : 'app-btn app-btn--primary',
      attrs: { type: 'button', 'data-action': 'toggle-portal', ...(state.busy ? { disabled: 'disabled' } : {}) },
    });
    toggleBtn.append(
      createIcon(overview.portalEnabled ? 'lock' : 'circle-check'),
      createEl('span', { text: overview.portalEnabled ? 'ปิดระบบตรวจคะแนน' : 'เปิดระบบตรวจคะแนน' })
    );
    toggleBtn.addEventListener('click', () => {
      state.showPortalDialog = true;
      render();
    });
    portalActions.append(toggleBtn);
    card.append(portalActions);

    if (state.showPortalDialog) {
      const turningOn = !overview.portalEnabled;
      const dlg = createEl('div', {
        className: 'app-confirm-dialog mt-3',
        attrs: { role: 'alertdialog', 'aria-label': 'ยืนยันการเปลี่ยนสถานะระบบตรวจคะแนน' },
      });
      dlg.append(
        createEl('p', {
          className: 'fw-semibold mb-2',
          text: turningOn
            ? 'ยืนยันเปิดระบบตรวจคะแนน? นักเรียนทุกรายวิชาจะเห็นคะแนนล่าสุดที่บันทึกไว้ทันที'
            : 'ยืนยันปิดระบบตรวจคะแนน? นักเรียนจะค้นหาคะแนนไม่ได้จนกว่าจะเปิดอีกครั้ง',
        })
      );
      const dlgActions = createEl('div', { className: 'app-actions mt-2' });
      const confirmBtn = createEl('button', {
        className: turningOn ? 'app-btn app-btn--primary' : 'app-btn app-btn--danger',
        text: turningOn ? 'ยืนยันเปิดระบบ' : 'ยืนยันปิดระบบ',
        attrs: { type: 'button', 'data-action': 'confirm-portal' },
      });
      confirmBtn.addEventListener('click', () => handleSetPortal(turningOn));
      const cancelBtn = createEl('button', { className: 'app-btn app-btn--secondary', text: 'ยกเลิก', attrs: { type: 'button' } });
      cancelBtn.addEventListener('click', () => {
        state.showPortalDialog = false;
        render();
      });
      dlgActions.append(confirmBtn, cancelBtn);
      dlg.append(dlgActions);
      card.append(dlg);
    }

    const schoolForm = createEl('form', { className: 'mt-4', attrs: { 'data-form': 'school-name' } });
    schoolForm.addEventListener('submit', (event) => {
      event.preventDefault();
      handleSaveSchoolName();
    });
    schoolForm.append(
      buildField({
        id: 'settings-school-name',
        label: 'ชื่อโรงเรียน (แสดงที่หัวเว็บและหน้าตรวจคะแนน)',
        value: state.schoolNameDraft,
        maxLength: '120',
        onInput: (value) => {
          state.schoolNameDraft = value;
        },
      })
    );
    const schoolActions = createEl('div', { className: 'app-actions' });
    const saveSchool = createEl('button', {
      className: 'app-btn app-btn--secondary',
      attrs: { type: 'submit', 'data-action': 'save-school-name', ...(state.busy ? { disabled: 'disabled' } : {}) },
    });
    saveSchool.append(createIcon('floppy-disk'), createEl('span', { text: 'บันทึกชื่อโรงเรียน' }));
    schoolActions.append(saveSchool);
    schoolForm.append(schoolActions);
    card.append(schoolForm);
    return card;
  }

  function buildCoursesCard(overview) {
    const card = createEl('section', { className: 'app-card', attrs: { 'data-role': 'courses-card' } });
    card.append(
      createEl('h2', { className: 'app-section-title', text: '2. รายวิชาทั้งหมด' }),
      createEl('p', {
        className: 'app-muted small mb-3',
        text: `ครูหนึ่งคนสอนได้หลายรายวิชา แต่ละรายวิชามีนักเรียนของตนเอง (นักเรียนทั้งระบบ ${overview.totals.students} คน · ห้องเรียน ${overview.totals.classrooms} ห้อง) รหัสวิชาซ้ำได้ในภาคเรียนต่างกัน`,
      })
    );

    if (overview.courses.length > 0) {
      const wrap = createEl('div', { className: 'table-scroll-x mb-3' });
      const table = createEl('table', { className: 'app-table', attrs: { 'data-role': 'course-table' } });
      const head = createEl('thead');
      const headRow = createEl('tr');
      for (const h of ['รหัสวิชา', 'ชื่อรายวิชา', 'ภาคเรียน', 'นักเรียน', 'รายการประเมิน', 'สถานะ', '']) {
        headRow.append(createEl('th', { text: h, attrs: { scope: 'col' } }));
      }
      head.append(headRow);
      table.append(head);
      const body = createEl('tbody');
      for (const course of overview.courses) {
        const isCurrent = course.id === activeCourseId;
        const tr = createEl('tr', { attrs: isCurrent ? { 'aria-current': 'true' } : {} });
        tr.append(
          createEl('td', { className: 'app-num fw-semibold', text: course.subjectCode }),
          createEl('td', { text: course.title }),
          createEl('td', { className: 'app-num', text: `${course.term}/${course.academicYear}` }),
          createEl('td', { className: 'text-end app-num', text: String(course.activeStudents) }),
          createEl('td', { className: 'text-end app-num', text: String(course.assessmentCount) }),
          createEl('td', { text: course.status === 'archived' ? 'ปิดรายวิชา' : 'เปิดใช้งาน' })
        );
        const actionCell = createEl('td');
        if (isCurrent) {
          actionCell.append(createEl('span', { className: 'status-badge status-badge--info', text: 'กำลังจัดการ' }));
        } else {
          const pick = createEl('button', {
            className: 'app-btn app-btn--secondary app-btn--sm',
            text: 'จัดการรายวิชานี้',
            attrs: { type: 'button', 'data-select-course': course.id, ...(state.busy ? { disabled: 'disabled' } : {}) },
          });
          pick.addEventListener('click', () => authService.selectCourse?.(course.id));
          actionCell.append(pick);
        }
        tr.append(actionCell);
        body.append(tr);
      }
      table.append(body);
      wrap.append(table);
      card.append(wrap);
    } else {
      card.append(
        createEl('div', {
          className: 'app-alert app-alert--warning mb-3',
          text: 'ยังไม่มีรายวิชาในระบบ กรุณาสร้างรายวิชาแรกด้านล่าง',
          attrs: { role: 'status' },
        })
      );
    }

    const draft = state.newCourse;
    const panel = createEl('form', { className: 'export-preset-panel', attrs: { 'data-form': 'new-course' } });
    panel.addEventListener('submit', (event) => {
      event.preventDefault();
      handleCreateCourse();
    });
    panel.append(createEl('h3', { className: 'h6 mb-2', text: 'เพิ่มรายวิชาใหม่' }));

    if (overview.courses.length > 0) {
      const modeGroup = createEl('div', {
        className: 'export-radio-group mb-3',
        attrs: { role: 'radiogroup', 'aria-label': 'วิธีสร้างรายวิชา' },
      });
      for (const [value, title, desc] of [
        ['blank', 'รายวิชาว่าง', 'เริ่มจากโครงสร้างว่าง แล้วตั้งค่าบทเรียนและเกณฑ์เอง'],
        ['clone', 'คัดลอกโครงสร้างจากรายวิชาเดิม', 'คัดลอกบทเรียน รายการประเมิน และเกณฑ์ตัดเกรด (ไม่คัดลอกนักเรียนและคะแนน)'],
      ]) {
        const label = createEl('label', {
          className: `export-radio-card ${draft.mode === value ? 'export-radio-card--active' : ''}`,
        });
        const input = createEl('input', {
          attrs: { type: 'radio', name: 'new-course-mode', value, ...(draft.mode === value ? { checked: 'checked' } : {}) },
        });
        input.addEventListener('change', () => {
          if (input.checked) {
            draft.mode = value;
            if (value === 'clone') {
              const source = overview.courses.find((course) => course.id === draft.sourceCourseId);
              if (source && !draft.form.subjectCode && !draft.form.title) {
                draft.form = emptyCourseForm({ ...source, academicYear: '', status: 'active' });
              }
            }
            render();
          }
        });
        const text = createEl('span', { className: 'export-radio-text' });
        text.append(
          createEl('strong', { className: 'd-block', text: title }),
          createEl('span', { className: 'app-muted small d-block', text: desc })
        );
        label.append(input, text);
        modeGroup.append(label);
      }
      panel.append(modeGroup);

      if (draft.mode === 'clone') {
        const sourceField = createEl('div', { className: 'app-field mb-3' });
        sourceField.append(
          createEl('label', { className: 'app-label', text: 'รายวิชาต้นแบบ', attrs: { for: 'new-course-source' } })
        );
        const select = createEl('select', { className: 'form-select app-input', attrs: { id: 'new-course-source' } });
        for (const course of overview.courses) {
          select.append(
            createEl('option', {
              text: `${course.subjectCode} ${course.title} (${course.term}/${course.academicYear})`,
              attrs: { value: course.id, ...(course.id === draft.sourceCourseId ? { selected: 'selected' } : {}) },
            })
          );
        }
        select.addEventListener('change', () => {
          draft.sourceCourseId = select.value;
        });
        sourceField.append(select);
        panel.append(sourceField);
      }
    }

    panel.append(buildCourseFields('new-course', draft.form, draft.errors));
    const actions = createEl('div', { className: 'app-actions' });
    const createBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      attrs: { type: 'submit', 'data-action': 'create-course', ...(state.busy ? { disabled: 'disabled' } : {}) },
    });
    createBtn.append(
      createIcon('plus'),
      createEl('span', { text: draft.mode === 'clone' ? 'สร้างรายวิชาจากต้นแบบ' : 'สร้างรายวิชา' })
    );
    actions.append(createBtn);
    panel.append(actions);
    card.append(panel);
    return card;
  }

  function buildMetadataCard(data) {
    const card = createEl('section', { className: 'app-card', attrs: { 'data-role': 'course-metadata-card' } });
    card.append(
      createEl('h2', { className: 'app-section-title', text: `3. ข้อมูลรายวิชาที่กำลังจัดการ: ${data.course.subjectCode} ${data.course.title}` }),
      createEl('p', {
        className: 'app-muted small mb-3',
        text: `คะแนนตามแผน ${formatScoreDisplay(data.planSummary.plannedTotal)} / ${formatScoreDisplay(data.course.semesterMax)} · รหัสอ้างอิงรายวิชา ${data.course.id}`,
      })
    );
    const form = createEl('form', { attrs: { 'data-form': 'course-metadata' } });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      handleSaveCourseMetadata();
    });
    form.append(buildCourseFields('course', state.form, state.formErrors));

    const statusGroup = createEl('div', { className: 'app-field mt-3' });
    statusGroup.append(createEl('label', { className: 'app-label', text: 'สถานะรายวิชา', attrs: { for: 'course-status' } }));
    const statusSel = createEl('select', { className: 'form-select app-input', attrs: { id: 'course-status' } });
    for (const [val, txt] of [
      ['active', 'เปิดใช้งาน (นักเรียนเห็นคะแนนรายวิชานี้)'],
      ['archived', 'ปิดรายวิชา (เช่น จบภาคเรียนแล้ว นักเรียนไม่เห็นรายวิชานี้)'],
    ]) {
      statusSel.append(
        createEl('option', { text: txt, attrs: { value: val, ...(state.form.status === val ? { selected: 'selected' } : {}) } })
      );
    }
    statusSel.addEventListener('change', () => {
      state.form.status = statusSel.value;
    });
    statusGroup.append(statusSel);
    form.append(statusGroup);

    const actions = createEl('div', { className: 'app-actions' });
    const saveBtn = createEl('button', {
      className: 'app-btn app-btn--luxury',
      attrs: { type: 'submit', 'data-action': 'save-course-settings', ...(state.busy ? { disabled: 'disabled' } : {}) },
    });
    saveBtn.append(createIcon('floppy-disk'), createEl('span', { text: state.busy ? 'กำลังบันทึก...' : 'บันทึกข้อมูลรายวิชา' }));
    actions.append(saveBtn);
    form.append(actions);
    card.append(form);
    return card;
  }

  function buildBackupCard() {
    const card = createEl('section', { className: 'app-card', attrs: { 'data-role': 'backup-card' } });
    card.append(
      createEl('h2', { className: 'app-section-title', text: '4. สำรองข้อมูลทุกรายวิชา (JSON)' }),
      createEl('p', {
        className: 'app-muted small mb-3',
        text: 'ไฟล์สำรองครอบคลุมทุกรายวิชา ห้องเรียน นักเรียน โครงสร้าง คะแนน เกณฑ์ตัดเกรด และ Preset ส่งออก พร้อม SHA-256 Checksum ไม่มีรหัสผ่านหรือโทเค็น (ไม่รวมประวัติการใช้งาน) ควรสำรองก่อนแก้ไขข้อมูลจำนวนมากทุกครั้ง',
      })
    );
    const actions = createEl('div', { className: 'app-actions mt-0' });
    const fullBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      attrs: { type: 'button', 'data-action': 'export-full-backup', ...(state.busy ? { disabled: 'disabled' } : {}) },
    });
    fullBtn.append(createIcon('database'), createEl('span', { text: 'ดาวน์โหลดไฟล์สำรองข้อมูล (.json)' }));
    fullBtn.addEventListener('click', () => handleExportBackup());
    actions.append(fullBtn);
    card.append(actions);
    if (busyOp === 'backup') {
      const bar = progress.bar(OP_SCOPE, { label: 'กำลังสร้างไฟล์สำรองข้อมูล...' });
      bar.classList.add('mt-3');
      card.append(bar);
    }
    return card;
  }

  function buildRestoreCard() {
    const card = createEl('section', { className: 'app-card', attrs: { 'data-role': 'restore-card' } });
    card.append(
      createEl('h2', { className: 'app-section-title', text: '5. กู้คืนข้อมูลจากไฟล์สำรอง (ตรวจสอบก่อน · ยืนยันหลายขั้น)' }),
      createEl('div', {
        className: 'app-notice mb-3',
        text: 'การกู้คืนจะแทนที่ข้อมูลทุกรายวิชาด้วยข้อมูลในไฟล์ (ประวัติการใช้งานยังอยู่) ระบบตรวจรูปแบบ Checksum และความสอดคล้องของทุกแถวที่เซิร์ฟเวอร์ก่อนเสมอ หลังกู้คืน ระบบตรวจคะแนนจะถูกปิดและการยืนยันเกรดจะถูกล้าง กรุณาดาวน์โหลดไฟล์สำรองปัจจุบันเก็บไว้ก่อนทุกครั้ง',
      })
    );

    const fileField = createEl('div', { className: 'app-field mb-3' });
    const fileInput = createEl('input', {
      className: 'form-control app-input',
      attrs: { id: 'restore-file-input', type: 'file', accept: '.json,application/json', 'data-restore-file-input': 'true',
        ...(state.busy ? { disabled: 'disabled' } : {}) },
    });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      if (file) handleFileSelected(file);
    });
    fileField.append(
      createEl('label', { className: 'app-label', text: 'เลือกไฟล์สำรองข้อมูล (.json) เพื่อตรวจสอบ', attrs: { for: 'restore-file-input' } }),
      fileInput
    );
    card.append(fileField);

    if (state.parseError) {
      card.append(createEl('div', { className: 'app-alert app-alert--error mb-3', text: state.parseError, attrs: { role: 'alert' } }));
    }

    if (state.preview) {
      const { summary } = state.preview;
      const restoreState = getRestoreActionState({
        preview: state.preview,
        confirmPreBackupDone: state.confirmPreBackupDone,
        busy: state.busy,
      });
      const box = createEl('div', { className: 'export-preset-panel', attrs: { 'data-restore-dryrun': 'true' } });
      box.append(
        createEl('h3', {
          className: 'h6 mb-2',
          text: `ผลตรวจไฟล์: ${state.uploadedFilename} (ผ่านการตรวจสอบ พร้อมกู้คืน)`,
        })
      );
      if (summary?.schoolName) {
        box.append(createEl('p', { className: 'app-muted small mb-2', text: `ชื่อโรงเรียนในไฟล์: ${summary.schoolName}` }));
      }
      const wrap = createEl('div', { className: 'table-scroll-x mb-3' });
      const table = createEl('table', { className: 'app-table' });
      const head = createEl('thead');
      const headRow = createEl('tr');
      for (const h of ['ข้อมูล', 'จำนวนในไฟล์', 'จำนวนปัจจุบัน']) {
        headRow.append(createEl('th', { text: h, attrs: { scope: 'col' } }));
      }
      head.append(headRow);
      table.append(head);
      const current = state.overview;
      const currentCounts = {
        courses: current?.courses.length ?? '—',
        students: current?.totals.students ?? '—',
        classrooms: current?.totals.classrooms ?? '—',
      };
      const body = createEl('tbody');
      for (const [key, label] of COUNT_ROWS) {
        const tr = createEl('tr');
        tr.append(
          createEl('td', { text: label }),
          createEl('td', { className: 'text-end app-num', text: String(summary?.[key] ?? 0) }),
          createEl('td', { className: 'text-end app-num', text: String(currentCounts[key] ?? '—') })
        );
        body.append(tr);
      }
      table.append(body);
      wrap.append(table);
      box.append(wrap);

      const checkLabel = createEl('label', { className: 'publish-check-item mb-3' });
      const checkbox = createEl('input', {
        attrs: { type: 'checkbox', 'data-confirm-pre-backup': 'true', ...(state.confirmPreBackupDone ? { checked: 'checked' } : {}) },
      });
      checkbox.addEventListener('change', () => {
        state.confirmPreBackupDone = checkbox.checked;
        render();
      });
      checkLabel.append(checkbox, createEl('span', { text: 'ยืนยันว่าได้ดาวน์โหลดไฟล์สำรองข้อมูลปัจจุบันเก็บไว้แล้ว' }));
      box.append(checkLabel);

      const execActions = createEl('div', { className: 'app-actions mt-0' });
      const execBtn = createEl('button', {
        className: 'app-btn app-btn--danger',
        text: 'กู้คืนข้อมูลจากไฟล์นี้',
        attrs: {
          type: 'button',
          'data-action': 'request-execute-restore',
          ...(!restoreState.canExecuteRestore ? { disabled: 'disabled' } : {}),
        },
      });
      execBtn.addEventListener('click', () => {
        state.showRestoreDialog = true;
        render();
      });
      execActions.append(execBtn);
      box.append(execActions);

      if (state.showRestoreDialog) {
        const dlg = createEl('div', {
          className: 'app-confirm-dialog mt-3',
          attrs: { role: 'alertdialog', 'aria-label': 'ยืนยันการกู้คืนข้อมูล' },
        });
        dlg.append(
          createEl('p', {
            className: 'fw-semibold mb-2',
            text: 'ยืนยันการกู้คืนข้อมูล? ข้อมูลทุกรายวิชาในระบบจะถูกแทนที่ด้วยข้อมูลในไฟล์ และย้อนกลับไม่ได้ (ยกเว้นกู้คืนจากไฟล์สำรองอื่น)',
          })
        );
        const dlgActions = createEl('div', { className: 'app-actions mt-2' });
        const confirmBtn = createEl('button', {
          className: 'app-btn app-btn--danger',
          text: 'ยืนยันเริ่มกู้คืนข้อมูล',
          attrs: { type: 'button', 'data-action': 'confirm-execute-restore' },
        });
        confirmBtn.addEventListener('click', () => handleConfirmExecuteRestore());
        const cancelBtn = createEl('button', { className: 'app-btn app-btn--secondary', text: 'ยกเลิก', attrs: { type: 'button' } });
        cancelBtn.addEventListener('click', () => {
          state.showRestoreDialog = false;
          render();
        });
        dlgActions.append(confirmBtn, cancelBtn);
        dlg.append(dlgActions);
        box.append(dlg);
      }
      card.append(box);
    }

    if (busyOp === 'restore') {
      const bar = progress.bar(OP_SCOPE, { label: 'กำลังตรวจสอบหรือกู้คืนข้อมูล...' });
      bar.classList.add('mt-3');
      card.append(bar);
    }
    return card;
  }

  function render() {
    if (!rootContainer || !mounted) return;
    const wrapper = createEl('div', { className: 'app-page-stack' });

    if (state.loading && !state.overview) {
      const loadCard = createEl('section', { className: 'app-card kt-content-loading-host', text: LOAD_LABEL });
      loadCard.append(progress.overlay(LOAD_SCOPE, { label: LOAD_LABEL }));
      wrapper.append(loadCard);
      rootContainer.replaceChildren(wrapper);
      return;
    }

    if (state.loadError && !state.overview) {
      const errCard = createEl('section', { className: 'app-card' });
      errCard.append(
        createEl('h1', { className: 'app-page-title', text: 'ตั้งค่ารายวิชาและสำรองข้อมูล', attrs: { id: 'page-heading' } }),
        createEl('div', { className: 'app-alert app-alert--error mb-3', text: state.loadError, attrs: { role: 'alert' } })
      );
      const retryBtn = createEl('button', { className: 'app-btn app-btn--primary', text: 'ลองโหลดใหม่', attrs: { type: 'button' } });
      retryBtn.addEventListener('click', () => loadSettings());
      errCard.append(retryBtn);
      wrapper.append(errCard);
      rootContainer.replaceChildren(wrapper);
      return;
    }

    const overview = state.overview;
    if (!overview) {
      rootContainer.replaceChildren(wrapper);
      return;
    }

    const headCard = createEl('section', { className: 'app-card' });
    const eyebrow = createEl('span', { className: 'kt-eyebrow teacher-page-eyebrow' });
    eyebrow.append(createIcon('gear', { className: 'teacher-page-eyebrow-icon' }), document.createTextNode('SETTINGS'));
    headCard.append(
      eyebrow,
      createEl('h1', { className: 'app-page-title mb-1', text: 'ตั้งค่าระบบ รายวิชา สำรอง และกู้คืนข้อมูล', attrs: { id: 'page-heading' } }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: `${overview.courses.length} รายวิชา · ระบบตรวจคะแนน${overview.portalEnabled ? 'เปิด' : 'ปิด'}อยู่ · เวอร์ชันข้อมูล ${overview.revision}`,
      })
    );
    const banner = buildBanner();
    if (banner) headCard.append(banner);
    if (state.loading) {
      const refreshBar = progress.bar(LOAD_SCOPE, { label: LOAD_LABEL });
      refreshBar.classList.add('mt-3');
      headCard.append(refreshBar);
    }
    wrapper.append(headCard, buildPortalCard(overview), buildCoursesCard(overview));
    if (state.settings) {
      wrapper.append(buildMetadataCard(state.settings));
    }
    wrapper.append(buildBackupCard(), buildRestoreCard());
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
      if (nextCourseId !== activeCourseId || nextUid !== activeTeacherUid || !state.overview) {
        activeCourseId = nextCourseId;
        activeTeacherUid = nextUid;
        state = createInitialState();
        loadSettings();
      } else {
        render();
      }
      return rootContainer;
    },
    unmount() {
      mounted = false;
      progress.detach();
    },
  };
}
