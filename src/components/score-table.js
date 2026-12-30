import {
  SCORE_STATUS,
  calculateWeightedScore,
  formatScoreDisplay,
} from '../utils/score-calculator.js';
import {
  MAX_NOTE_LENGTH,
  SCORE_STATUS_META,
  formatScoreCellInputValue,
  getEffectiveCellEntry,
  getNextGridPosition,
  isCellDirty,
  isMultiCellClipboardText,
  parseScoreCellInput,
  validateCellNote,
} from '../utils/score-grid.js';

const CATEGORY_SHORT_LABELS = Object.freeze({
  work: 'งานเก็บ',
  quiz: 'สอบย่อย',
  midterm: 'กลางภาค',
  final: 'ปลายภาค',
});

export const SCORE_TABLE_ROW_OPTIONS = Object.freeze([20, 30, 50]);
export const DEFAULT_SCORE_TABLE_ROWS = 20;
export const SCORE_TABLE_ROWS_STORAGE_KEY = 'kt-score-table-rows';

const FALLBACK_HEADER_HEIGHT_PX = 64;
const FALLBACK_ROW_HEIGHT_PX = 86;
const FALLBACK_SCROLLBAR_PX = 18;
const FALLBACK_BORDER_VERTICAL_PX = 2;

export function normalizeScoreTableRows(value) {
  const parsed = typeof value === 'number' ? value : Number(String(value ?? '').trim());
  return SCORE_TABLE_ROW_OPTIONS.includes(parsed) ? parsed : DEFAULT_SCORE_TABLE_ROWS;
}

function getDefaultStorage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function getStoredScoreTableRows(storage = getDefaultStorage()) {
  try {
    return normalizeScoreTableRows(storage?.getItem(SCORE_TABLE_ROWS_STORAGE_KEY));
  } catch {
    return DEFAULT_SCORE_TABLE_ROWS;
  }
}

export function saveScoreTableRows(value, storage = getDefaultStorage()) {
  const normalized = normalizeScoreTableRows(value);
  try {
    storage?.setItem(SCORE_TABLE_ROWS_STORAGE_KEY, String(normalized));
  } catch {
    // Presentation preference only; switching still works when storage is blocked.
  }
  return normalized;
}

export function computeScoreTableMaxHeight({
  rowLimit,
  headerHeight = 0,
  rowHeights = [],
  horizontalScrollbarHeight = 0,
  borderVertical = FALLBACK_BORDER_VERTICAL_PX,
} = {}) {
  const limit = normalizeScoreTableRows(rowLimit);
  const totalRows = Array.isArray(rowHeights) ? rowHeights.length : 0;

  if (totalRows > 0 && totalRows <= limit) {
    return {
      rowLimit: limit,
      mode: 'fit-all',
      maxHeightPx: null,
    };
  }

  const sliceHeights = totalRows > 0 ? rowHeights.slice(0, limit) : [];
  const measuredHeader = Number.isFinite(headerHeight) && headerHeight > 0 ? headerHeight : 0;
  let measuredRows = 0;
  let validMeasuredCount = 0;
  for (const height of sliceHeights) {
    if (Number.isFinite(height) && height > 0) {
      measuredRows += height;
      validMeasuredCount += 1;
    }
  }

  const scrollbarPx =
    Number.isFinite(horizontalScrollbarHeight) && horizontalScrollbarHeight >= 0
      ? horizontalScrollbarHeight
      : 0;
  const borderPx =
    Number.isFinite(borderVertical) && borderVertical >= 0
      ? borderVertical
      : FALLBACK_BORDER_VERTICAL_PX;

  if (measuredHeader > 0 && validMeasuredCount === limit) {
    return {
      rowLimit: limit,
      mode: 'capped',
      maxHeightPx: Math.ceil(measuredHeader + measuredRows + scrollbarPx + borderPx),
    };
  }

  return {
    rowLimit: limit,
    mode: 'capped',
    maxHeightPx: Math.ceil(
      FALLBACK_HEADER_HEIGHT_PX +
        limit * FALLBACK_ROW_HEIGHT_PX +
        (scrollbarPx || FALLBACK_SCROLLBAR_PX) +
        borderPx
    ),
  };
}

function measureBorderVertical(wrapEl) {
  if (typeof globalThis.getComputedStyle !== 'function') {
    return FALLBACK_BORDER_VERTICAL_PX;
  }
  const style = globalThis.getComputedStyle(wrapEl);
  const top = Number.parseFloat(style.borderTopWidth) || 0;
  const bottom = Number.parseFloat(style.borderBottomWidth) || 0;
  return top + bottom;
}

function measureHorizontalScrollbarHeight(wrapEl, borderVertical) {
  if (
    typeof wrapEl.offsetHeight !== 'number' ||
    typeof wrapEl.clientHeight !== 'number' ||
    wrapEl.scrollWidth <= wrapEl.clientWidth
  ) {
    return 0;
  }
  return Math.max(0, wrapEl.offsetHeight - wrapEl.clientHeight - borderVertical);
}

