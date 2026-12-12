import { buildCourseReport } from '../utils/report-analytics.js';
import {
  createDefaultBackupService,
  mapBackupServiceError,
} from '../services/backup-service.js';
import { formatScoreDisplay } from '../utils/score-calculator.js';
import { createChartTheme } from '../components/chart-theme.js';
import { createIcon } from '../components/icons.js';
import { THEME_CHANGE_EVENT } from '../components/theme.js';
import { createPageProgress } from '../components/teacher-progress.js';

let chartJsPromise = null;

function loadDefaultChartJs() {
  if (!chartJsPromise) {
    chartJsPromise = import('chart.js')
      .then((mod) => {
        mod.Chart.register(
          mod.BarController,
          mod.BarElement,
          mod.CategoryScale,
          mod.LinearScale,
          mod.Tooltip,
          mod.Legend
        );
        return mod.Chart;
      })
      .catch((err) => {
        chartJsPromise = null;
        throw err;
      });
  }
  return chartJsPromise;
}

const AUDIT_ACTION_LABELS = Object.freeze({
  create_classroom: 'สร้างห้องเรียน',
  update_classroom: 'แก้ไขห้องเรียน',
  archive_classroom: 'ปิดใช้งานห้องเรียน',
  reactivate_classroom: 'เปิดใช้งานห้องเรียนอีกครั้ง',
  create_student: 'เพิ่มนักเรียน',
  update_student: 'แก้ไขข้อมูลนักเรียน',
  move_student_classroom: 'ย้ายห้องเรียนนักเรียน',
  archive_student: 'ปิดใช้งานนักเรียน',
  reactivate_student: 'เปิดใช้งานนักเรียนอีกครั้ง',
  import_students: 'นำเข้าทะเบียนนักเรียน',
  approve_binding: 'อนุมัติผูกบัญชีนักเรียน',
  reject_binding: 'ปฏิเสธคำขอผูกบัญชี',
  revoke_binding: 'ถอนสิทธิ์บัญชีนักเรียน',
  rebind_student: 'เปลี่ยนบัญชีที่ผูกใหม่',
  update_semester_max: 'ปรับคะแนนเต็มตลอดภาคเรียน',
  create_chapter: 'สร้างบทเรียน',
  update_chapter: 'แก้ไขบทเรียน',
  archive_chapter: 'ปิดใช้งานบทเรียน',
  reactivate_chapter: 'เปิดใช้งานบทเรียนอีกครั้ง',
  create_assessment: 'สร้างรายการประเมิน',
  update_assessment: 'แก้ไขรายการประเมิน',
  migrate_assessment_scale: 'ปรับเกณฑ์คะแนนรายการประเมิน',
  archive_assessment: 'ปิดใช้งานรายการประเมิน',
  reactivate_assessment: 'เปิดใช้งานรายการประเมินอีกครั้ง',
  save_grading_policy: 'บันทึกเกณฑ์การให้เกรด',
  confirm_grading_policy: 'ยืนยันเกณฑ์การให้เกรด',
  save_draft: 'บันทึกคะแนนร่าง',
  save_score_drafts: 'บันทึกคะแนนร่าง',
  publish_structure: 'เผยแพร่โครงสร้างคะแนน',
  publish_scores: 'เผยแพร่คะแนนนักเรียน',
  unpublish_scores: 'ถอนการเผยแพร่คะแนน',
  prune_published_structure: 'ปรับปรุงโครงสร้างที่เผยแพร่',
  export_scores: 'ส่งออกไฟล์คะแนน',
  save_export_preset: 'บันทึก Preset ส่งออก',
  delete_export_preset: 'ลบ Preset ส่งออก',
  update_course_settings: 'แก้ไขการตั้งค่ารายวิชา',
  export_backup: 'สำรองข้อมูลรายวิชา (JSON)',
  export_structure_template: 'ส่งออกแม่แบบโครงสร้าง (Clone)',
  restore_course_backup: 'กู้คืนข้อมูลจากไฟล์สำรอง',
  'settings.save': 'บันทึกชื่อโรงเรียน',
  'portal.set': 'เปิด/ปิดระบบตรวจคะแนน',
  'records.save': 'บันทึกข้อมูล (รายวิชา ห้อง นักเรียน โครงสร้าง เกณฑ์ หรือ Preset)',
  'records.delete': 'ลบ Preset ส่งออก',
  'roster.import': 'นำเข้าหรือเพิ่มนักเรียนเข้ารายวิชา',
  'enrollments.set': 'เปลี่ยนการลงทะเบียนรายวิชาของนักเรียน',
  'scores.save': 'บันทึกคะแนน',
  'grades.confirm': 'ยืนยันหรือยกเลิกการยืนยันเกรด',
  'assessments.scale': 'ปรับคะแนนเต็มรายการประเมินที่มีคะแนนแล้ว',
  'course.clone': 'สร้างรายวิชาจากต้นแบบ',
  'backup.restore': 'กู้คืนข้อมูลจากไฟล์สำรอง',
});

