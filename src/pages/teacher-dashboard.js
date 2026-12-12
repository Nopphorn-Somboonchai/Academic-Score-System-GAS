import {
  createDefaultBackupService,
  mapBackupServiceError,
} from '../services/backup-service.js';
import { formatScoreDisplay } from '../utils/score-calculator.js';
import { createIcon } from '../components/icons.js';
import { createPageProgress } from '../components/teacher-progress.js';
import { loadSystemOverview } from '../services/system-service.js';

const KPI_ICONS = ['users', 'list-check', 'bullhorn', 'circle-check'];
const LOAD_SCOPE = 'teacher-dashboard:load';
const LOAD_LABEL = 'กำลังโหลดข้อมูลภาพรวมรายวิชา...';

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

export function buildDashboardViewModel(summary = {}) {
  const counts = summary.counts || {};
  const plan = summary.planSummary || {
    status: 'empty',
    plannedTotal: 0,
    semesterMax: summary.course?.semesterMax || 100,
    activeCount: 0,
    matchesSemesterMax: false,
  };
  const policyConfirmed =
    summary.gradingPolicy?.confirmed === true || counts.gradingPolicyConfirmed === true;

  const activeStudents = counts.activeStudents || 0;
  const activeClassrooms = counts.activeClassrooms || 0;
  const activeAssessments = counts.activeAssessments || 0;
  const portalEnabled = summary.portalEnabled === true;
  const confirmedGrades = counts.confirmedGrades || 0;

  const showSetupGuide = activeClassrooms === 0 || activeStudents === 0 || activeAssessments === 0;

  const planDetail =
    plan.status === 'exact'
      ? `ครบตามแผน ${formatScoreDisplay(plan.plannedTotal)} / ${formatScoreDisplay(plan.semesterMax)} (${activeAssessments} รายการ)`
      : `วางแผนแล้ว ${formatScoreDisplay(plan.plannedTotal)} / ${formatScoreDisplay(plan.semesterMax)} (${activeAssessments} รายการ)`;

  const kpis = [
    {
      label: 'นักเรียนที่เปิดใช้งาน',
      value: String(activeStudents),
      detail: `ใน ${activeClassrooms} ห้องเรียนที่เปิดใช้งาน`,
      tone: activeStudents > 0 ? 'info' : 'warning',
    },
    {
      label: 'โครงสร้างคะแนนรายวิชา',
      value: `${formatScoreDisplay(plan.plannedTotal)} / ${formatScoreDisplay(plan.semesterMax)}`,
      detail: planDetail,
      tone: plan.matchesSemesterMax ? 'success' : 'warning',
    },
    {
      label: 'ระบบตรวจคะแนนของนักเรียน',
      value: portalEnabled ? 'เปิดอยู่' : 'ปิดอยู่',
      detail: portalEnabled
        ? 'นักเรียนเห็นคะแนนล่าสุดของทุกรายวิชาด้วยเลขประจำตัวที่หน้าหลัก'
        : 'นักเรียนยังตรวจคะแนนไม่ได้ เปิดได้ที่หน้าตั้งค่า',
      tone: portalEnabled ? 'success' : 'info',
    },
    {
      label: 'เกรดที่ยืนยันแล้ว',
      value: `${confirmedGrades} / ${activeStudents}`,
      detail: 'ยืนยันเกรดรายคนหรือทั้งห้องได้ที่หน้าบันทึกคะแนน',
      tone: activeStudents > 0 && confirmedGrades === activeStudents ? 'success' : 'info',
    },
    {
      label: 'สถานะเกณฑ์ตัดเกรด',
      value: policyConfirmed ? 'ยืนยันแล้ว' : 'ยังไม่ยืนยัน',
      detail: policyConfirmed
        ? 'ยืนยันเกณฑ์เกรดครบถ้วนและพร้อมใช้งาน'
        : 'ตรวจสอบและยืนยันเกณฑ์เกรดได้ที่หน้าโครงสร้างบทเรียน',
      tone: policyConfirmed ? 'success' : 'warning',
    },
  ];

  // UI04-06a: the quick-actions card was removed (owner request 2026-12-05); teacher pages are
  // reached from the left hamburger menu (src/components/teacher-menu.js).
  return {
    showSetupGuide,
    kpis,
  };
}