export function applyScoreTableHeight(wrapEl, rowLimit) {
  if (!wrapEl) {
    return null;
  }
  const limit = normalizeScoreTableRows(rowLimit);
  const table = wrapEl.querySelector('.score-grid-table');
  const thead = table?.querySelector('thead');
  const rows = table ? Array.from(table.querySelectorAll('tbody tr')) : [];
  const borderVertical = measureBorderVertical(wrapEl);
  const horizontalScrollbarHeight = measureHorizontalScrollbarHeight(wrapEl, borderVertical);
  const headerHeight = thead ? thead.getBoundingClientRect().height : 0;
  const rowHeights = rows.map((row) => row.getBoundingClientRect().height);

  const layout = computeScoreTableMaxHeight({
    rowLimit: limit,
    headerHeight,
    rowHeights,
    horizontalScrollbarHeight,
    borderVertical,
  });

  wrapEl.dataset.tableRows = String(layout.rowLimit);
  wrapEl.dataset.tableHeightMode = layout.mode;
  if (layout.mode === 'fit-all' || layout.maxHeightPx === null) {
    wrapEl.classList.add('score-table-wrap--expanded-all');
    wrapEl.style.maxHeight = '';
    return layout;
  }

  wrapEl.classList.remove('score-table-wrap--expanded-all');
  wrapEl.style.maxHeight = `${layout.maxHeightPx}px`;

  // If capping the height introduced a vertical scrollbar that in turn caused a horizontal
  // scrollbar to appear, expand by the newly added horizontal scrollbar thickness once.
  const nextScrollbarHeight = measureHorizontalScrollbarHeight(wrapEl, borderVertical);
  if (nextScrollbarHeight > horizontalScrollbarHeight) {
    const adjusted = layout.maxHeightPx + Math.ceil(nextScrollbarHeight - horizontalScrollbarHeight);
    wrapEl.style.maxHeight = `${adjusted}px`;
    return {
      ...layout,
      maxHeightPx: adjusted,
    };
  }
  return layout;
}

export function syncScoreTableExpandControl(controlEl, activeRows) {
  if (!controlEl) {
    return;
  }
  const active = normalizeScoreTableRows(activeRows);
  for (const btn of controlEl.querySelectorAll('[data-action="set-score-table-rows"]')) {
    const value = normalizeScoreTableRows(btn.dataset.rows);
    const isSelected = value === active;
    btn.className = isSelected
      ? 'app-btn app-btn--sm app-btn--primary score-expand-btn'
      : 'app-btn app-btn--sm app-btn--secondary score-expand-btn';
    btn.setAttribute('aria-pressed', String(isSelected));
  }
}