export function formatAuditActionLabel(action) {
  if (typeof action !== 'string' || action.trim() === '') {
    return '—';
  }
  return AUDIT_ACTION_LABELS[action.trim()] || action.trim();
}

export function filterAuditItems(items = [], actionFilter = 'all') {
  if (!actionFilter || actionFilter === 'all') {
    return [...(items || [])];
  }
  return (items || []).filter((item) => item?.action === actionFilter);
}

function formatThaiDateTime(ts) {
  if (!ts) return '—';
  const date = typeof ts?.toDate === 'function' ? ts.toDate() : new Date(ts);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat('th-TH', {
      timeZone: 'Asia/Bangkok',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return date.toISOString();
  }
}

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

const LOAD_SCOPE = 'reports:load';
const LOAD_LABEL = 'กำลังโหลดข้อมูลรายงานสถิติ...';
const SOURCE_SCOPE = 'reports:source';
const SOURCE_LABEL = 'กำลังโหลดคะแนนของแหล่งข้อมูลที่เลือก...';

export function createReportsPageController({
  authService,
  serviceFactory = createDefaultBackupService,
  loadChartJs = loadDefaultChartJs,
  progressController = null,
}) {
  const progress = createPageProgress({ controller: progressController, zone: 'T' });
  let rootContainer = null;
  let shellEl = null;
  let tabButtons = null;
  let errorHost = null;
  let bodyHost = null;
  let mounted = false;
  let activeCourseId = null;
  let activeTeacherUid = null;
  let loadToken = 0;
  let chartInstances = [];
  let chartMount = null;

  let state = createInitialState();

  function createInitialState() {
    return {
      activeTab: 'stats', // 'stats' | 'audit'
      loading: false,
      switchingSource: false,
      loadError: null,
      workspace: null,
      source: 'draft',
      selectedClassroomIds: new Set(),
      showCharts: false,
      chartLoading: false,
      chartError: null,
      auditLoading: false,
      auditError: null,
      auditLoaded: false,
      auditItems: [],
      auditHasMore: false,
      auditNextCursor: null,
      auditActionFilter: 'all',
    };
  }

  function destroyCharts() {
    for (const ch of chartInstances) {
      try {
        ch.destroy();
      } catch {}
    }
    chartInstances = [];
  }

  function resetAllState() {
    loadToken += 1;
    destroyCharts();
    activeCourseId = null;
    activeTeacherUid = null;
    shellEl = null;
    tabButtons = null;
    errorHost = null;
    bodyHost = null;
    state = createInitialState();
    if (rootContainer) {
      rootContainer.replaceChildren();
    }
  }

  // UI04-05: redraw open charts in the new day/night colors (chart-theme reads tokens at draw time).
  function handleThemeChange() {
    if (!mounted || !state.showCharts || !chartMount?.host.isConnected) return;
    mountChartsInto(chartMount.host, chartMount.report);
  }

  authService.registerCleanup(() => {
    mounted = false;
    progress.detach();
    globalThis.document?.removeEventListener(THEME_CHANGE_EVENT, handleThemeChange);
    resetAllState();
  });

  function getService() {
    return serviceFactory({ courseId: activeCourseId, teacherUid: activeTeacherUid });
  }

  async function loadWorkspace() {
    if (!activeCourseId || !activeTeacherUid) return;
    const token = ++loadToken;
    state.loading = true;
    state.loadError = null;
    const op = progress.begin(LOAD_SCOPE, { label: LOAD_LABEL });
    render();
    try {
      const ws = await getService().loadReportWorkspace({ source: state.source, onProgress: op.onProgress });
      op.succeed();
      if (token !== loadToken || !mounted) return;
      state.workspace = ws;
      if (state.selectedClassroomIds.size === 0 && ws.classrooms.length > 0) {
        state.selectedClassroomIds = new Set(ws.classrooms.map((r) => r.id));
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

  async function handleSourceChange(nextSource) {
    if (!state.workspace || state.switchingSource || nextSource === state.source) return;
    const token = ++loadToken;
    state.source = nextSource;
    const needsFetch =
      (nextSource === 'draft' && state.workspace.draftsByStudentId === null) ||
      (nextSource === 'published' && state.workspace.publishedByStudentId === null);

    if (!needsFetch) {
      render();
      return;
    }
    state.switchingSource = true;
    const op = progress.begin(SOURCE_SCOPE, { label: SOURCE_LABEL });
    render();
    try {
      const data = await getService().loadReportScoreSource(nextSource, { onProgress: op.onProgress });
      op.succeed();
      if (token !== loadToken || !mounted) return;
      if (nextSource === 'draft') {
        state.workspace.draftsByStudentId = data.draftsByStudentId;
      } else {
        state.workspace.publishedStructure = data.publishedStructure;
        state.workspace.publishedByStudentId = data.publishedByStudentId;
      }
    } catch (err) {
      op.fail(err);
      if (token !== loadToken || !mounted) return;
      state.loadError = mapBackupServiceError(err).message;
    } finally {
      if (token === loadToken) {
        state.switchingSource = false;
        if (mounted) render();
      }
    }
  }

  async function loadAuditPage({ reset = false } = {}) {
    if (!activeCourseId || !activeTeacherUid || state.auditLoading) return;
    state.auditLoading = true;
    state.auditError = null;
    if (reset) {
      state.auditItems = [];
      state.auditNextCursor = null;
      state.auditHasMore = false;
    }
    render();
    try {
      const page = await getService().listAuditLogs({
        pageSize: 25,
        cursor: reset ? null : state.auditNextCursor,
      });
      if (!mounted) return;
      state.auditItems = reset ? page.items : [...state.auditItems, ...page.items];
      state.auditHasMore = page.hasMore;
      state.auditNextCursor = page.nextCursor;
      state.auditLoaded = true;
    } catch (err) {
      if (!mounted) return;
      state.auditError = mapBackupServiceError(err).message;
    } finally {
      if (mounted) {
        state.auditLoading = false;
        render();
      }
    }
  }

  async function mountChartsInto(hostEl, report) {
    if (!hostEl || !state.showCharts) return;
    destroyCharts();
    chartMount = { host: hostEl, report };
    state.chartError = null;
    state.chartLoading = true;
    hostEl.replaceChildren(
      createEl('p', { className: 'app-muted small mb-0', text: 'กำลังโหลดกราฟ Chart.js...' })
    );
    try {
      const ChartCtor = await loadChartJs();
      if (!mounted || !state.showCharts) return;

      const grid = createEl('div', { className: 'report-charts-grid' });

      // Chart 1: Classroom Mean
      const c1Card = createEl('div', { className: 'report-chart-card' });
      c1Card.append(createEl('h3', { className: 'h6 mb-2', text: 'คะแนนเฉลี่ยรายห้อง (เฉพาะผู้ประเมินแล้ว)' }));
      const c1Wrap = createEl('div', { className: 'report-chart-wrap' });
      const c1Canvas = createEl('canvas', {
        attrs: {
          'data-report-chart': 'classroom-mean',
          role: 'img',
          'aria-label': 'กราฟแท่งคะแนนเฉลี่ยรายห้อง',
        },
      });
      c1Wrap.append(c1Canvas);
      c1Card.append(c1Wrap);
      grid.append(c1Card);

      // Chart 2: Status Breakdown
      const c2Card = createEl('div', { className: 'report-chart-card' });
      c2Card.append(createEl('h3', { className: 'h6 mb-2', text: 'จำนวนรายการคะแนนแยกตามสถานะ' }));
      const c2Wrap = createEl('div', { className: 'report-chart-wrap' });
      const c2Canvas = createEl('canvas', {
        attrs: {
          'data-report-chart': 'status-breakdown',
          role: 'img',
          'aria-label': 'กราฟแท่งจำนวนรายการคะแนนแยกตามสถานะ',
        },
      });
      c2Wrap.append(c2Canvas);
      c2Card.append(c2Wrap);
      grid.append(c2Card);

      hostEl.replaceChildren(grid);

      // Colors come from the active --kt-* theme tokens (spec §1.14).
      const chartTheme = createChartTheme();

      chartInstances.push(
        new ChartCtor(c1Canvas, {
          type: 'bar',
          data: {
            labels: report.charts.classroomMean.labels,
            datasets: [
              {
                label: 'คะแนนเฉลี่ย',
                data: report.charts.classroomMean.values.map((v) => (v === null ? 0 : v)),
                backgroundColor: chartTheme.primary.background,
                borderColor: chartTheme.primary.border,
                borderWidth: 1,
              },
            ],
          },
          options: chartTheme.barOptions(),
        })
      );

      chartInstances.push(
        new ChartCtor(c2Canvas, {
          type: 'bar',
          data: {
            labels: report.charts.statusBreakdown.labels,
            datasets: [
              {
                label: 'จำนวนช่องคะแนน',
                data: report.charts.statusBreakdown.values,
                backgroundColor: chartTheme.status.background,
                borderColor: chartTheme.status.border,
                borderWidth: 1,
              },
            ],
          },
          options: chartTheme.barOptions({ yTicks: { precision: 0 } }),
        })
      );
    } catch {
      if (!mounted) return;
      state.chartError = 'ไม่สามารถโหลดกราฟได้ในขณะนี้ สามารถดูข้อมูลครบถ้วนจากตารางด้านล่างได้';
      hostEl.replaceChildren(
        createEl('div', { className: 'app-alert app-alert--warning mb-0', text: state.chartError })
      );
    } finally {
      state.chartLoading = false;
    }
  }

  function renderStatsTab(wrapper) {
    const ws = state.workspace;
    if (!ws) return;

    const scoresMap =
      state.source === 'draft' ? (ws.draftsByStudentId || {}) : (ws.publishedByStudentId || {});
    const report = buildCourseReport({
      course: ws.course,
      classrooms: ws.classrooms,
      chapters: ws.chapters,
      assessments: ws.assessments,
      gradingPolicy: ws.gradingPolicy,
      publishedStructure: ws.publishedStructure,
      students: ws.students,
      scoresByStudentId: scoresMap,
      source: state.source,
      selectedClassroomIds: [...state.selectedClassroomIds],
    });

    // Filters Card
    const filterCard = createEl('section', { className: 'app-card' });
    filterCard.append(createEl('h2', { className: 'app-section-title', text: 'ตัวกรองรายงานสถิติ' }));

    const sourceRow = createEl('div', { className: 'export-inline-controls mb-3' });
    for (const [val, label] of [['draft', 'คะแนนล่าสุดที่บันทึกในระบบ']]) {
      const lbl = createEl('label', { className: 'publish-check-item' });
      const radio = createEl('input', {
        attrs: {
          type: 'radio',
          name: 'report-source',
          value: val,
          'data-report-source': val,
          ...(state.source === val ? { checked: 'checked' } : {}),
          ...(state.switchingSource ? { disabled: 'disabled' } : {}),
        },
      });
      radio.addEventListener('change', () => {
        if (radio.checked) handleSourceChange(val);
      });
      lbl.append(radio, createEl('span', { text: label }));
      sourceRow.append(lbl);
    }
    filterCard.append(sourceRow);
    if (state.switchingSource) {
      const sourceBar = progress.bar(SOURCE_SCOPE, { label: SOURCE_LABEL });
      sourceBar.classList.add('mb-3');
      filterCard.append(sourceBar);
    }

    const roomRow = createEl('div', { className: 'publish-checkbox-grid' });
    for (const room of ws.classrooms) {
      const lbl = createEl('label', { className: 'publish-check-item' });
      const cb = createEl('input', {
        attrs: {
          type: 'checkbox',
          'data-report-room': room.id,
          ...(state.selectedClassroomIds.has(room.id) ? { checked: 'checked' } : {}),
        },
      });
      cb.addEventListener('change', () => {
        if (cb.checked) state.selectedClassroomIds.add(room.id);
        else state.selectedClassroomIds.delete(room.id);
        render();
      });
      lbl.append(cb, createEl('span', { text: room.name }));
      roomRow.append(lbl);
    }
    filterCard.append(roomRow);
    wrapper.append(filterCard);

    // Overall summary & denominator note
    const summaryCard = createEl('section', { className: 'app-card' });
    summaryCard.append(
      createEl('h2', { className: 'app-section-title', text: 'ภาพรวมสถิติคะแนน' }),
      createEl('div', {
        className: 'app-notice mb-3',
        text: report.overall.denominatorNote,
        attrs: { 'data-report-denominator': 'true' },
      })
    );

    const statGrid = createEl('div', { className: 'dashboard-kpi-grid mb-3' });
    const statItems = [
      ['ประเมินแล้ว / ทั้งหมด', `${report.overall.assessedStudents} / ${report.overall.totalStudents} คน`],
      ['ค่าเฉลี่ยรวม', report.overall.mean !== null ? formatScoreDisplay(report.overall.mean) : '—'],
      ['มัธยฐาน', report.overall.median !== null ? formatScoreDisplay(report.overall.median) : '—'],
      [
        'ต่ำสุด – สูงสุด',
        report.overall.min !== null
          ? `${formatScoreDisplay(report.overall.min)} – ${formatScoreDisplay(report.overall.max)}`
          : '—',
      ],
    ];
    for (const [lbl, val] of statItems) {
      const box = createEl('div', { className: 'app-card dashboard-kpi-card' });
      box.append(
        createEl('span', { className: 'app-muted small fw-semibold', text: lbl }),
        createEl('div', { className: 'dashboard-kpi-value', text: val })
      );
      statGrid.append(box);
    }
    summaryCard.append(statGrid);

    // Lazy Chart.js toggle
    const chartToggleRow = createEl('div', { className: 'app-actions mt-0 mb-3' });
    const chartBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      attrs: { type: 'button', 'data-action': 'toggle-report-charts' },
    });
    chartBtn.append(
      createIcon('chart-column'),
      createEl('span', { text: state.showCharts ? 'ซ่อนกราฟประกอบ' : 'แสดงกราฟประกอบ (โหลด Chart.js)' })
    );
    chartBtn.addEventListener('click', () => {
      state.showCharts = !state.showCharts;
      if (!state.showCharts) destroyCharts();
      render();
    });
    chartToggleRow.append(chartBtn);
    summaryCard.append(chartToggleRow);

    if (state.showCharts) {
      const chartHost = createEl('div', { className: 'mb-3', attrs: { 'data-report-charts-host': 'true' } });
      summaryCard.append(chartHost);
      mountChartsInto(chartHost, report);
    }

    // Classroom Stats Table (primary/fallback)
    summaryCard.append(createEl('h3', { className: 'h6 mb-2', text: 'สถิติแยกรายห้องเรียน' }));
    const roomTableWrap = createEl('div', { className: 'table-scroll-x mb-4' });
    const roomTable = createEl('table', { className: 'app-table' });
    const rHead = createEl('thead');
    const rHeadRow = createEl('tr');
    for (const h of ['ห้องเรียน', 'ประเมินแล้ว / ทั้งหมด', 'เฉลี่ย', 'มัธยฐาน', 'ต่ำสุด', 'สูงสุด', 'ค้างส่ง (ช่อง)', 'ขาดสอบ (ช่อง)', 'ยกเว้น (ช่อง)']) {
      rHeadRow.append(createEl('th', { text: h, attrs: { scope: 'col' } }));
    }
    rHead.append(rHeadRow);
    roomTable.append(rHead);
    const rBody = createEl('tbody');
    if (report.classroomRows.length === 0) {
      const tr = createEl('tr');
      const td = createEl('td', { text: 'กรุณาเลือกอย่างน้อย 1 ห้องเรียน', attrs: { colspan: '9' } });
      tr.append(td);
      rBody.append(tr);
    } else {
      for (const row of report.classroomRows) {
        const tr = createEl('tr');
        tr.append(
          createEl('td', { text: row.classroomName }),
          createEl('td', { className: 'app-num', text: row.denominatorLabel }),
          createEl('td', { className: 'text-end app-num', text: row.mean !== null ? formatScoreDisplay(row.mean) : '—' }),
          createEl('td', { className: 'text-end app-num', text: row.median !== null ? formatScoreDisplay(row.median) : '—' }),
          createEl('td', { className: 'text-end app-num', text: row.min !== null ? formatScoreDisplay(row.min) : '—' }),
          createEl('td', { className: 'text-end app-num', text: row.max !== null ? formatScoreDisplay(row.max) : '—' }),
          createEl('td', { className: 'text-end app-num', text: String(row.missingCells) }),
          createEl('td', { className: 'text-end app-num', text: String(row.absentCells) }),
          createEl('td', { className: 'text-end app-num', text: String(row.exemptCells) })
        );
        rBody.append(tr);
      }
    }
    roomTable.append(rBody);
    roomTableWrap.append(roomTable);
    summaryCard.append(roomTableWrap);

    // Assessment Stats Table
    summaryCard.append(createEl('h3', { className: 'h6 mb-2', text: 'ความคืบหน้าและคะแนนเฉลี่ยรายรายการประเมิน' }));
    const asmtWrap = createEl('div', { className: 'table-scroll-x' });
    const asmtTable = createEl('table', { className: 'app-table' });
    const aHead = createEl('thead');
    const aHeadRow = createEl('tr');
    for (const h of ['รายการประเมิน', 'บทเรียน', 'ประเมินแล้ว / ทั้งหมด', 'เฉลี่ยดิบ', 'เฉลี่ยถ่วงน้ำหนัก', 'ค้างส่ง', 'ขาดสอบ', 'ยกเว้น']) {
      aHeadRow.append(createEl('th', { text: h, attrs: { scope: 'col' } }));
    }
    aHead.append(aHeadRow);
    asmtTable.append(aHead);
    const aBody = createEl('tbody');
    if (report.assessmentRows.length === 0) {
      const tr = createEl('tr');
      tr.append(createEl('td', { text: 'ยังไม่มีรายการประเมินในแหล่งข้อมูลที่เลือก', attrs: { colspan: '8' } }));
      aBody.append(tr);
    } else {
      for (const row of report.assessmentRows) {
        const tr = createEl('tr');
        tr.append(
          createEl('td', { text: `${row.title} (/${formatScoreDisplay(row.rawMax)})` }),
          createEl('td', { text: row.chapterTitle }),
          createEl('td', { className: 'app-num', text: row.denominatorLabel }),
          createEl('td', { className: 'text-end app-num', text: row.meanRaw !== null ? formatScoreDisplay(row.meanRaw) : '—' }),
          createEl('td', { className: 'text-end app-num', text: row.meanWeighted !== null ? formatScoreDisplay(row.meanWeighted) : '—' }),
          createEl('td', { className: 'text-end app-num', text: String(row.missingCount) }),
          createEl('td', { className: 'text-end app-num', text: String(row.absentCount) }),
          createEl('td', { className: 'text-end app-num', text: String(row.exemptCount) })
        );
        aBody.append(tr);
      }
    }
    asmtTable.append(aBody);
    asmtWrap.append(asmtTable);
    summaryCard.append(asmtWrap);
    wrapper.append(summaryCard);

    // Grade Distribution Card (FR-08 / T18 gated)
    const gradeCard = createEl('section', { className: 'app-card' });
    gradeCard.append(createEl('h2', { className: 'app-section-title', text: 'การกระจายระดับผลการเรียน (เกรดสุดท้าย)' }));
    if (!report.gradeSummary.allowed) {
      gradeCard.append(
        createEl('div', {
          className: 'app-alert app-alert--warning mb-0',
          text: report.gradeSummary.reason,
          attrs: { 'data-grade-locked': 'true' },
        })
      );
    } else {
      gradeCard.append(createEl('p', { className: 'app-muted small mb-2', text: report.gradeSummary.denominatorNote }));
      const gWrap = createEl('div', { className: 'table-scroll-x' });
      const gTable = createEl('table', { className: 'app-table' });
      const gHead = createEl('thead');
      const gRow = createEl('tr');
      for (const h of ['เกรด', 'คะแนนขั้นต่ำ', 'จำนวนนักเรียน (คน)', 'ร้อยละของผู้ประมวลผลเกรดได้']) {
        gRow.append(createEl('th', { text: h, attrs: { scope: 'col' } }));
      }
      gHead.append(gRow);
      gTable.append(gHead);
      const gBody = createEl('tbody');
      for (const band of report.gradeSummary.bands) {
        const tr = createEl('tr');
        tr.append(
          createEl('td', { className: 'app-num', text: band.grade }),
          createEl('td', { className: 'text-end app-num', text: formatScoreDisplay(band.minScore) }),
          createEl('td', { className: 'text-end app-num', text: String(band.count) }),
          createEl('td', { className: 'text-end app-num', text: band.percentOfEvaluated !== null ? `${band.percentOfEvaluated}%` : '—' })
        );
        gBody.append(tr);
      }
      gTable.append(gBody);
      gWrap.append(gTable);
      gradeCard.append(gWrap);
    }
    wrapper.append(gradeCard);
  }

  function renderAuditTab(wrapper) {
    const card = createEl('section', { className: 'app-card' });
    const head = createEl('div', { className: 'app-section-header mb-2' });
    head.append(createEl('h2', { className: 'app-section-title mb-0', text: 'ประวัติการใช้งานระบบ (Audit Log)' }));
    const refreshBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      attrs: { type: 'button', ...(state.auditLoading ? { disabled: 'disabled' } : {}) },
    });
    refreshBtn.append(
      createIcon('rotate-right'),
      createEl('span', { text: state.auditLoading ? 'กำลังโหลด...' : 'รีเฟรชประวัติ' })
    );
    refreshBtn.addEventListener('click', () => loadAuditPage({ reset: true }));
    head.append(refreshBtn);
    card.append(head);

    card.append(
      createEl('div', {
        className: 'app-notice mb-3',
        text: 'หมายเหตุ (FR-13 / D010): เซิร์ฟเวอร์บันทึกประวัติทุกครั้งที่ข้อมูลเปลี่ยน (ทุกรายวิชา) โดยเก็บเฉพาะประเภทการดำเนินการและเวลา ไม่มีชื่อนักเรียน คะแนน หรือรหัสผ่าน หน้านี้แสดง 100 รายการล่าสุด การดาวน์โหลดและส่งออกไฟล์ทำในเครื่องของครูจึงไม่อยู่ในประวัตินี้',
      })
    );

    if (state.auditError) {
      card.append(createEl('div', { className: 'app-alert app-alert--error mb-3', text: state.auditError, attrs: { role: 'alert' } }));
    }

    const actionsInList = [...new Set(state.auditItems.map((i) => i.action).filter(Boolean))];
    const filterRow = createEl('div', { className: 'export-inline-controls mb-3' });
    const filterSelect = createEl('select', {
      className: 'app-input',
      attrs: { 'aria-label': 'กรองประเภทเหตุการณ์', 'data-audit-filter': 'true' },
    });
    filterSelect.append(createEl('option', { text: 'ทุกประเภทเหตุการณ์', attrs: { value: 'all' } }));
    for (const act of actionsInList) {
      filterSelect.append(
        createEl('option', {
          text: formatAuditActionLabel(act),
          attrs: { value: act, ...(state.auditActionFilter === act ? { selected: 'selected' } : {}) },
        })
      );
    }
    filterSelect.addEventListener('change', () => {
      state.auditActionFilter = filterSelect.value;
      render();
    });
    filterRow.append(filterSelect);
    card.append(filterRow);

    const displayed = filterAuditItems(state.auditItems, state.auditActionFilter);
    const wrap = createEl('div', { className: 'table-scroll-x' });
    const table = createEl('table', { className: 'app-table', attrs: { 'data-audit-table': 'true' } });
    const thead = createEl('thead');
    const hRow = createEl('tr');
    for (const h of ['วัน-เวลา (Asia/Bangkok)', 'การดำเนินการ', 'ผลลัพธ์']) {
      hRow.append(createEl('th', { text: h, attrs: { scope: 'col' } }));
    }
    thead.append(hRow);
    table.append(thead);

    const tbody = createEl('tbody');
    const loadingNames = state.loading && !state.workspace;
    if (displayed.length === 0 || loadingNames) {
      const tr = createEl('tr');
      tr.append(
        createEl('td', {
          text: state.auditLoading || loadingNames ? 'กำลังโหลดประวัติการใช้งาน...' : 'ยังไม่มีรายการประวัติการใช้งาน',
          attrs: { colspan: '3' },
        })
      );
      tbody.append(tr);
    } else {
      for (const item of displayed) {
        const tr = createEl('tr');
        tr.append(
          createEl('td', { className: 'app-num', text: formatThaiDateTime(item.createdAt) }),
          createEl('td', { text: formatAuditActionLabel(item.action) }),
          createEl('td', { text: item.result === 'ok' ? 'สำเร็จ' : item.result || 'สำเร็จ' })
        );
        tbody.append(tr);
      }
    }
    table.append(tbody);
    wrap.append(table);
    card.append(wrap);

    if (state.auditHasMore) {
      const actions = createEl('div', { className: 'app-actions' });
      const moreBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: state.auditLoading ? 'กำลังโหลดเพิ่มเติม...' : 'โหลดประวัติเพิ่มเติม',
        attrs: { type: 'button', 'data-action': 'audit-load-more', ...(state.auditLoading ? { disabled: 'disabled' } : {}) },
      });
      moreBtn.addEventListener('click', () => loadAuditPage({ reset: false }));
      actions.append(moreBtn);
      card.append(actions);
    }

    wrapper.append(card);
  }

  function ensureShell() {
    if (shellEl && shellEl.parentNode === rootContainer) {
      return;
    }
    shellEl = createEl('div', { className: 'app-page-stack' });

    const headerCard = createEl('section', { className: 'app-card' });
    const topRow = createEl('div', { className: 'app-section-header mb-3' });
    const titleBox = createEl('div');
    const eyebrow = createEl('span', { className: 'kt-eyebrow teacher-page-eyebrow' });
    eyebrow.append(createIcon('chart-column', { className: 'teacher-page-eyebrow-icon' }), document.createTextNode('REPORTS & AUDIT'));
    titleBox.append(
      eyebrow,
      createEl('h1', { className: 'app-page-title mb-0', text: 'รายงานสถิติและประวัติการใช้งาน', attrs: { id: 'page-heading' } })
    );
    topRow.append(titleBox);
    headerCard.append(topRow);

    const tabs = createEl('div', { className: 'app-actions mt-0', attrs: { role: 'tablist', 'aria-label': 'หมวดหน้ารายงาน' } });
    tabButtons = new Map();
    for (const [tabId, label] of [
      ['stats', 'รายงานสถิติคะแนน'],
      ['audit', 'ประวัติการใช้งาน (Audit Log)'],
    ]) {
      const btn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: label,
        attrs: {
          type: 'button',
          role: 'tab',
          'aria-selected': 'false',
          'data-report-tab': tabId,
        },
      });
      btn.addEventListener('click', () => {
        state.activeTab = tabId;
        if (tabId === 'audit' && !state.auditLoaded) {
          loadAuditPage({ reset: true });
        } else {
          render();
        }
      });
      tabButtons.set(tabId, btn);
      tabs.append(btn);
    }
    headerCard.append(tabs);

    errorHost = createEl('div', { attrs: { hidden: 'hidden' } });
    headerCard.append(errorHost);

    bodyHost = createEl('div', { className: 'app-page-stack' });
    shellEl.append(headerCard, bodyHost);
    rootContainer.replaceChildren(shellEl);
  }

  function render() {
    if (!rootContainer || !mounted) return;
    destroyCharts();
    ensureShell();

    for (const [tabId, btn] of tabButtons.entries()) {
      const active = state.activeTab === tabId;
      btn.className = `app-btn ${active ? 'app-btn--primary' : 'app-btn--secondary'}`;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }

    if (state.loadError) {
      errorHost.hidden = false;
      errorHost.replaceChildren(
        createEl('div', { className: 'app-alert app-alert--error mt-3 mb-0', text: state.loadError, attrs: { role: 'alert' } })
      );
    } else {
      errorHost.hidden = true;
      errorHost.replaceChildren();
    }

    const bodyFrag = document.createDocumentFragment();
    if (state.activeTab === 'audit') {
      renderAuditTab(bodyFrag);
    } else if (state.loading && !state.workspace) {
      const loadCard = createEl('section', { className: 'app-card kt-content-loading-host', text: LOAD_LABEL });
      loadCard.append(progress.overlay(LOAD_SCOPE, { label: LOAD_LABEL }));
      bodyFrag.append(loadCard);
    } else {
      renderStatsTab(bodyFrag);
    }

    bodyHost.replaceChildren(bodyFrag);
  }

  return {
    mount(authState) {
      if (!rootContainer) {
        rootContainer = createEl('div', { className: 'app-page-host' });
      }
      mounted = true;
      progress.attach();
      globalThis.document?.addEventListener(THEME_CHANGE_EVENT, handleThemeChange);
      const nextCourseId = authState?.courseId || null;
      const nextUid = authState?.uid || null;
      if (nextCourseId !== activeCourseId || nextUid !== activeTeacherUid) {
        activeCourseId = nextCourseId;
        activeTeacherUid = nextUid;
        state = createInitialState();
        loadWorkspace();
      } else if (!state.workspace && !state.loading) {
        loadWorkspace();
      } else {
        render();
      }
      return rootContainer;
    },
    unmount() {
      mounted = false;
      progress.detach();
      globalThis.document?.removeEventListener(THEME_CHANGE_EVENT, handleThemeChange);
      destroyCharts();
    },
  };
}
