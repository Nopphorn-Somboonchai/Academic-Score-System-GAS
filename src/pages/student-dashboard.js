import {
  SCORE_STATUS,
  calculateStudentScores,
  formatScoreDisplay,
} from '../utils/score-calculator.js';
import { validateStudentLookupId } from '../utils/validation.js';
import {
  createDefaultPublicStudentScoreService,
  mapPublicScoreLookupError,
} from '../services/public-score-service.js';
import { createPublicIcon } from '../components/public-icons.js';
import { createContentLoadingOverlay, createEl } from '../components/loading.js';
import { OVERLAY_VARIANT } from '../utils/progress-constants.js';
import { setPublicSchoolName } from '../app-identity.js';

const SCORE_STATUS_META = Object.freeze({
  [SCORE_STATUS.GRADED]: Object.freeze({
    label: 'ประเมินแล้ว',
    badgeClass: 'status-badge--success',
    icon: 'circle-check',
  }),
  [SCORE_STATUS.PENDING]: Object.freeze({
    label: 'รอประเมิน',
    badgeClass: 'status-badge--info',
    icon: 'circle-info',
  }),
  [SCORE_STATUS.MISSING]: Object.freeze({
    label: 'ค้างส่ง',
    badgeClass: 'status-badge--warning',
    icon: 'triangle-exclamation',
  }),
  [SCORE_STATUS.ABSENT]: Object.freeze({
    label: 'ขาดสอบ',
    badgeClass: 'status-badge--error',
    icon: 'circle-xmark',
  }),
  [SCORE_STATUS.EXEMPT]: Object.freeze({
    label: 'ยกเว้น',
    badgeClass: 'status-badge--info',
    icon: 'circle-info',
  }),
  [SCORE_STATUS.RESUBMITTED]: Object.freeze({
    label: 'ส่งงานแก้ไขแล้ว',
    badgeClass: 'status-badge--info',
    icon: 'circle-info',
  }),
});

export const STUDENT_NOT_FOUND_MESSAGE =
  'ไม่พบข้อมูลคะแนนสำหรับเลขประจำตัวนักเรียนนี้ กรุณาตรวจสอบข้อมูลหรือติดต่อครูผู้สอน';
export const PORTAL_CLOSED_MESSAGE =
  'ครูผู้สอนปิดระบบตรวจคะแนนไว้ชั่วคราว (เช่น ระหว่างบันทึกหรือตรวจทานคะแนน) กรุณาลองใหม่ภายหลัง';

const DEFAULT_APP_TITLE = 'ระบบจัดการคะแนนรายวิชา';

const CATEGORY_META = Object.freeze([
  Object.freeze({ key: 'work', label: 'คะแนนเก็บ' }),
  Object.freeze({ key: 'quiz', label: 'สอบย่อย' }),
  Object.freeze({ key: 'midterm', label: 'กลางภาค' }),
  Object.freeze({ key: 'final', label: 'ปลายภาค' }),
]);

const CATEGORY_LABEL_MAP = Object.freeze({
  work: 'คะแนนเก็บ',
  quiz: 'สอบย่อย',
  midterm: 'กลางภาค',
  final: 'ปลายภาค',
});