export function buildScoreTableExpandControl({ activeRows, onChange }) {
  const active = normalizeScoreTableRows(activeRows);
  const group = createEl('div', {
    className: 'score-expand-control',
    attrs: {
      role: 'group',
      'aria-label': 'ขยายความสูงตารางแสดงจำนวนนักเรียน',
      'data-role': 'score-table-expand-control',
    },
  });
  group.append(
    createEl('span', {
      className: 'score-expand-label app-muted',
      text: 'ขยายตาราง',
    })
  );
  for (const count of SCORE_TABLE_ROW_OPTIONS) {
    const isSelected = count === active;
    const btn = createEl('button', {
      className: isSelected
        ? 'app-btn app-btn--sm app-btn--primary score-expand-btn'
        : 'app-btn app-btn--sm app-btn--secondary score-expand-btn',
      text: `${count} คน`,
      attrs: {
        type: 'button',
        'aria-pressed': String(isSelected),
        'data-action': 'set-score-table-rows',
        'data-rows': String(count),
      },
    });
    btn.addEventListener('click', () => {
      if (typeof onChange === 'function') {
        onChange(count);
      }
    });
    group.append(btn);
  }
  return group;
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

export function buildCellKey(studentId, assessmentId) {
  return `${studentId}::${assessmentId}`;
}

export function updateScoreCellMetaElement(metaEl, { entry, assessment, dirty, invalidError }) {
  metaEl.replaceChildren();

  if (invalidError) {
    metaEl.append(
      createEl('span', {
        className: 'score-cell-tag score-cell-tag--error',
        text: 'ค่าไม่ถูกต้อง',
      })
    );
    return;
  }

  if (entry.status === SCORE_STATUS.GRADED && entry.rawScore !== null) {
    const weighted = calculateWeightedScore(entry.rawScore, assessment.rawMax, assessment.weightedMax);
    metaEl.append(
      createEl('span', {
        className: 'score-cell-weighted app-num',
        text: `${formatScoreDisplay(weighted)}/${formatScoreDisplay(assessment.weightedMax)}`,
      })
    );
  } else if (entry.status !== SCORE_STATUS.PENDING) {
    const meta = SCORE_STATUS_META[entry.status];
    metaEl.append(
      createEl('span', {
        className: `score-cell-tag score-cell-tag--status`,
        text: meta?.shortLabel || entry.status,
      })
    );
  } else {
    metaEl.append(
      createEl('span', {
        className: 'score-cell-weighted app-muted',
        text: 'รอตรวจ',
      })
    );
  }

  if (dirty) {
    metaEl.append(
      createEl('span', {
        className: 'score-cell-tag score-cell-tag--dirty',
        text: 'แก้ไข',
      })
    );
  }

  if (entry.privateNote) {
    const noteText = 'โน้ต';
    metaEl.append(
      createEl('span', {
        className: 'score-cell-tag score-cell-tag--note',
        text: noteText,
      })
    );
  }
}

export function updateRowSummaryCells(summaryTd, summary) {
  summaryTd.replaceChildren();
  summaryTd.append(
    createEl('div', {
      className: 'app-num fw-semibold',
      text: summary.ratioDisplay,
    })
  );
  const subParts = [];
  if (summary.assessedMax > 0) {
    subParts.push(summary.percentDisplay);
  }
  if (summary.followUpCount > 0) {
    subParts.push(`ติดตาม ${summary.followUpCount}`);
  }
  if (summary.isRowDirty) {
    subParts.push(`แก้ ${summary.dirtyCount} ช่อง`);
  }
  if (subParts.length > 0) {
    summaryTd.append(
      createEl('div', {
        className: 'score-row-sub app-muted',
        text: subParts.join(' · '),
      })
    );
  }
}

export function buildEditableScoreTable({
  visibleStudents,
  visibleAssessments,
  getEditState,
  invalidCells,
  saving,
  onBulkStudentChange,
  getRowSummary,
  onCommitCellText,
  onInvalidCellText,
  onCellInputTyping,
  onOpenCellEditor,
  onMultiCellPaste,
}) {
  const wrap = createEl('div', {
    className: 'table-scroll-x score-table-wrap',
    attrs: { 'data-role': 'score-table-wrap' },
  });

  const table = createEl('table', {
    className: 'app-table score-grid-table',
    attrs: { 'aria-label': 'ตารางกรอกคะแนนนักเรียน' },
  });

  const thead = createEl('thead');
  const headRow = createEl('tr');

  headRow.append(
    createEl('th', {
      className: 'score-sticky-col score-sticky-col--num',
      text: 'เลขที่',
      attrs: { scope: 'col' },
    }),
    createEl('th', {
      className: 'score-sticky-col score-sticky-col--id',
      text: 'รหัส',
      attrs: { scope: 'col' },
    }),
    createEl('th', {
      className: 'score-sticky-col score-sticky-col--name',
      text: 'ชื่อ-นามสกุล',
      attrs: { scope: 'col' },
    })
  );

  for (const assessment of visibleAssessments) {
    const th = createEl('th', {
      className: 'score-col-header',
      attrs: { scope: 'col', 'data-assessment-col': assessment.id },
    });
    const titleEl = createEl('div', {
      className: 'score-col-title',
      text: assessment.title,
    });
    const catLabel = CATEGORY_SHORT_LABELS[assessment.category] || assessment.category;
    const scaleEl = createEl('div', {
      className: 'score-col-scale app-num',
      text: `${catLabel} · เต็ม ${formatScoreDisplay(assessment.rawMax)} (ถ่วง ${formatScoreDisplay(assessment.weightedMax)})`,
    });
    th.append(titleEl, scaleEl);
    headRow.append(th);
  }

  headRow.append(
    createEl('th', {
      className: 'score-summary-header',
      text: 'รวมประเมินแล้ว',
      attrs: { scope: 'col' },
    })
  );

  thead.append(headRow);
  table.append(thead);

  const tbody = createEl('tbody');

  function focusGridInput(nextPos) {
    if (!nextPos) {
      return;
    }
    const target = tbody.querySelector(
      `input[data-row-index="${nextPos.rowIndex}"][data-col-index="${nextPos.colIndex}"]`
    );
    if (target) {
      target.focus();
      if (typeof target.select === 'function') {
        target.select();
      }
    }
  }

  const rowCount = visibleStudents.length;
  const colCount = visibleAssessments.length;

  visibleStudents.forEach((student, rowIndex) => {
    const summary = getRowSummary(student);
    const tr = createEl('tr', {
      className: summary.isRowDirty ? 'score-row-dirty' : '',
      attrs: { 'data-student-row': student.studentId },
    });

    const nameCell = createEl('td', { className: 'score-sticky-col score-sticky-col--name' });
    if (onBulkStudentChange) {
      const checkbox = createEl('input', {
        className: 'form-check-input score-bulk-checkbox',
        attrs: {
          type: 'checkbox',
          'aria-label': `เลือก ${student.fullName} (${student.studentId})`,
          'data-bulk-student': student.studentId,
          ...(saving ? { disabled: 'disabled' } : {}),
        },
      });
      checkbox.addEventListener('change', () =>
        onBulkStudentChange(student.studentId, checkbox.checked)
      );
      const label = createEl('label', { className: 'score-bulk-student-label' });
      label.append(checkbox, createEl('span', { text: student.fullName }));
      nameCell.append(label);
    } else {
      nameCell.textContent = student.fullName;
    }

    tr.append(
      createEl('td', {
        className: 'score-sticky-col score-sticky-col--num app-num',
        text: String(student.number),
      }),
      createEl('td', {
        className: 'score-sticky-col score-sticky-col--id app-num',
        text: student.studentId,
      }),
      nameCell
    );

    visibleAssessments.forEach((assessment, colIndex) => {
      const cellKey = buildCellKey(student.studentId, assessment.id);
      const initialEditState = getEditState();
      const entry = getEffectiveCellEntry(initialEditState, student.studentId, assessment.id);
      const dirty = isCellDirty(initialEditState, student.studentId, assessment.id);
      const invalidInfo = invalidCells.get(cellKey) || null;

      const tdClasses = ['score-cell'];
      if (dirty) {
        tdClasses.push('score-cell--dirty');
      }
      if (invalidInfo) {
        tdClasses.push('score-cell--invalid');
      } else if (entry.status !== SCORE_STATUS.GRADED && entry.status !== SCORE_STATUS.PENDING) {
        tdClasses.push('score-cell--non-graded');
      }

      const td = createEl('td', {
        className: tdClasses.join(' '),
        attrs: {
          'data-cell-key': cellKey,
        },
      });

      const controlRow = createEl('div', { className: 'score-cell-controls' });

      const inputAttrs = {
        type: 'text',
        inputmode: 'decimal',
        autocomplete: 'off',
        spellcheck: 'false',
        'aria-label': `คะแนน ${student.fullName} รายการ ${assessment.title} (เต็ม ${formatScoreDisplay(assessment.rawMax)})`,
        'data-row-index': rowIndex,
        'data-col-index': colIndex,
        'data-student-id': student.studentId,
        'data-assessment-id': assessment.id,
        placeholder:
          entry.status === SCORE_STATUS.PENDING
            ? '—'
            : SCORE_STATUS_META[entry.status]?.shortLabel || '—',
      };
      if (saving) {
        inputAttrs.disabled = 'disabled';
      }
      if (invalidInfo) {
        inputAttrs['aria-invalid'] = 'true';
      }

      const input = createEl('input', {
        className: `form-control app-input score-cell-input app-num${invalidInfo ? ' is-invalid' : ''}`,
        attrs: inputAttrs,
      });
      input.value = invalidInfo ? invalidInfo.rawText : formatScoreCellInputValue(entry);

      const metaEl = createEl('div', {
        className: 'score-cell-meta',
        attrs: { 'data-cell-meta': cellKey },
      });
      updateScoreCellMetaElement(metaEl, {
        entry,
        assessment,
        dirty,
        invalidError: invalidInfo?.error || null,
      });

      function commitInputValue() {
        const rawText = input.value;
        // If input is blank while cell is already a non-graded status (e.g. absent), don't wipe status on mere blur unless user edited text!
        const currentEntry = getEffectiveCellEntry(getEditState(), student.studentId, assessment.id);
        if (
          rawText.trim() === '' &&
          currentEntry.status !== SCORE_STATUS.GRADED &&
          currentEntry.status !== SCORE_STATUS.PENDING &&
          !invalidCells.has(cellKey) &&
          input.dataset.userTyped !== 'true'
        ) {
          return true;
        }

        const parsed = parseScoreCellInput(rawText, assessment);
        if (!parsed.valid) {
          input.classList.add('is-invalid');
          input.setAttribute('aria-invalid', 'true');
          td.classList.add('score-cell--invalid');
          onInvalidCellText({
            cellKey,
            student,
            assessment,
            rawText,
            error: parsed.error,
            metaEl,
          });
          return false;
        }

        input.classList.remove('is-invalid');
        input.removeAttribute('aria-invalid');
        td.classList.remove('score-cell--invalid');
        input.dataset.userTyped = 'false';

        const updated = onCommitCellText({
          cellKey,
          student,
          assessment,
          parsedValue: parsed.value,
          td,
          input,
          metaEl,
          tr,
        });
        return updated;
      }

      input.addEventListener('input', () => {
        input.dataset.userTyped = 'true';
        const check = parseScoreCellInput(input.value, assessment);
        if (invalidCells.has(cellKey) && check.valid) {
          input.classList.remove('is-invalid');
          input.removeAttribute('aria-invalid');
          td.classList.remove('score-cell--invalid');
        }
        if (typeof onCellInputTyping === 'function') {
          onCellInputTyping({
            cellKey,
            rawText: input.value,
            isValid: check.valid,
            student,
            assessment,
          });
        }
      });

      input.addEventListener('change', () => {
        commitInputValue();
      });

      input.addEventListener('keydown', (event) => {
        if (event.key === 'F2' || (event.altKey && event.key === 'Enter')) {
          event.preventDefault();
          onOpenCellEditor({ student, assessment, rowIndex, colIndex });
          return;
        }

        if (event.key === 'Enter') {
          event.preventDefault();
          if (commitInputValue()) {
            focusGridInput(
              getNextGridPosition({
                rowIndex,
                colIndex,
                rowCount,
                colCount,
                key: 'Enter',
                shiftKey: event.shiftKey,
              })
            );
          }
          return;
        }

        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          if (commitInputValue()) {
            focusGridInput(
              getNextGridPosition({
                rowIndex,
                colIndex,
                rowCount,
                colCount,
                key: event.key,
              })
            );
          }
          return;
        }

        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          const atStart = input.selectionStart === 0 && input.selectionEnd === 0;
          const atEnd =
            input.selectionStart === input.value.length &&
            input.selectionEnd === input.value.length;
          const shouldMove =
            event.altKey ||
            event.ctrlKey ||
            input.value.length === 0 ||
            (event.key === 'ArrowLeft' && atStart) ||
            (event.key === 'ArrowRight' && atEnd);
          if (shouldMove) {
            event.preventDefault();
            if (commitInputValue()) {
              focusGridInput(
                getNextGridPosition({
                  rowIndex,
                  colIndex,
                  rowCount,
                  colCount,
                  key: event.key,
                })
              );
            }
          }
          return;
        }

        if (event.key === 'Tab') {
          const nextPos = getNextGridPosition({
            rowIndex,
            colIndex,
            rowCount,
            colCount,
            key: 'Tab',
            shiftKey: event.shiftKey,
          });
          if (nextPos) {
            event.preventDefault();
            if (commitInputValue()) {
              focusGridInput(nextPos);
            }
          } else {
            commitInputValue();
          }
        }
      });

      input.addEventListener('paste', (event) => {
        const text = event.clipboardData?.getData('text/plain') || '';
        if (!text) {
          return;
        }
        if (isMultiCellClipboardText(text)) {
          event.preventDefault();
          onMultiCellPaste({
            text,
            startRowIndex: rowIndex,
            startColIndex: colIndex,
          });
          return;
        }
        // Single-cell copy from Excel often ends with \r\n: insert cleaned value cleanly.
        if (text.includes('\r') || text.includes('\n')) {
          event.preventDefault();
          input.value = text.replace(/[\r\n]+$/, '').trim();
          input.dataset.userTyped = 'true';
          commitInputValue();
        }
      });

      const detailBtnAttrs = {
        type: 'button',
        'aria-label': `ตั้งค่าสถานะและหมายเหตุ ${student.fullName} รายการ ${assessment.title}`,
        title: 'สถานะและหมายเหตุ (F2)',
        'data-action': 'open-cell-editor',
        'data-student-id': student.studentId,
        'data-assessment-id': assessment.id,
      };
      if (saving) {
        detailBtnAttrs.disabled = 'disabled';
      }
      const detailBtn = createEl('button', {
        className: 'app-btn app-btn--secondary score-cell-detail-btn',
        text: '⋯',
        attrs: detailBtnAttrs,
      });
      detailBtn.addEventListener('click', () => {
        onOpenCellEditor({ student, assessment, rowIndex, colIndex });
      });

      controlRow.append(input, detailBtn);
      td.append(controlRow, metaEl);
      tr.append(td);
    });

    const summaryTd = createEl('td', {
      className: 'score-summary-cell',
      attrs: { 'data-summary-student': student.studentId },
    });
    updateRowSummaryCells(summaryTd, summary);
    tr.append(summaryTd);

    tbody.append(tr);
  });

  table.append(tbody);
  wrap.append(table);
  return wrap;
}