function buildSkeleton(progressOverlay = null) {
  const card = createEl('section', {
    className: 'app-card kt-content-loading-host',
    attrs: { role: 'status', 'aria-live': 'polite', 'aria-busy': 'true' },
  });
  card.append(
    createEl('span', { className: 'status-badge status-badge--info mb-3', text: 'กำลังโหลดแดชบอร์ดครู' }),
    createEl('h1', { className: 'app-page-title', text: 'แดชบอร์ดครูประจำวิชา', attrs: { id: 'page-heading' } }),
    createEl('p', { className: 'app-muted mb-0', text: 'กำลังสรุปข้อมูลห้องเรียน ทะเบียนนักเรียน และโครงสร้างรายวิชา...' })
  );
  const sk = createEl('div', { className: 'app-skeleton-group', attrs: { 'aria-hidden': 'true' } });
  sk.append(
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--title' }),
    createEl('div', { className: 'app-skeleton-line' }),
    createEl('div', { className: 'app-skeleton-line app-skeleton-line--short' })
  );
  card.append(sk);
  if (progressOverlay) card.append(progressOverlay);
  return card;
}

export function createTeacherDashboardPageController({
  authService,
  serviceFactory = createDefaultBackupService,
  progressController = null,
}) {
  const progress = createPageProgress({ controller: progressController, zone: 'T' });
  let rootContainer = null;
  let mounted = false;
  let activeCourseId = null;
  let activeTeacherUid = null;
  let loadToken = 0;

  let state = {
    loading: false,
    error: null,
    summary: null,
    overview: null,
  };

  function resetAllState() {
    loadToken += 1;
    activeCourseId = null;
    activeTeacherUid = null;
    state = { loading: false, error: null, summary: null, overview: null };
    if (rootContainer) {
      rootContainer.replaceChildren();
    }
  }

  authService.registerCleanup(() => {
    mounted = false;
    progress.detach();
    resetAllState();
  });

  async function loadSummary() {
    if (!activeCourseId || !activeTeacherUid) return;
    const token = ++loadToken;
    state.loading = true;
    state.error = null;
    const op = progress.begin(LOAD_SCOPE, { label: LOAD_LABEL });
    render();
    try {
      const service = serviceFactory({ courseId: activeCourseId, teacherUid: activeTeacherUid });
      const summary = await service.loadDashboardSummary({ onProgress: op.onProgress });
      const overview = await loadSystemOverview();
      op.succeed();
      if (token !== loadToken || !mounted) return;
      state.summary = summary;
      state.overview = overview;
    } catch (err) {
      op.fail(err);
      if (token !== loadToken || !mounted) return;
      state.error = mapBackupServiceError(err).message;
    } finally {
      // PRG-04: clear the busy flag even if the page was unmounted meanwhile (no stuck loading on remount).
      if (token === loadToken) {
        state.loading = false;
        if (mounted) render();
      }
    }
  }

  // Plan 4.3 §5: every course at a glance, with students and cells still waiting for a score.
  function buildCourseOverview(courses) {
    const card = createEl('section', {
      className: 'app-card',
      attrs: { 'aria-labelledby': 'course-overview-heading', 'data-role': 'course-overview' },
    });
    card.append(
      createEl('h2', { className: 'app-section-title mb-1', text: 'รายวิชาทั้งหมด', attrs: { id: 'course-overview-heading' } }),
      createEl('p', { className: 'app-muted small mb-3', text: 'ช่องรอกรอก = ช่องคะแนนของนักเรียนที่เปิดใช้งานซึ่งยังไม่ได้ให้คะแนน (รอประเมิน/ส่งแก้)' })
    );
    const wrap = createEl('div', { className: 'table-scroll-x' });
    const table = createEl('table', { className: 'app-table' });
    const headRow = createEl('tr');
    for (const label of ['รหัสวิชา', 'ชื่อรายวิชา', 'ภาคเรียน', 'นักเรียน', 'ช่องรอกรอก', '']) {
      headRow.append(createEl('th', { text: label, attrs: { scope: 'col' } }));
    }
    const thead = createEl('thead');
    thead.append(headRow);
    const tbody = createEl('tbody');
    for (const course of courses) {
      const current = course.id === activeCourseId;
      const tr = createEl('tr', { className: current ? 'score-row-selected' : '' });
      const actionCell = createEl('td');
      if (current) {
        actionCell.append(createEl('span', { className: 'status-badge status-badge--info', text: 'กำลังจัดการ' }));
      } else {
        const button = createEl('button', {
          className: 'app-btn app-btn--secondary app-btn--sm',
          text: 'จัดการรายวิชานี้',
          attrs: { type: 'button', 'data-action': 'dashboard-select-course', 'data-course-id': course.id },
        });
        button.addEventListener('click', () => authService.selectCourse?.(course.id));
        actionCell.append(button);
      }
      tr.append(
        createEl('td', { className: 'app-num fw-semibold', text: course.subjectCode }),
        createEl('td', { text: course.status === 'archived' ? `${course.title} (ปิดรายวิชา)` : course.title }),
        createEl('td', { className: 'app-num', text: `${course.term}/${course.academicYear}` }),
        createEl('td', { className: 'text-end app-num', text: String(course.activeStudents) }),
        createEl('td', { className: 'text-end app-num', text: String(course.pendingCells) }),
        actionCell
      );
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    card.append(wrap);
    return card;
  }

  function render() {
    if (!rootContainer || !mounted) return;
    if (state.loading && !state.summary) {
      rootContainer.replaceChildren(buildSkeleton(progress.overlay(LOAD_SCOPE, { label: LOAD_LABEL })));
      return;
    }

    const wrapper = createEl('div', { className: 'app-page-stack' });
    if (state.error && !state.summary) {
      const errCard = createEl('section', { className: 'app-card' });
      errCard.append(
        createEl('h1', { className: 'app-page-title', text: 'แดชบอร์ดครูประจำวิชา', attrs: { id: 'page-heading' } }),
        createEl('div', { className: 'app-alert app-alert--error mb-3', text: state.error, attrs: { role: 'alert' } })
      );
      const retryBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        text: 'ลองโหลดใหม่',
        attrs: { type: 'button' },
      });
      retryBtn.addEventListener('click', () => loadSummary());
      errCard.append(retryBtn);
      wrapper.append(errCard);
      rootContainer.replaceChildren(wrapper);
      return;
    }

    if (!state.summary) {
      rootContainer.replaceChildren(wrapper);
      return;
    }

    const summary = state.summary;
    const vm = buildDashboardViewModel(summary);

    // Header
    const headCard = createEl('section', { className: 'app-card' });
    const headRow = createEl('div', { className: 'app-section-header' });
    const titleWrap = createEl('div');
    const eyebrow = createEl('span', { className: 'kt-eyebrow teacher-page-eyebrow' });
    eyebrow.append(createIcon('chart-column', { className: 'teacher-page-eyebrow-icon' }), document.createTextNode('TEACHER DASHBOARD'));
    titleWrap.append(
      eyebrow,
      createEl('div', { className: 'mb-2' }),
      createEl('h1', {
        className: 'app-page-title mb-1',
        text: `${summary.course.title} (${summary.course.subjectCode || summary.course.id})`,
        attrs: { id: 'page-heading' },
      }),
      createEl('p', {
        className: 'app-muted mb-0',
        text: `ภาคเรียนที่ ${summary.course.term}/${summary.course.academicYear} · คะแนนเต็ม ${formatScoreDisplay(summary.course.semesterMax)} · เวอร์ชันโครงสร้าง v${summary.course.structureVersion || 1}`,
      })
    );
    titleWrap.children[1].append(
      createEl('span', {
        className: 'status-badge status-badge--success',
        text: `สถานะรายวิชา: ${summary.course.status === 'archived' ? 'ปิดรายวิชา' : 'เปิดใช้งาน'}`,
      })
    );
    const refreshBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      attrs: { type: 'button', 'data-action': 'refresh-dashboard', ...(state.loading ? { disabled: 'disabled' } : {}) },
    });
    refreshBtn.append(
      createIcon('rotate-right'),
      createEl('span', { text: state.loading ? 'กำลังรีเฟรช...' : 'รีเฟรชสรุป' })
    );
    refreshBtn.addEventListener('click', () => loadSummary());
    headRow.append(titleWrap, refreshBtn);
    headCard.append(headRow);
    if (state.loading) {
      const refreshBar = progress.bar(LOAD_SCOPE, { label: LOAD_LABEL });
      refreshBar.classList.add('mt-3');
      headCard.append(refreshBar);
    }
    wrapper.append(headCard);

    // KPI Cards
    const kpiGrid = createEl('section', {
      className: 'dashboard-kpi-grid',
      attrs: { 'aria-label': 'สรุปภาพรวมรายวิชา' },
    });
    vm.kpis.forEach((kpi, index) => {
      const toneClass = kpi.tone ? ` dashboard-kpi-card--${kpi.tone}` : '';
      const card = createEl('div', { className: `app-card dashboard-kpi-card${toneClass}` });
      const kpiHead = createEl('div', { className: 'dashboard-kpi-head' });
      const iconName =
        index === 3 && kpi.tone === 'warning'
          ? 'triangle-exclamation'
          : KPI_ICONS[index] || 'circle-info';
      kpiHead.append(
        createEl('span', { className: 'app-muted small fw-semibold', text: kpi.label }),
        createIcon(iconName, { className: 'dashboard-kpi-icon' })
      );
      card.append(
        kpiHead,
        createEl('div', { className: 'dashboard-kpi-value', text: kpi.value }),
        createEl('p', { className: 'app-muted small mb-0', text: kpi.detail })
      );
      kpiGrid.append(card);
    });
    wrapper.append(kpiGrid);

    if (state.overview?.courses?.length > 0) {
      wrapper.append(buildCourseOverview(state.overview.courses));
    }

    // Empty / Setup guide
    if (vm.showSetupGuide) {
      const guide = createEl('section', { className: 'app-card' });
      guide.append(
        createEl('h2', { className: 'app-section-title', text: 'เริ่มต้นตั้งค่ารายวิชา' }),
        createEl('p', {
          className: 'app-muted mb-3',
          text: 'ยังตั้งค่าองค์ประกอบพื้นฐานไม่ครบ กรุณาสร้างห้องเรียน/ทะเบียนนักเรียน และโครงสร้างบทเรียนก่อนเริ่มบันทึกคะแนน',
        })
      );
      const guideActions = createEl('div', { className: 'app-actions mt-0' });
      guideActions.append(
        createEl('a', { className: 'app-btn app-btn--primary', text: '1. จัดการห้องเรียนและทะเบียนนักเรียน', attrs: { href: '#/teacher/students' } }),
        createEl('a', { className: 'app-btn app-btn--secondary', text: '2. ตั้งค่าบทเรียนและเกณฑ์คะแนน', attrs: { href: '#/teacher/assessments' } })
      );
      guide.append(guideActions);
      wrapper.append(guide);
    }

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
      if (nextCourseId !== activeCourseId || nextUid !== activeTeacherUid || !state.summary) {
        activeCourseId = nextCourseId;
        activeTeacherUid = nextUid;
        loadSummary();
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