function formatThaiDateTime(tsOrIso) {
  if (!tsOrIso) {
    return '—';
  }
  const date =
    typeof tsOrIso?.toDate === 'function' ? tsOrIso.toDate() : new Date(tsOrIso);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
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

/**
 * D021 Minimal Public Student Dashboard View-Model for one enrolled course of a `student.lookup`
 * result. The server already strips names, teacher notes and grades; this view never reads them.
 */
export function buildStudentDashboardViewModel({
  lookup = null,
  courseIndex = 0,
  requestedStudentId = null,
  loadedAt = null,
} = {}) {
  const student = lookup?.student ?? null;
  const course = Array.isArray(lookup?.courses) ? lookup.courses[courseIndex] ?? null : null;

  const studentProfile = {
    studentId:
      typeof student?.id === 'string' && student.id.trim() !== ''
        ? student.id.trim()
        : typeof requestedStudentId === 'string' && requestedStudentId.trim() !== ''
          ? requestedStudentId.trim()
          : '—',
    classroomDisplay:
      typeof student?.classroom === 'string' && student.classroom.trim() !== ''
        ? student.classroom.trim()
        : '—',
    number:
      typeof student?.number === 'number' && Number.isInteger(student.number) && student.number >= 1
        ? student.number
        : null,
  };

  const courseMeta = {
    title: typeof course?.title === 'string' && course.title.trim() !== '' ? course.title.trim() : 'รายวิชา',
    subjectCode: typeof course?.subjectCode === 'string' ? course.subjectCode : '',
    academicYear: course?.academicYear ?? null,
    term: course?.term ?? null,
    semesterMax: typeof course?.semesterMax === 'number' && course.semesterMax > 0 ? course.semesterMax : null,
  };

  const items = Array.isArray(course?.result?.items) ? course.result.items : [];
  const publishedAssessments = items
    .filter((item) => typeof item?.rawMax === 'number' && item.rawMax > 0)
    .map((item, index) => ({
      id: `item-${index}`,
      chapterId: item.chapterId ?? null,
      title: item.title || `รายการ ${index + 1}`,
      category: item.category || 'work',
      rawMax: item.rawMax,
      weightedMax: typeof item.weightedMax === 'number' && item.weightedMax >= 0 ? item.weightedMax : 0,
      sortOrder: index,
      active: true,
    }));
  const publishedChapters = (Array.isArray(course?.chapters) ? course.chapters : []).map((chapter, index) => ({
    id: chapter.id,
    title: chapter.title || `บทที่ ${index + 1}`,
    sortOrder: index,
    active: true,
  }));
  const versionMismatch = false;
  const updatedDisplay = formatThaiDateTime(loadedAt);

  if (!course || publishedAssessments.length === 0) {
    return {
      isEmpty: true,
      versionMismatch,
      studentProfile,
      courseMeta,
      cumulative: {
        earned: 0,
        assessedMax: 0,
        semesterMax: courseMeta.semesterMax,
        ratioDisplay: '—',
        percentDisplay: '—',
        progressPercent: 0,
        progressAriaLabel: 'ยังไม่มีคะแนนที่ประเมินแล้ว',
      },
      categories: CATEGORY_META.map((c) => ({
        key: c.key,
        label: c.label,
        ratioDisplay: '—',
        gradedCount: 0,
        totalCount: 0,
      })),
      chapters: [],
      followUpItems: [],
      publishedAtDisplay: updatedDisplay,
    };
  }

  const publishedScoresMap = Object.fromEntries(
    publishedAssessments.map((asmt, index) => [asmt.id, items[index]])
  );

  // Strictly allowlist { rawScore, status } only (defensively strip any note/PII field)
  const safeScoresMap = {};
  for (const asmt of publishedAssessments) {
    const rawEntry = publishedScoresMap[asmt.id];
    safeScoresMap[asmt.id] = {
      rawScore: rawEntry?.rawScore ?? null,
      status: rawEntry?.status ?? SCORE_STATUS.PENDING,
    };
  }

  const computed = calculateStudentScores({
    assessments: publishedAssessments,
    chapters: publishedChapters,
    scoresMap: safeScoresMap,
    semesterMax: courseMeta.semesterMax,
    includeArchived: false,
  });

  const earned = computed.totals.earned;
  const assessedMax = computed.totals.assessedMax;
  const progressPercent =
    assessedMax > 0 ? Math.max(0, Math.min(100, Math.round((earned / assessedMax) * 100))) : 0;

  const categories = CATEGORY_META.map((cat) => {
    const bucket = computed.byCategory[cat.key];
    const counts = bucket?.statusCounts || {};
    const totalCount = Object.values(counts).reduce((acc, n) => acc + n, 0);
    return {
      key: cat.key,
      label: cat.label,
      ratioDisplay: bucket?.ratioDisplay || '—',
      gradedCount: counts.graded || 0,
      totalCount,
    };
  });

  const itemsByChapterKey = new Map();
  const followUpItems = [];

  for (const item of computed.items) {
    const statusMeta = SCORE_STATUS_META[item.status] || SCORE_STATUS_META[SCORE_STATUS.PENDING];

    const displayItem = {
      assessmentId: item.assessmentId,
      title: item.title,
      category: item.category,
      categoryLabel: CATEGORY_LABEL_MAP[item.category] || item.category,
      rawDisplay:
        item.status === SCORE_STATUS.GRADED && item.rawScore !== null
          ? `${formatScoreDisplay(item.rawScore)} / ${formatScoreDisplay(item.rawMax)}`
          : '—',
      weightedDisplay:
        item.status === SCORE_STATUS.GRADED && item.weightedScore !== null
          ? `${formatScoreDisplay(item.weightedScore)} / ${formatScoreDisplay(item.weightedMax)}`
          : '—',
      status: item.status,
      statusLabel: statusMeta.label,
      statusBadgeClass: statusMeta.badgeClass,
      statusIcon: statusMeta.icon,
    };

    const chKey = item.chapterId || '__course_exam__';
    if (!itemsByChapterKey.has(chKey)) {
      itemsByChapterKey.set(chKey, []);
    }
    itemsByChapterKey.get(chKey).push(displayItem);

    if (
      item.status === SCORE_STATUS.MISSING ||
      item.status === SCORE_STATUS.ABSENT ||
      item.status === SCORE_STATUS.RESUBMITTED
    ) {
      followUpItems.push(displayItem);
    }
  }

  const chapters = computed.byChapter
    .filter((ch) => {
      const key = ch.chapterId || '__course_exam__';
      return (itemsByChapterKey.get(key) || []).length > 0;
    })
    .map((ch) => {
      const key = ch.chapterId || '__course_exam__';
      return {
        key,
        chapterId: ch.chapterId,
        title: ch.title,
        ratioDisplay: ch.ratioDisplay,
        percentDisplay: ch.percentDisplay,
        items: itemsByChapterKey.get(key) || [],
      };
    });

  return {
    isEmpty: false,
    versionMismatch,
    studentProfile,
    courseMeta,
    cumulative: {
      earned,
      assessedMax,
      semesterMax: courseMeta.semesterMax,
      ratioDisplay: computed.totals.ratioDisplay,
      percentDisplay: computed.totals.percentDisplay,
      progressPercent,
      progressAriaLabel:
        assessedMax > 0
          ? `คะแนนสะสม ${formatScoreDisplay(earned)} จากคะแนนเต็มที่ประเมินแล้ว ${formatScoreDisplay(assessedMax)} (${progressPercent}%)`
          : 'ยังไม่มีรายการที่มีคะแนนประเมินแล้ว',
    },
    categories,
    chapters,
    followUpItems,
    publishedAtDisplay: updatedDisplay,
  };
}

/**
 * Pure async state orchestrator for Student ID Only lookup.
 * Prevents stale race overwrites, duplicate submissions, and leftover previous-student results.
 */
export function createStudentLookupRunner({
  serviceFactory = createDefaultPublicStudentScoreService,
  onChange = () => {},
} = {}) {
  let lookupToken = 0;
  let state = {
    inputValue: '',
    activeStudentId: null,
    loading: false,
    notFound: false,
    portalClosed: false,
    error: null,
    validationError: null,
    lookup: null,
    loadedAt: null,
    activeCourseIndex: 0,
    expandedChapters: new Set(),
  };

  function clearResult() {
    state.lookup = null;
    state.loadedAt = null;
    state.activeCourseIndex = 0;
    state.notFound = false;
    state.portalClosed = false;
    state.expandedChapters.clear();
  }

  function openFirstChapter() {
    state.expandedChapters.clear();
    const vm = buildStudentDashboardViewModel({
      lookup: state.lookup,
      courseIndex: state.activeCourseIndex,
      requestedStudentId: state.activeStudentId,
    });
    if (vm.chapters.length > 0) {
      state.expandedChapters.add(vm.chapters[0].key);
    }
  }

  function notify(meta = {}) {
    onChange(state, meta);
  }

  function getState() {
    return state;
  }

  function setInputValue(value, { silent = false } = {}) {
    state.inputValue = typeof value === 'string' ? value : '';
    const hadValidation = state.validationError !== null;
    if (hadValidation) {
      state.validationError = null;
    }
    if (!silent || hadValidation) {
      notify({ reason: 'input' });
    }
  }

  function preloadStructure() {
    // Course structure comes with each lookup; nothing to preload.
  }

  async function submitLookup(rawInput, { forceRefresh = false } = {}) {
    const rawValue = rawInput !== undefined ? rawInput : state.inputValue;
    state.inputValue = typeof rawValue === 'string' ? rawValue : '';

    const validation = validateStudentLookupId(state.inputValue);
    if (!validation.valid) {
      // Immediately clear previous student's result even when new input is invalid
      lookupToken += 1;
      state.loading = false;
      state.activeStudentId = null;
      clearResult();
      state.error = null;
      state.validationError = validation.error;
      notify({ reason: 'validation' });
      return { ok: false, reason: 'validation' };
    }

    const cleanId = validation.value;
    if (!forceRefresh && state.loading && state.activeStudentId === cleanId) {
      return { ok: false, reason: 'duplicate' };
    }

    const token = ++lookupToken;
    state.inputValue = cleanId;
    state.activeStudentId = cleanId;
    const previousCourseIndex = state.activeCourseIndex;
    state.loading = true;
    clearResult();
    state.error = null;
    state.validationError = null;
    notify({ reason: 'loading' });

    try {
      const service = serviceFactory();
      const res = await service.lookupPublicScore(cleanId);
      if (token !== lookupToken) {
        return { ok: false, reason: 'stale' };
      }

      if (res?.portalClosed) {
        state.portalClosed = true;
        return { ok: true, found: false };
      }
      if (!res?.found || !res?.result) {
        state.notFound = true;
        return { ok: true, found: false };
      }

      setPublicSchoolName(res.result.schoolName);
      state.lookup = res.result;
      state.loadedAt = res.loadedAt;
      state.activeCourseIndex =
        forceRefresh && previousCourseIndex < res.result.courses.length ? previousCourseIndex : 0;
      openFirstChapter();
      return { ok: true, found: true };
    } catch (error) {
      if (token !== lookupToken) {
        return { ok: false, reason: 'stale' };
      }
      clearResult();
      state.error = mapPublicScoreLookupError(error).message;
      return { ok: false, reason: 'error', error };
    } finally {
      if (token === lookupToken) {
        state.loading = false;
        notify({ reason: 'settled' });
      }
    }
  }

  async function retryLookup() {
    if (!state.activeStudentId) {
      return { ok: false, reason: 'idle' };
    }
    return submitLookup(state.activeStudentId, { forceRefresh: true });
  }

  function resetSearch() {
    lookupToken += 1;
    state.inputValue = '';
    state.activeStudentId = null;
    state.loading = false;
    clearResult();
    state.error = null;
    state.validationError = null;
    notify({ reason: 'reset' });
  }

  function selectCourse(index) {
    const count = Array.isArray(state.lookup?.courses) ? state.lookup.courses.length : 0;
    if (!Number.isInteger(index) || index < 0 || index >= count || index === state.activeCourseIndex) {
      return;
    }
    state.activeCourseIndex = index;
    openFirstChapter();
    notify({ reason: 'course' });
  }

  function toggleChapter(key) {
    if (state.expandedChapters.has(key)) {
      state.expandedChapters.delete(key);
    } else {
      state.expandedChapters.add(key);
    }
    notify({ reason: 'accordion' });
  }

  return {
    getState,
    setInputValue,
    preloadStructure,
    submitLookup,
    retryLookup,
    resetSearch,
    toggleChapter,
    selectCourse,
  };
}

const LOOKUP_LOADING_LABEL = 'กำลังค้นหาคะแนน';

export function createStudentDashboardPageController({
  serviceFactory = createDefaultPublicStudentScoreService,
  appTitle = DEFAULT_APP_TITLE,
  getSchoolName = () => '',
  progressController = null,
} = {}) {
  let mounted = false;
  let rootContainer = null;
  let subtitleEl = null;
  let inputEl = null;
  let validationEl = null;
  let submitBtnEl = null;
  let resultsContainer = null;
  let contentOverlay = null;
  let activeLookupOpId = null;
  let unsubscribeProgress = null;

  const lookupDetail = (studentId) =>
    studentId ? `${LOOKUP_LOADING_LABEL}สำหรับรหัส ${studentId}...` : `${LOOKUP_LOADING_LABEL}...`;

  function syncLookupProgressOp(nextState, meta) {
    if (!progressController) return;
    if (meta.reason === 'loading') {
      activeLookupOpId = progressController.start({
        scope: 'student-lookup',
        variant: OVERLAY_VARIANT.CONTENT,
        supersede: true,
        label: LOOKUP_LOADING_LABEL,
        detail: lookupDetail(nextState.activeStudentId),
      }).opId;
    } else if (meta.reason === 'settled' && activeLookupOpId) {
      const opId = activeLookupOpId;
      activeLookupOpId = null;
      if (nextState.error) progressController.fail(opId, nextState.error);
      else progressController.complete(opId);
    } else if (meta.reason === 'reset' || meta.reason === 'validation') {
      progressController.cancelScope('student-lookup');
      activeLookupOpId = null;
    }
  }

  const runner = createStudentLookupRunner({
    serviceFactory,
    onChange(nextState, meta) {
      if (!mounted) {
        if (activeLookupOpId) {
          progressController?.cancel(activeLookupOpId);
          activeLookupOpId = null;
        }
        return;
      }
      syncLookupProgressOp(nextState, meta);
      syncSearchCard(nextState);
      if (meta.reason !== 'input') {
        renderResults(nextState);
      } else if (meta.reason === 'input' && !nextState.validationError) {
        // Only clear validation text; keep results untouched while typing until submit
      }
      if (meta.reason === 'reset' && inputEl) {
        inputEl.value = '';
        inputEl.focus();
      }
    },
  });

  function renderCourseSubtitle(el) {
    if (!el) {
      return;
    }
    const schoolName = getSchoolName();
    el.replaceChildren(
      createEl('span', {
        className: 'kt-nowrap',
        text: schoolName || 'ตรวจสอบคะแนนทุกรายวิชาที่ลงทะเบียนด้วยเลขประจำตัวนักเรียน',
      })
    );
  }

  function syncSearchCard(state) {
    renderCourseSubtitle(subtitleEl);
    if (inputEl && document.activeElement !== inputEl && inputEl.value !== state.inputValue) {
      inputEl.value = state.inputValue;
    }
    if (inputEl) {
      if (state.validationError) {
        inputEl.setAttribute('aria-invalid', 'true');
      } else {
        inputEl.removeAttribute('aria-invalid');
      }
    }
    if (validationEl) {
      if (state.validationError) {
        validationEl.textContent = state.validationError;
        validationEl.hidden = false;
      } else {
        validationEl.textContent = '';
        validationEl.hidden = true;
      }
    }
    if (submitBtnEl) {
      if (state.loading) {
        submitBtnEl.replaceChildren(
          createEl('span', { className: 'kt-btn-spinner', attrs: { 'aria-hidden': 'true' } }),
          document.createTextNode('กำลังค้นหาคะแนน...')
        );
        submitBtnEl.setAttribute('disabled', 'disabled');
        submitBtnEl.setAttribute('aria-disabled', 'true');
      } else {
        submitBtnEl.replaceChildren(
          createPublicIcon('magnifying-glass'),
          document.createTextNode('ตรวจสอบคะแนน')
        );
        submitBtnEl.removeAttribute('disabled');
        submitBtnEl.removeAttribute('aria-disabled');
      }
    }
  }

  function buildSearchCard(state) {
    const card = createEl('section', {
      className: 'app-card student-lookup-card',
      attrs: { 'aria-labelledby': 'page-heading', 'data-role': 'student-lookup-card' },
    });

    const eyebrow = createEl('span', { className: 'kt-eyebrow student-eyebrow' });
    eyebrow.append(
      createPublicIcon('magnifying-glass', { className: 'student-eyebrow-icon' }),
      document.createTextNode('Student Score Lookup')
    );

    const onlineBadge = createEl('span', { className: 'status-badge status-badge--info' });
    onlineBadge.append(
      createPublicIcon('circle-info'),
      document.createTextNode('ตรวจสอบคะแนนออนไลน์')
    );

    const kicker = createEl('div', { className: 'student-lookup-kicker mb-2' });
    kicker.append(eyebrow, onlineBadge);

    card.append(
      kicker,
      createEl('h1', {
        className: 'app-page-title',
        text: appTitle,
        attrs: { id: 'page-heading' },
      })
    );

    subtitleEl = createEl('p', {
      className: 'app-muted student-lookup-subtitle mb-3',
      attrs: { 'data-role': 'student-lookup-subtitle' },
    });
    renderCourseSubtitle(subtitleEl);
    card.append(subtitleEl);

    const form = createEl('form', {
      className: 'student-lookup-form',
      attrs: { novalidate: 'novalidate', 'data-role': 'student-lookup-form' },
    });

    const fieldWrap = createEl('div', { className: 'app-field' });
    fieldWrap.append(
      createEl('label', {
        className: 'app-label',
        text: 'เลขประจำตัวนักเรียน',
        attrs: { for: 'student-lookup-id' },
      })
    );

    const inputRow = createEl('div', { className: 'student-lookup-input-row' });
    inputEl = createEl('input', {
      className: 'app-input app-num student-lookup-input',
      attrs: {
        id: 'student-lookup-id',
        name: 'studentId',
        type: 'text',
        inputmode: 'numeric',
        autocomplete: 'off',
        autocorrect: 'off',
        autocapitalize: 'off',
        spellcheck: 'false',
        maxlength: '20',
        placeholder: 'กรอกเลขประจำตัวนักเรียน',
        'aria-describedby': 'student-lookup-help student-lookup-error',
        'data-role': 'student-lookup-input',
      },
    });
    inputEl.value = state.inputValue;
    inputEl.addEventListener('input', (event) => {
      runner.setInputValue(event.target.value, { silent: true });
    });

    submitBtnEl = createEl('button', {
      className: 'app-btn app-btn--luxury student-lookup-submit',
      attrs: { type: 'submit', 'data-action': 'student-lookup-submit' },
    });

    inputRow.append(inputEl, submitBtnEl);
    fieldWrap.append(inputRow);

    validationEl = createEl('p', {
      className: 'student-lookup-error mb-0',
      text: '',
      attrs: {
        id: 'student-lookup-error',
        role: 'alert',
        'data-role': 'student-lookup-validation',
      },
    });
    validationEl.hidden = true;

    fieldWrap.append(
      validationEl,
      createEl('p', {
        className: 'app-field-help mb-0',
        text: 'กรอกเลขประจำตัวนักเรียนให้ครบทุกหลักเป็นตัวเลขเท่านั้น ระบบจะแสดงคะแนนของทุกรายวิชาที่ลงทะเบียน โดยไม่แสดงชื่อ-นามสกุลและหมายเหตุของครู',
        attrs: { id: 'student-lookup-help' },
      })
    );

    form.append(fieldWrap);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      runner.submitLookup(inputEl.value);
    });
    card.append(form);

    const footerLinks = createEl('div', { className: 'student-lookup-links' });
    footerLinks.append(
      createEl('a', {
        className: 'app-footer-link',
        text: 'เข้าสู่ระบบสำหรับครู',
        attrs: { href: '#/login', 'data-role': 'teacher-login-link' },
      }),
      createEl('span', { className: 'app-muted', text: '·', attrs: { 'aria-hidden': 'true' } }),
      createEl('a', {
        className: 'app-footer-link',
        text: 'นโยบายความเป็นส่วนตัว',
        attrs: { href: '#/privacy' },
      })
    );
    card.append(footerLinks);

    syncSearchCard(state);
    return card;
  }

  function renderResults(state) {
    if (!resultsContainer || !mounted) {
      return;
    }

    const fragment = document.createDocumentFragment();

    // 1. Loading Skeleton + Unified Smart Content Overlay B (zero blur; header/nav remain interactive)
    if (state.loading) {
      const skel = createEl('section', {
        className: 'app-card kt-content-loading-host',
        attrs: {
          'data-role': 'student-lookup-loading',
          role: 'status',
          'aria-busy': 'true',
        },
      });
      const metaSkel = createEl('div', {
        className: 'student-skeleton-meta mb-3',
        attrs: { 'aria-hidden': 'true' },
      });
      for (let i = 0; i < 3; i += 1) {
        metaSkel.append(createEl('div', { className: 'app-skeleton-line student-skeleton-tile' }));
      }
      const snap = progressController ? progressController.getSnapshot('student-lookup') : null;
      contentOverlay = createContentLoadingOverlay({
        id: 'student-lookup-progress',
        label: snap?.label || LOOKUP_LOADING_LABEL,
        detail: snap?.detail || lookupDetail(state.activeStudentId),
        mode: snap?.mode,
        percent: snap?.percent ?? null,
        zone: 'P',
        visible: snap ? snap.visible : true,
      });
      skel.append(
        createEl('div', {
          className: 'app-skeleton-line app-skeleton-line--title mb-3',
          attrs: { 'aria-hidden': 'true' },
        }),
        metaSkel,
        createEl('div', {
          className: 'app-skeleton-line student-skeleton-hero mb-2',
          attrs: { 'aria-hidden': 'true' },
        }),
        createEl('div', {
          className: 'app-skeleton-line app-skeleton-line--short',
          attrs: { 'aria-hidden': 'true' },
        }),
        contentOverlay.element
      );
      fragment.append(skel);
      resultsContainer.replaceChildren(fragment);
      return;
    }

    contentOverlay = null;

    // 2. Network / Service Error state (Retryable)
    if (state.error) {
      const errCard = createEl('section', {
        className: 'app-card',
        attrs: { 'data-role': 'student-lookup-error-card' },
      });
      const errAlert = createEl('div', {
        className: 'app-alert app-alert--error student-alert-inline mt-0',
        attrs: { role: 'alert' },
      });
      errAlert.append(
        createPublicIcon('circle-xmark', { className: 'student-alert-icon' }),
        createEl('span', { text: state.error })
      );
      errCard.append(errAlert);
      const retryWrap = createEl('div', { className: 'app-actions' });
      const retryBtn = createEl('button', {
        className: 'app-btn app-btn--primary',
        attrs: { type: 'button', 'data-action': 'student-retry' },
      });
      retryBtn.append(
        createPublicIcon('rotate-right'),
        document.createTextNode('ลองใหม่อีกครั้ง')
      );
      retryBtn.addEventListener('click', () => runner.retryLookup());
      const resetBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ค้นหารหัสใหม่',
        attrs: { type: 'button', 'data-action': 'student-reset' },
      });
      resetBtn.addEventListener('click', () => runner.resetSearch());
      retryWrap.append(retryBtn, resetBtn);
      errCard.append(retryWrap);
      fragment.append(errCard);
      resultsContainer.replaceChildren(fragment);
      return;
    }

    // 3a. Portal switched off by the teacher (neutral, not an error)
    if (state.portalClosed) {
      const closedCard = createEl('section', {
        className: 'app-card',
        attrs: { 'data-role': 'student-portal-closed' },
      });
      const box = createEl('div', { className: 'app-empty-state student-empty-state mt-0' });
      box.append(
        createPublicIcon('circle-info', { className: 'student-empty-icon' }),
        createEl('h2', { className: 'app-section-title', text: 'ระบบตรวจคะแนนปิดอยู่' }),
        createEl('p', { className: 'app-muted mb-3', text: PORTAL_CLOSED_MESSAGE })
      );
      const retryBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ลองใหม่อีกครั้ง',
        attrs: { type: 'button', 'data-action': 'student-retry' },
      });
      retryBtn.addEventListener('click', () => runner.retryLookup());
      box.append(retryBtn);
      closedCard.append(box);
      fragment.append(closedCard);
      resultsContainer.replaceChildren(fragment);
      return;
    }

    // 3. Neutral Not-Found State (D021 exact neutral message, calm info tone — never red error)
    if (state.notFound) {
      const emptyCard = createEl('section', {
        className: 'app-card',
        attrs: { 'data-role': 'student-not-found' },
      });
      const box = createEl('div', { className: 'app-empty-state student-empty-state mt-0' });
      box.append(
        createPublicIcon('database', { className: 'student-empty-icon' }),
        createEl('h2', { className: 'app-section-title', text: 'ไม่พบข้อมูลคะแนน' }),
        createEl('p', {
          className: 'app-muted mb-3',
          text: STUDENT_NOT_FOUND_MESSAGE,
          attrs: { 'data-role': 'student-not-found-message' },
        })
      );
      const resetBtn = createEl('button', {
        className: 'app-btn app-btn--secondary',
        text: 'ค้นหารหัสใหม่',
        attrs: { type: 'button', 'data-action': 'student-reset' },
      });
      resetBtn.addEventListener('click', () => runner.resetSearch());
      box.append(resetBtn);
      emptyCard.append(box);
      fragment.append(emptyCard);
      resultsContainer.replaceChildren(fragment);
      return;
    }

    // 4. Idle (no lookup submitted yet)
    if (!state.lookup) {
      resultsContainer.replaceChildren();
      return;
    }

    // 5. Found: one tab per enrolled course, then the selected course's scores
    const vm = buildStudentDashboardViewModel({
      lookup: state.lookup,
      courseIndex: state.activeCourseIndex,
      requestedStudentId: state.activeStudentId,
      loadedAt: state.loadedAt,
    });

    // Identity summary card (NO fullName, NO notes, NO finalGrade)
    const idCard = createEl('section', {
      className: 'app-card student-profile-card',
      attrs: { 'data-role': 'student-profile-card' },
    });

    const courses = state.lookup.courses;
    const termLabel = `ลงทะเบียน ${courses.length} รายวิชา`;

    const metaGrid = createEl('dl', {
      className: 'student-meta-grid mb-0',
      attrs: { 'data-role': 'student-identity-meta' },
    });
    const identityCells = [
      { label: 'รหัสนักเรียน', value: vm.studentProfile.studentId, numeric: true },
      { label: 'ห้องเรียน', value: vm.studentProfile.classroomDisplay, numeric: false },
      {
        label: 'เลขที่',
        value: vm.studentProfile.number !== null ? String(vm.studentProfile.number) : '—',
        numeric: true,
      },
    ];
    for (const cell of identityCells) {
      const tile = createEl('div', { className: 'student-meta-tile' });
      tile.append(
        createEl('dt', { className: 'student-meta-key', text: cell.label }),
        createEl('dd', {
          className: cell.numeric ? 'student-meta-val app-num mb-0' : 'student-meta-val mb-0',
          text: cell.value,
        })
      );
      metaGrid.append(tile);
    }

    idCard.append(
      createEl('span', { className: 'kt-eyebrow student-eyebrow mb-2', text: 'Score Report' }),
      createEl('h2', {
        className: 'app-section-title mb-1 app-num',
        text: `ผลการตรวจสอบคะแนน · รหัส ${vm.studentProfile.studentId}`,
      }),
      createEl('p', { className: 'app-muted student-lookup-subtitle mb-3', text: termLabel }),
      metaGrid
    );

    if (vm.versionMismatch) {
      const mismatchAlert = createEl('div', {
        className: 'app-alert app-alert--warning student-alert-inline mt-3 mb-0',
        attrs: { role: 'status', 'data-role': 'student-version-mismatch' },
      });
      mismatchAlert.append(
        createPublicIcon('triangle-exclamation', { className: 'student-alert-icon' }),
        createEl('span', {
          text: 'โครงสร้างคะแนนอยู่ระหว่างการอัปเดต กรุณากด "รีเฟรชคะแนนล่าสุด" อีกครั้ง',
        })
      );
      idCard.append(mismatchAlert);
    }

    const topActions = createEl('div', { className: 'app-actions' });
    const refreshBtn = createEl('button', {
      className: 'app-btn app-btn--primary',
      attrs: { type: 'button', 'data-action': 'student-refresh' },
    });
    refreshBtn.append(
      createPublicIcon('rotate-right'),
      document.createTextNode('รีเฟรชคะแนนล่าสุด')
    );
    refreshBtn.addEventListener('click', () => runner.retryLookup());

    const resetBtn = createEl('button', {
      className: 'app-btn app-btn--secondary',
      text: 'ค้นหารหัสใหม่',
      attrs: { type: 'button', 'data-action': 'student-reset' },
    });
    resetBtn.addEventListener('click', () => runner.resetSearch());

    topActions.append(refreshBtn, resetBtn);
    idCard.append(topActions);
    fragment.append(idCard);

    // Course selector: one button per enrolled course (aria-pressed marks the shown course).
    const courseCard = createEl('section', {
      className: 'app-card student-course-card',
      attrs: { 'data-role': 'student-course-tabs' },
    });
    courseCard.append(createEl('h2', { className: 'app-section-title mb-2', text: 'เลือกรายวิชา' }));
    const tabRow = createEl('div', {
      className: 'student-course-tabs',
      attrs: { role: 'group', 'aria-label': 'รายวิชาที่ลงทะเบียน' },
    });
    courses.forEach((course, index) => {
      const active = index === state.activeCourseIndex;
      const tab = createEl('button', {
        className: active ? 'app-btn app-btn--primary student-course-tab' : 'app-btn app-btn--secondary student-course-tab',
        attrs: { type: 'button', 'aria-pressed': String(active), 'data-course-index': String(index) },
      });
      tab.append(
        createEl('span', { className: 'app-num fw-semibold', text: course.subjectCode }),
        document.createTextNode(` ${course.title}`)
      );
      tab.addEventListener('click', () => runner.selectCourse(index));
      tabRow.append(tab);
    });
    courseCard.append(
      tabRow,
      createEl('p', {
        className: 'app-muted mb-0 mt-2',
        attrs: { 'data-role': 'student-course-meta' },
        text: `${vm.courseMeta.subjectCode} ${vm.courseMeta.title} · ภาคเรียนที่ ${vm.courseMeta.term}/${vm.courseMeta.academicYear}`,
      })
    );
    fragment.append(courseCard);

    if (vm.isEmpty) {
      const emptyCard = createEl('section', { className: 'app-card', attrs: { 'data-role': 'student-course-empty' } });
      emptyCard.append(
        createEl('p', { className: 'app-muted mb-0', text: 'รายวิชานี้ยังไม่มีรายการประเมิน' })
      );
      fragment.append(emptyCard);
      resultsContainer.replaceChildren(fragment);
      return;
    }

    // Hero cumulative score card (3rd and final glass panel in Zone P)
    const heroCard = createEl('section', {
      className: 'app-card student-hero-card',
      attrs: { 'data-role': 'student-cumulative-card' },
    });
    heroCard.append(
      createEl('div', { className: 'app-stat-label', text: `คะแนนสะสม ${vm.courseMeta.subjectCode} (เฉพาะรายการที่ประเมินแล้ว)` }),
      createEl('div', {
        className: 'student-hero-score app-num',
        text: vm.cumulative.ratioDisplay,
        attrs: { 'data-role': 'student-cumulative-ratio' },
      })
    );

    const progressOuter = createEl('div', {
      className: 'student-progress-track',
      attrs: {
        role: 'progressbar',
        'aria-valuemin': '0',
        'aria-valuemax': String(vm.cumulative.assessedMax > 0 ? vm.cumulative.assessedMax : 100),
        'aria-valuenow': String(vm.cumulative.earned),
        'aria-label': vm.cumulative.progressAriaLabel,
      },
    });
    const progressFill = createEl('div', { className: 'student-progress-fill' });
    progressFill.style.width = `${vm.cumulative.progressPercent}%`;
    progressOuter.append(progressFill);
    heroCard.append(progressOuter);

    const heroSubParts = [];
    if (vm.cumulative.assessedMax > 0) {
      heroSubParts.push(`คิดเป็น ${vm.cumulative.percentDisplay} ของคะแนนเต็มที่ประเมินแล้ว`);
    } else {
      heroSubParts.push('ยังไม่มีรายการที่ได้รับคะแนนตัวเลข');
    }
    if (vm.cumulative.semesterMax !== null) {
      heroSubParts.push(`คะแนนเต็มตลอดภาคเรียน ${formatScoreDisplay(vm.cumulative.semesterMax)} คะแนน`);
    }
    heroCard.append(
      createEl('p', { className: 'app-muted mb-0 mt-2', text: heroSubParts.join(' · ') })
    );
    fragment.append(heroCard);

    // Category summary cards (4 colored borders per UI02 proposal §13)
    const catCard = createEl('section', { className: 'app-card' });
    catCard.append(createEl('h2', { className: 'app-section-title mb-3', text: 'สรุปคะแนนตามหมวด' }));
    const catGrid = createEl('div', { className: 'student-category-grid' });
    for (const cat of vm.categories) {
      const isUnpublished = cat.totalCount === 0;
      const box = createEl('div', {
        className: isUnpublished
          ? `app-stat-box student-cat-card student-cat-card--${cat.key} student-cat-card--empty`
          : `app-stat-box student-cat-card student-cat-card--${cat.key}`,
        attrs: { 'data-category-card': cat.key },
      });
      box.append(
        createEl('span', { className: 'app-stat-label', text: cat.label }),
        createEl('strong', {
          className: isUnpublished
            ? 'app-stat-value app-num student-cat-val--empty'
            : 'app-stat-value app-num',
          text: cat.ratioDisplay,
        }),
        createEl('span', {
          className: 'app-stat-detail',
          text: cat.totalCount > 0 ? `ประเมินแล้ว ${cat.gradedCount}/${cat.totalCount} รายการ` : 'ไม่มีรายการ',
        })
      );
      catGrid.append(box);
    }
    catCard.append(catGrid);
    fragment.append(catCard);

    // Expandable chapter details (zero notes/PII; status icon + label)
    const chapterCard = createEl('section', { className: 'app-card' });
    chapterCard.append(createEl('h2', { className: 'app-section-title mb-3', text: 'รายละเอียดคะแนนรายบทเรียน' }));
    const chapterStack = createEl('div', { className: 'app-page-stack' });

    for (const ch of vm.chapters) {
      const isOpen = state.expandedChapters.has(ch.key);
      const group = createEl('div', { className: 'app-structure-group' });
      const toggleBtn = createEl('button', {
        className: 'student-accordion-btn',
        attrs: {
          type: 'button',
          'aria-expanded': String(isOpen),
          'data-chapter-toggle': ch.key,
        },
      });
      const toggleTitle = createEl('span', { className: 'fw-semibold', text: ch.title });
      const toggleMeta = createEl('span', {
        className: 'app-num student-accordion-ratio',
        text: `${ch.ratioDisplay} ${isOpen ? '▴' : '▾'}`,
      });
      toggleBtn.append(toggleTitle, toggleMeta);
      toggleBtn.addEventListener('click', () => runner.toggleChapter(ch.key));
      group.append(toggleBtn);

      if (isOpen) {
        const list = createEl('div', { className: 'student-item-list' });
        for (const item of ch.items) {
          const row = createEl('article', {
            className: 'student-score-item',
            attrs: { 'data-published-item': item.assessmentId },
          });
          const topRow = createEl('div', { className: 'student-score-item-head' });
          const left = createEl('div');
          left.append(
            createEl('div', { className: 'fw-semibold', text: item.title }),
            createEl('div', { className: 'app-field-help', text: item.categoryLabel })
          );
          const badge = createEl('span', {
            className: `status-badge ${item.statusBadgeClass}`,
          });
          badge.append(
            createPublicIcon(item.statusIcon),
            document.createTextNode(item.statusLabel)
          );
          topRow.append(left, badge);
          row.append(topRow);

          const scoresLine = createEl('div', { className: 'student-score-numbers app-num' });
          scoresLine.append(
            createEl('span', { text: `คะแนนดิบ: ${item.rawDisplay}` }),
            createEl('span', { text: `ถ่วงน้ำหนัก: ${item.weightedDisplay}` })
          );
          row.append(scoresLine);
          list.append(row);
        }
        group.append(list);
      }

      chapterStack.append(group);
    }
    chapterCard.append(chapterStack);
    fragment.append(chapterCard);

    // Follow-up status-only card (missing / absent / resubmitted; NO notes)
    if (vm.followUpItems.length > 0) {
      const followCard = createEl('section', {
        className: 'app-card',
        attrs: { 'data-role': 'student-followup-card' },
      });
      followCard.append(
        createEl('h2', { className: 'app-section-title mb-3', text: 'รายการที่ต้องติดตาม' })
      );
      const list = createEl('ul', { className: 'student-followup-list' });
      for (const item of vm.followUpItems) {
        const li = createEl('li', { className: 'student-followup-item' });
        const badge = createEl('span', {
          className: `status-badge ${item.statusBadgeClass}`,
        });
        badge.append(
          createPublicIcon(item.statusIcon),
          document.createTextNode(item.statusLabel)
        );
        li.append(createEl('span', { className: 'fw-semibold', text: item.title }), badge);
        list.append(li);
      }
      followCard.append(list);
      fragment.append(followCard);
    }

    // Last updated footer note
    const metaFooter = createEl('section', { className: 'app-card student-updated-card' });
    const updatedRow = createEl('p', { className: 'app-muted student-updated-row mb-0' });
    updatedRow.append(
      createPublicIcon('circle-info', { className: 'student-alert-icon' }),
      createEl('span', {
        text: `ข้อมูล ณ ${vm.publishedAtDisplay} (เวลาประเทศไทย) · กด "รีเฟรชคะแนนล่าสุด" เพื่อดูคะแนนที่ครูบันทึกเพิ่ม`,
      })
    );
    metaFooter.append(updatedRow);
    fragment.append(metaFooter);

    resultsContainer.replaceChildren(fragment);
  }

  function mount() {
    mounted = true;
    if (progressController && !unsubscribeProgress) {
      unsubscribeProgress = progressController.subscribe((event) => {
        if (!mounted || event.scope !== 'student-lookup' || !contentOverlay) return;
        contentOverlay.update(event.snapshot);
      });
    }
    const state = runner.getState();
    if (state.loading && progressController && !progressController.isBusy('student-lookup')) {
      syncLookupProgressOp(state, { reason: 'loading' });
    }
    rootContainer = createEl('div', { className: 'app-page-stack student-portal-stack' });
    resultsContainer = createEl('div', {
      className: 'app-page-stack',
      attrs: { 'data-role': 'student-lookup-results', 'aria-live': 'polite' },
    });
    rootContainer.append(buildSearchCard(state), resultsContainer);
    renderResults(state);
    runner.preloadStructure();
    return rootContainer;
  }

  function unmount() {
    mounted = false;
    unsubscribeProgress?.();
    unsubscribeProgress = null;
    contentOverlay = null;
    if (progressController) {
      progressController.cancelScope('student-lookup');
      activeLookupOpId = null;
    }
  }

  return { mount, unmount, runner };
}