export function buildCellDetailEditorPanel({
  student,
  assessment,
  currentEntry,
  onApply,
  onClose,
}) {
  const panel = createEl('section', {
    className: 'app-form-panel score-detail-dialog',
    attrs: {
      role: 'dialog',
      'aria-labelledby': 'cell-detail-heading',
      'data-role': 'cell-detail-dialog',
    },
  });

  panel.append(
    createEl('h3', {
      className: 'app-subsection-title',
      text: `รายละเอียดช่องคะแนน · ${student.fullName} (${student.studentId}) — ${assessment.title}`,
      attrs: { id: 'cell-detail-heading', tabindex: '-1' },
    }),
    createEl('p', {
      className: 'app-field-help mb-3',
      text: `คะแนนดิบเต็ม ${formatScoreDisplay(assessment.rawMax)} คะแนน (ถ่วงน้ำหนักเต็ม ${formatScoreDisplay(assessment.weightedMax)} คะแนน) · สถานะที่ยังไม่ประเมินจะตั้งค่าคะแนนเป็นว่าง (null) อัตโนมัติ`,
    })
  );

  const errorBox = createEl('div', {
    className: 'app-alert app-alert--error mb-3 d-none',
    attrs: { role: 'alert', 'data-role': 'cell-detail-error' },
  });
  panel.append(errorBox);

  const form = createEl('form', { attrs: { novalidate: 'novalidate' } });
  const formGrid = createEl('div', { className: 'app-form-grid' });

  // Status select
  const statusField = createEl('div', { className: 'app-field' });
  const statusId = 'cell-detail-status';
  statusField.append(
    createEl('label', { className: 'app-label', text: 'สถานะคะแนน', attrs: { for: statusId } })
  );
  const statusSelect = createEl('select', {
    className: 'form-select app-input',
    attrs: { id: statusId, name: 'status' },
  });
  for (const meta of Object.values(SCORE_STATUS_META)) {
    const opt = createEl('option', { text: meta.label, attrs: { value: meta.value } });
    if (meta.value === currentEntry.status) {
      opt.selected = true;
    }
    statusSelect.append(opt);
  }
  statusField.append(statusSelect);

  // Raw score input
  const rawField = createEl('div', { className: 'app-field' });
  const rawId = 'cell-detail-raw';
  rawField.append(
    createEl('label', {
      className: 'app-label',
      text: `คะแนนดิบ (0 ถึง ${formatScoreDisplay(assessment.rawMax)})`,
      attrs: { for: rawId },
    })
  );
  const rawInput = createEl('input', {
    className: 'form-control app-input app-num',
    attrs: {
      id: rawId,
      type: 'text',
      inputmode: 'decimal',
      autocomplete: 'off',
      placeholder: 'เช่น 0 หรือ 18.5',
    },
  });
  rawInput.value = formatScoreCellInputValue(currentEntry);
  const rawHelp = createEl('p', {
    className: 'app-field-help',
    text: 'หากเปลี่ยนเป็นสถานะอื่นที่ไม่ใช่ "ประเมินแล้ว" ระบบจะล้างคะแนนดิบเป็นค่าว่าง (null)',
  });
  rawField.append(rawInput, rawHelp);

  function syncRawInputState() {
    const isGraded = statusSelect.value === SCORE_STATUS.GRADED;
    rawInput.disabled = !isGraded;
    if (!isGraded) {
      rawInput.value = '';
    }
  }
  syncRawInputState();
  statusSelect.addEventListener('change', syncRawInputState);

  // Teacher note (never shown to students; the public lookup does not return it)
  const privateField = createEl('div', { className: 'app-field' });
  const privateId = 'cell-detail-private-note';
  privateField.append(
    createEl('label', {
      className: 'app-label',
      text: 'หมายเหตุของครู (เฉพาะครู นักเรียนไม่เห็น)',
      attrs: { for: privateId },
    })
  );
  const privateInput = createEl('input', {
    className: 'form-control app-input',
    attrs: {
      id: privateId,
      type: 'text',
      maxlength: MAX_NOTE_LENGTH,
      placeholder: 'เว้นว่างได้ เช่น ตรวจคำนวณซ้ำแล้ว',
    },
  });
  privateInput.value = currentEntry.privateNote || '';
  privateField.append(privateInput);

  formGrid.append(statusField, rawField, privateField);
  form.append(formGrid);

  const actions = createEl('div', { className: 'app-actions mt-3' });
  const applyBtn = createEl('button', {
    className: 'app-btn app-btn--primary',
    text: 'ใช้ค่านี้ในตาราง',
    attrs: { type: 'submit', 'data-action': 'apply-cell-detail' },
  });
  const cancelBtn = createEl('button', {
    className: 'app-btn app-btn--secondary',
    text: 'ปิด',
    attrs: { type: 'button', 'data-action': 'close-cell-detail' },
  });
  cancelBtn.addEventListener('click', onClose);
  actions.append(applyBtn, cancelBtn);
  form.append(actions);

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    errorBox.classList.add('d-none');
    errorBox.textContent = '';

    const selectedStatus = statusSelect.value;
    let rawScore = null;
    if (selectedStatus === SCORE_STATUS.GRADED) {
      if (rawInput.value.trim() === '') {
        errorBox.textContent = 'สถานะประเมินแล้วต้องระบุคะแนนดิบ (รวมถึง 0)';
        errorBox.classList.remove('d-none');
        rawInput.focus();
        return;
      }
      const parsed = parseScoreCellInput(rawInput.value, assessment);
      if (!parsed.valid || parsed.value.status !== SCORE_STATUS.GRADED) {
        errorBox.textContent = parsed.error || 'กรุณาระบุคะแนนดิบที่ถูกต้อง';
        errorBox.classList.remove('d-none');
        rawInput.focus();
        return;
      }
      rawScore = parsed.value.rawScore;
    }

    const privateCheck = validateCellNote(privateInput.value, 'หมายเหตุส่วนตัวครู');
    if (!privateCheck.valid) {
      errorBox.textContent = privateCheck.error;
      errorBox.classList.remove('d-none');
      privateInput.focus();
      return;
    }

    onApply({
      rawScore,
      status: selectedStatus,
      publicNote: '',
      privateNote: privateCheck.value,
    });
  });

  panel.append(form);
  return panel;
}

export function buildPastePreviewDialog({ preview, onConfirm, onCancel }) {
  const dialog = createEl('section', {
    className: `app-form-panel score-paste-dialog${preview.hasErrors ? ' score-paste-dialog--error' : ''}`,
    attrs: {
      role: 'dialog',
      'aria-labelledby': 'paste-preview-heading',
      'data-role': 'paste-preview-dialog',
    },
  });

  dialog.append(
    createEl('h3', {
      className: 'app-subsection-title',
      text: `ตรวจสอบก่อนวางข้อมูลหลายเซลล์ (${preview.rowCount} แถว × ${preview.colCount} คอลัมน์)`,
      attrs: { id: 'paste-preview-heading', tabindex: '-1' },
    })
  );

  const anchorText = preview.startStudent && preview.startAssessment
    ? `ตำแหน่งเริ่มต้น: เลขที่ ${preview.startStudent.number} ${preview.startStudent.fullName} · คอลัมน์ "${preview.startAssessment.title}"`
    : 'ไม่พบตำแหน่งเริ่มต้นที่ถูกต้อง';
  dialog.append(createEl('p', { className: 'app-muted mb-2', text: anchorText }));

  const summaryBar = createEl('div', { className: 'app-import-summary mb-3' });
  summaryBar.append(
    createEl('span', {
      className: 'status-badge status-badge--info',
      text: `ทั้งหมด ${preview.totalCells} ช่อง`,
    }),
    createEl('span', {
      className: 'status-badge status-badge--success',
      text: `เปลี่ยนแปลง ${preview.changedCount} ช่อง`,
    })
  );
  if (preview.outOfBoundsCount > 0) {
    summaryBar.append(
      createEl('span', {
        className: 'status-badge status-badge--error',
        text: `เกินขอบเขต ${preview.outOfBoundsCount} ช่อง (บล็อกการวาง)`,
      })
    );
  }
  if (preview.invalidCount > 0) {
    summaryBar.append(
      createEl('span', {
        className: 'status-badge status-badge--error',
        text: `ค่าไม่ถูกต้อง ${preview.invalidCount} ช่อง (บล็อกการวาง)`,
      })
    );
  }
  dialog.append(summaryBar);

  if (preview.hasErrors) {
    const errBox = createEl('div', {
      className: 'app-alert app-alert--error mb-3',
      attrs: { role: 'alert' },
    });
    errBox.append(
      createEl('p', {
        className: 'app-alert-title mb-2',
        text: 'ไม่สามารถวางข้อมูลชุดนี้ได้ กรุณาตรวจสอบขอบเขตหรือแก้ไขค่าที่ผิดก่อนวางใหม่ (ระบบไม่ตัดข้อมูลทิ้งอัตโนมัติ)',
      })
    );
    const list = createEl('ul', { className: 'mb-0 ps-3' });
    const shownErrors = preview.errors.slice(0, 8);
    for (const err of shownErrors) {
      const targetInfo = err.assessmentTitle
        ? ` (${err.studentId || 'แถวเกิน'} / ${err.assessmentTitle})`
        : '';
      list.append(
        createEl('li', {
          text: `แถวที่ ${err.pasteRow} คอลัมน์ที่ ${err.pasteCol}${targetInfo}: "${err.rawText}" — ${err.reason}`,
        })
      );
    }
    if (preview.errors.length > shownErrors.length) {
      list.append(
        createEl('li', {
          text: `...และอีก ${preview.errors.length - shownErrors.length} รายการ`,
        })
      );
    }
    errBox.append(list);
    dialog.append(errBox);
  } else if (preview.changedCount === 0) {
    dialog.append(
      createEl('div', {
        className: 'app-alert app-alert--info mb-3',
        text: 'ข้อมูลที่วางเหมือนกับคะแนนที่มีอยู่ในตารางทั้งหมด ไม่มีช่องที่เปลี่ยนแปลง',
      })
    );
  }

  // Show compact preview matrix (first 10 rows)
  const previewWrap = createEl('div', { className: 'table-scroll-x mb-3' });
  const previewTable = createEl('table', { className: 'app-table' });
  const pHead = createEl('thead');
  const pHeadRow = createEl('tr');
  pHeadRow.append(createEl('th', { text: 'นักเรียน' }));
  for (let c = 0; c < preview.colCount; c += 1) {
    const colAsmt = preview.targetAssessments[c];
    pHeadRow.append(
      createEl('th', {
        text: colAsmt ? `${colAsmt.title} (/${formatScoreDisplay(colAsmt.rawMax)})` : `คอลัมน์เกิน #${c + 1}`,
      })
    );
  }
  pHead.append(pHeadRow);
  previewTable.append(pHead);

  const pBody = createEl('tbody');
  const shownRows = preview.previewRows.slice(0, 10);
  for (const row of shownRows) {
    const tr = createEl('tr');
    tr.append(
      createEl('td', {
        text: row.studentId ? `${row.studentNumber}. ${row.studentName}` : row.studentName,
      })
    );
    for (const cell of row.cells) {
      const td = createEl('td', { className: 'app-num' });
      if (cell.status === 'changed') {
        td.textContent = `${cell.previousDisplay} → ${cell.nextDisplay}`;
      } else if (cell.status === 'unchanged') {
        td.textContent = `${cell.nextDisplay} (เดิม)`;
      } else {
        td.className = 'app-field-error';
        td.textContent = `"${cell.rawText}" (${cell.status === 'out_of_bounds' ? 'เกินขอบเขต' : 'ผิดกฎ'})`;
      }
      tr.append(td);
    }
    pBody.append(tr);
  }
  previewTable.append(pBody);
  previewWrap.append(previewTable);
  dialog.append(previewWrap);

  if (preview.previewRows.length > shownRows.length) {
    dialog.append(
      createEl('p', {
        className: 'app-field-help mb-3',
        text: `แสดงตัวอย่าง 10 แถวแรกจากทั้งหมด ${preview.previewRows.length} แถว`,
      })
    );
  }

  const actions = createEl('div', { className: 'app-actions' });
  const confirmAttrs = { type: 'button', 'data-action': 'confirm-paste' };
  if (!preview.canApply) {
    confirmAttrs.disabled = 'disabled';
    confirmAttrs['aria-disabled'] = 'true';
  }
  const confirmBtn = createEl('button', {
    className: 'app-btn app-btn--primary',
    text: `ยืนยันวางคะแนน (${preview.changedCount} ช่อง)`,
    attrs: confirmAttrs,
  });
  confirmBtn.addEventListener('click', () => {
    if (preview.canApply) {
      onConfirm();
    }
  });

  const cancelBtn = createEl('button', {
    className: 'app-btn app-btn--secondary',
    text: 'ยกเลิกการวาง',
    attrs: { type: 'button', 'data-action': 'cancel-paste' },
  });
  cancelBtn.addEventListener('click', onCancel);

  actions.append(confirmBtn, cancelBtn);
  dialog.append(actions);
  return dialog;
}

export function buildConflictComparisonPanel({
  conflictItems,
  saving,
  onUseServerRow,
  onUseServerAll,
  onReloadRoom,
}) {
  const panel = createEl('section', {
    className: 'app-alert app-alert--error score-conflict-panel',
    attrs: {
      role: 'alert',
      'data-role': 'conflict-panel',
    },
  });

  panel.append(
    createEl('h3', {
      className: 'app-subsection-title mb-2',
      text: `พบการแก้ไขจากหน้าต่างอื่น (${conflictItems.length} คน) — ระบบหยุดบันทึกเพื่อป้องกันการเขียนทับข้อมูล`,
      attrs: { tabindex: '-1', id: 'conflict-panel-heading' },
    }),
    createEl('p', {
      className: 'mb-3',
      text: 'ค่าที่คุณแก้ในแท็บนี้ยังคงอยู่ด้านล่าง กรุณาเปรียบเทียบกับค่าล่าสุดบนเซิร์ฟเวอร์ แล้วเลือกใช้ค่าล่าสุดจากเซิร์ฟเวอร์ก่อนแก้ไขเพิ่มเติมหากจำเป็น',
    })
  );

  for (const item of conflictItems) {
    const card = createEl('div', {
      className: 'score-conflict-card mb-3',
      attrs: { 'data-conflict-student': item.studentId },
    });

    const head = createEl('div', { className: 'app-section-header mb-2' });
    head.append(
      createEl('div', {
        className: 'fw-semibold',
        text: `เลขที่ ${item.studentNumber} · ${item.studentId} ${item.studentName} (เวอร์ชันในแท็บนี้ v${item.expectedVersion} → เซิร์ฟเวอร์ v${item.serverVersion})`,
      })
    );

    const rowBtnAttrs = {
      type: 'button',
      'data-action': 'resolve-conflict-server',
      'data-student-id': item.studentId,
    };
    if (saving) {
      rowBtnAttrs.disabled = 'disabled';
    }
    const useRowBtn = createEl('button', {
      className: 'app-btn app-btn--primary app-btn--sm',
      text: 'ใช้ค่าล่าสุดจากเซิร์ฟเวอร์ (แถวนี้)',
      attrs: rowBtnAttrs,
    });
    useRowBtn.addEventListener('click', () => onUseServerRow(item.studentId));
    head.append(useRowBtn);
    card.append(head);

    const wrap = createEl('div', { className: 'table-scroll-x' });
    const table = createEl('table', { className: 'app-table' });
    const thead = createEl('thead');
    const hRow = createEl('tr');
    hRow.append(
      createEl('th', { text: 'รายการประเมิน' }),
      createEl('th', { text: 'ค่าที่แก้ในแท็บนี้' }),
      createEl('th', { text: 'ค่าล่าสุดบนเซิร์ฟเวอร์' })
    );
    thead.append(hRow);
    table.append(thead);

    const tbody = createEl('tbody');
    for (const cell of item.cells) {
      const tr = createEl('tr');
      tr.append(
        createEl('td', { text: cell.assessmentTitle }),
        createEl('td', {
          className: 'app-num',
          text: cell.localNotesSummary
            ? `${cell.localDisplay} (${cell.localNotesSummary})`
            : cell.localDisplay,
        }),
        createEl('td', {
          className: 'app-num fw-semibold',
          text: cell.serverNotesSummary
            ? `${cell.serverDisplay} (${cell.serverNotesSummary})`
            : cell.serverDisplay,
        })
      );
      tbody.append(tr);
    }
    table.append(tbody);
    wrap.append(table);
    card.append(wrap);
    panel.append(card);
  }

  const actions = createEl('div', { className: 'app-actions' });
  const useAllAttrs = { type: 'button', 'data-action': 'resolve-all-conflicts-server' };
  const reloadAttrs = { type: 'button', 'data-action': 'reload-room-server' };
  if (saving) {
    useAllAttrs.disabled = 'disabled';
    reloadAttrs.disabled = 'disabled';
  }
  const useAllBtn = createEl('button', {
    className: 'app-btn app-btn--primary',
    text: 'ใช้ค่าล่าสุดจากเซิร์ฟเวอร์ทุกแถวที่ชน (คงแถวอื่นที่ยังไม่บันทึก)',
    attrs: useAllAttrs,
  });
  useAllBtn.addEventListener('click', onUseServerAll);

  const reloadBtn = createEl('button', {
    className: 'app-btn app-btn--secondary',
    text: 'โหลดข้อมูลล่าสุดทั้งห้อง',
    attrs: reloadAttrs,
  });
  reloadBtn.addEventListener('click', onReloadRoom);

  actions.append(useAllBtn, reloadBtn);
  panel.append(actions);
  return panel;
}
