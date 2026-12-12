import {
  COURSE_EXAM_CHAPTER_KEY,
  ROUNDING_MODES,
  SCORE_STATUS,
  calculateStudentScores,
  calculateWeightedScore,
  formatScoreDisplay,
  normalizeDecimalNoise,
  roundScore,
  summarizeStructurePlan,
  validateScoreEntry,
} from './score-calculator.js';
import {
  evaluateFinalGrade,
  evaluateGradeConfirmationStatus,
} from './grade-calculator.js';
import {
  SCORE_STATUS_META,
  normalizeDraftEntry,
} from './score-grid.js';

export const EXPORT_SOURCES = Object.freeze({
  PUBLISHED: 'published',
  DRAFT: 'draft',
});

export const EXPORT_FORMATS = Object.freeze({
  XLSX: 'xlsx',
  CSV: 'csv',
});

export const MAX_COLUMN_LABEL_LENGTH = 80;
export const MAX_WORKSHEET_NAME_LENGTH = 31;
export const MAX_EXPORT_COLUMNS = 200;
export const PREVIEW_ROW_LIMIT = 10;

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/;
const STRIP_CONTROL_PATTERN = /[\u0000-\u001f\u007f]+/g;
const LEADING_CONTROL_PATTERN = /^[\u0000-\u001f\u007f]/;
const FORMULA_PREFIX_PATTERN = /^\s*[=+\-@]/;
const WORKSHEET_FORBIDDEN_PATTERN = /[\\/?*[\]:]/g;
const FILENAME_FORBIDDEN_PATTERN = /[<>:"/\\|?*\u0000-\u001f\u007f]/g;

const CATEGORY_SUMMARY_DEFS = Object.freeze([
  { fieldId: 'category:work', category: 'work', defaultLabel: 'รวมงานเก็บ' },
  { fieldId: 'category:quiz', category: 'quiz', defaultLabel: 'รวมสอบย่อย' },
  { fieldId: 'category:midterm', category: 'midterm', defaultLabel: 'รวมสอบกลางภาค' },
  { fieldId: 'category:final', category: 'final', defaultLabel: 'รวมสอบปลายภาค' },
]);

const IDENTITY_FIELD_DEFS = Object.freeze([
  {
    fieldId: 'student:number',
    variant: 'value',
    defaultLabel: 'เลขที่',
    groupKey: 'identity',
    groupTitle: 'ข้อมูลนักเรียน',
    valueType: 'number',
    active: true,
  },
  {
    fieldId: 'student:studentId',
    variant: 'value',
    defaultLabel: 'รหัสนักเรียน',
    groupKey: 'identity',
    groupTitle: 'ข้อมูลนักเรียน',
    valueType: 'string_id',
    active: true,
  },
  {
    fieldId: 'student:fullName',
    variant: 'value',
    defaultLabel: 'ชื่อ-นามสกุล',
    groupKey: 'identity',
    groupTitle: 'ข้อมูลนักเรียน',
    valueType: 'text',
    active: true,
  },
  {
    fieldId: 'student:classroom',
    variant: 'value',
    defaultLabel: 'ห้องเรียน',
    groupKey: 'identity',
    groupTitle: 'ข้อมูลนักเรียน',
    valueType: 'text',
    active: true,
  },
]);

const OVERALL_SUMMARY_DEFS = Object.freeze([
  {
    fieldId: 'summary:totalEarned',
    variant: 'value',
    defaultLabel: 'คะแนนรวมทั้งหมด',
    groupKey: 'overall_summary',
    groupTitle: 'สรุปคะแนนรวมและเกรด',
    valueType: 'number',
    active: true,
  },
  {
    fieldId: 'summary:assessedMax',
    variant: 'value',
    defaultLabel: 'คะแนนเต็มที่ประเมินแล้ว',
    groupKey: 'overall_summary',
    groupTitle: 'สรุปคะแนนรวมและเกรด',
    valueType: 'number',
    active: true,
  },
  {
    fieldId: 'summary:semesterMax',
    variant: 'value',
    defaultLabel: 'คะแนนเต็มตลอดภาคเรียน',
    groupKey: 'overall_summary',
    groupTitle: 'สรุปคะแนนรวมและเกรด',
    valueType: 'number',
    active: true,
  },
  {
    fieldId: 'summary:percent',
    variant: 'value',
    defaultLabel: 'ร้อยละ',
    groupKey: 'overall_summary',
    groupTitle: 'สรุปคะแนนรวมและเกรด',
    valueType: 'number',
    active: true,
  },
  {
    fieldId: 'summary:finalGrade',
    variant: 'value',
    defaultLabel: 'เกรดสุดท้าย',
    groupKey: 'overall_summary',
    groupTitle: 'สรุปคะแนนรวมและเกรด',
    valueType: 'text',
    active: true,
  },
]);

function makeFieldKey(fieldId, variant) {
  return `${String(fieldId || '')}::${String(variant || '')}`;
}

export function sanitizeSpreadsheetText(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return '';
  }

  const hadLeadingControl = LEADING_CONTROL_PATTERN.test(value);
  const cleaned = value
    .replace(/\r\n|\r|\n|\t/g, (match, offset) => (offset === 0 ? '' : ' '))
    .replace(STRIP_CONTROL_PATTERN, '');

  if (cleaned.length === 0) {
    return '';
  }

  if (hadLeadingControl || FORMULA_PREFIX_PATTERN.test(cleaned)) {
    return `'${cleaned}`;
  }

  return cleaned;
}

export function validateColumnLabel(label) {
  if (typeof label !== 'string') {
    return { valid: false, value: null, error: 'กรุณาระบุชื่อหัวคอลัมน์' };
  }
  const trimmed = label.trim();
  if (trimmed.length === 0) {
    return { valid: false, value: null, error: 'ชื่อหัวคอลัมน์ต้องไม่ว่าง' };
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    return { valid: false, value: null, error: 'ชื่อหัวคอลัมน์มีอักขระควบคุมที่ไม่อนุญาต' };
  }
  if (trimmed.length > MAX_COLUMN_LABEL_LENGTH) {
    return {
      valid: false,
      value: null,
      error: `ชื่อหัวคอลัมน์ต้องไม่เกิน ${MAX_COLUMN_LABEL_LENGTH} ตัวอักษร`,
    };
  }
  return { valid: true, value: trimmed, error: null };
}

export function validateExportFilename(rawName, format = EXPORT_FORMATS.XLSX) {
  const ext = format === EXPORT_FORMATS.CSV ? 'csv' : 'xlsx';
  const safeInput = typeof rawName === 'string' ? rawName.trim() : '';
  const withoutExt = safeInput.replace(/\.(xlsx|csv)$/i, '');
  let baseName = withoutExt
    .replace(FILENAME_FORBIDDEN_PATTERN, '_')
    .replace(/^\.+|\.+$/g, '')
    .trim();

  if (baseName.length > 80) {
    baseName = baseName.slice(0, 80).trim();
  }
  if (baseName.length === 0) {
    baseName = 'Physics6_scores';
  }
  return {
    baseName,
    filename: `${baseName}.${ext}`,
  };
}

export function sanitizeWorksheetName(rawName, usedNames = new Set()) {
  const input = typeof rawName === 'string' ? rawName : '';
  let base = input
    .replace(STRIP_CONTROL_PATTERN, '')
    .replace(WORKSHEET_FORBIDDEN_PATTERN, '_')
    .trim()
    .replace(/^'+|'+$/g, '')
    .trim();

  if (base.length === 0) {
    base = 'Sheet';
  }
  if (base.length > MAX_WORKSHEET_NAME_LENGTH) {
    base = base.slice(0, MAX_WORKSHEET_NAME_LENGTH).replace(/'+$/g, '').trim() || 'Sheet';
  }

  let candidate = base;
  let counter = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const suffix = ` (${counter})`;
    const maxBaseLen = Math.max(1, MAX_WORKSHEET_NAME_LENGTH - suffix.length);
    const trimmedBase = base.slice(0, maxBaseLen).replace(/'+$/g, '').trim() || 'S';
    candidate = `${trimmedBase}${suffix}`;
    counter += 1;
  }

  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function normalizeSource(source) {
  return source === EXPORT_SOURCES.DRAFT ? EXPORT_SOURCES.DRAFT : EXPORT_SOURCES.PUBLISHED;
}

function sortByOrderThenId(list, titleKey = 'title') {
  return [...(list || [])].sort((a, b) => {
    const orderDiff = (a?.sortOrder ?? 0) - (b?.sortOrder ?? 0);
    if (orderDiff !== 0) {
      return orderDiff;
    }
    const labelDiff = String(a?.[titleKey] || '').localeCompare(String(b?.[titleKey] || ''), 'th');
    if (labelDiff !== 0) {
      return labelDiff;
    }
    return String(a?.id || '').localeCompare(String(b?.id || ''), 'en');
  });
}

function resolveSchemaForSource({ chapters = [], assessments = [], source, publishedStructure = null }) {
  const normalizedSource = normalizeSource(source);
  const allChaptersMap = new Map();
  for (const ch of chapters || []) {
    if (ch?.id) {
      allChaptersMap.set(ch.id, ch);
    }
  }
  const allAssessmentsMap = new Map();
  for (const asmt of assessments || []) {
    if (asmt?.id) {
      allAssessmentsMap.set(asmt.id, asmt);
    }
  }

  if (normalizedSource === EXPORT_SOURCES.PUBLISHED) {
    const pubChaptersMap = publishedStructure?.chapters || {};
    const pubAssessmentsMap = publishedStructure?.assessments || {};

    const resolvedChapters = sortByOrderThenId(
      Object.entries(pubChaptersMap).map(([id, meta]) => {
        const courseCh = allChaptersMap.get(id);
        return {
          id,
          title: meta?.title || courseCh?.title || id,
          sortOrder: meta?.sortOrder ?? courseCh?.sortOrder ?? 0,
          active: courseCh ? courseCh.active !== false : true,
        };
      })
    );

    const chapterOrder = new Map(resolvedChapters.map((c, idx) => [c.id, idx]));

    const resolvedAssessments = Object.entries(pubAssessmentsMap)
      .filter(([, meta]) => meta && typeof meta === 'object')
      .map(([id, meta]) => {
        const courseAsmt = allAssessmentsMap.get(id);
        return {
          id,
          chapterId: meta.chapterId ?? null,
          title: meta.title || courseAsmt?.title || id,
          category: meta.category || courseAsmt?.category || 'work',
          rawMax: meta.rawMax,
          weightedMax: meta.weightedMax,
          sortOrder: meta.sortOrder ?? courseAsmt?.sortOrder ?? 0,
          active: courseAsmt ? courseAsmt.active !== false : true,
        };
      })
      .sort((a, b) => {
        const idxA = a.chapterId ? (chapterOrder.get(a.chapterId) ?? Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER;
        const idxB = b.chapterId ? (chapterOrder.get(b.chapterId) ?? Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER;
        if (idxA !== idxB) return idxA - idxB;
        const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
        if (orderDiff !== 0) return orderDiff;
        return String(a.id).localeCompare(String(b.id), 'en');
      });

    return { chapters: resolvedChapters, assessments: resolvedAssessments };
  }

  const activeChapters = sortByOrderThenId(
    (chapters || []).filter((c) => c && c.active !== false)
  );
  const chapterOrder = new Map(activeChapters.map((c, idx) => [c.id, idx]));
  const activeAssessments = [...(assessments || [])]
    .filter((a) => a && a.active !== false)
    .sort((a, b) => {
      const idxA = a.chapterId ? (chapterOrder.get(a.chapterId) ?? Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER;
      const idxB = b.chapterId ? (chapterOrder.get(b.chapterId) ?? Number.MAX_SAFE_INTEGER - 1) : Number.MAX_SAFE_INTEGER;
      if (idxA !== idxB) return idxA - idxB;
      const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return String(a.id).localeCompare(String(b.id), 'en');
    });

  return { chapters: activeChapters, assessments: activeAssessments };
}

function buildAssessmentVariantDefs(assessment, groupKey, groupTitle, source) {
  const fieldId = `assessment:${assessment.id}`;
  const rawMaxLabel = formatScoreDisplay(assessment.rawMax);
  const weightedMaxLabel = formatScoreDisplay(assessment.weightedMax);
  const variants = [
    {
      fieldId,
      variant: 'raw',
      defaultLabel: `${assessment.title} (ดิบ /${rawMaxLabel})`,
      shortVariantLabel: `ดิบ /${rawMaxLabel}`,
      groupKey,
      groupTitle,
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      chapterId: assessment.chapterId ?? null,
      category: assessment.category,
      valueType: 'number',
      active: assessment.active !== false,
    },
    {
      fieldId,
      variant: 'weighted',
      defaultLabel: `${assessment.title} (ถ่วง /${weightedMaxLabel})`,
      shortVariantLabel: `ถ่วง /${weightedMaxLabel}`,
      groupKey,
      groupTitle,
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      chapterId: assessment.chapterId ?? null,
      category: assessment.category,
      valueType: 'number',
      active: assessment.active !== false,
    },
    {
      fieldId,
      variant: 'status',
      defaultLabel: `${assessment.title} (สถานะ)`,
      shortVariantLabel: 'สถานะ',
      groupKey,
      groupTitle,
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      chapterId: assessment.chapterId ?? null,
      category: assessment.category,
      valueType: 'text',
      active: assessment.active !== false,
    },
  ];

  if (source === EXPORT_SOURCES.DRAFT) {
    variants.push({
      fieldId,
      variant: 'privateNote',
      defaultLabel: `${assessment.title} (หมายเหตุครู)`,
      shortVariantLabel: 'หมายเหตุครู',
      groupKey,
      groupTitle,
      assessmentId: assessment.id,
      assessmentTitle: assessment.title,
      chapterId: assessment.chapterId ?? null,
      category: assessment.category,
      valueType: 'text',
      active: assessment.active !== false,
    });
  }

  return variants;
}

export function buildExportFieldCatalog({
  chapters = [],
  assessments = [],
  source = EXPORT_SOURCES.PUBLISHED,
  publishedStructure = null,
} = {}) {
  const normalizedSource = normalizeSource(source);
  const { chapters: sourceChapters, assessments: sourceAssessments } = resolveSchemaForSource({
    chapters,
    assessments,
    source: normalizedSource,
    publishedStructure,
  });

  const groups = [];
  const fields = [];
  const fieldMap = new Map();
  const chapterMap = new Map();
  const assessmentMap = new Map();

  function addField(field) {
    fields.push(field);
    fieldMap.set(makeFieldKey(field.fieldId, field.variant), field);
  }

  // 1. Identity fields
  const identityGroup = {
    key: 'identity',
    title: 'ข้อมูลนักเรียน',
    kind: 'identity',
    fields: [],
  };
  for (const def of IDENTITY_FIELD_DEFS) {
    const field = { ...def };
    identityGroup.fields.push(field);
    addField(field);
  }
  groups.push(identityGroup);

  // 2. Dynamic assessment groups (by chapter + exam group)
  const chapterGroupMap = new Map();
  for (const ch of sourceChapters) {
    chapterMap.set(ch.id, ch);
    chapterGroupMap.set(ch.id, {
      key: `chapter_items:${ch.id}`,
      title: ch.title || ch.id,
      kind: 'assessment_group',
      chapterId: ch.id,
      assessments: [],
      fields: [],
    });
  }

  const examGroup = {
    key: `chapter_items:${COURSE_EXAM_CHAPTER_KEY}`,
    title: 'สอบกลางภาค / ปลายภาค',
    kind: 'assessment_group',
    chapterId: null,
    assessments: [],
    fields: [],
  };

  for (const asmt of sourceAssessments) {
    assessmentMap.set(asmt.id, asmt);
    const chId =
      typeof asmt.chapterId === 'string' && asmt.chapterId.trim() !== ''
        ? asmt.chapterId.trim()
        : null;

    let targetGroup = examGroup;
    if (chId) {
      if (!chapterGroupMap.has(chId)) {
        chapterGroupMap.set(chId, {
          key: `chapter_items:${chId}`,
          title: chId,
          kind: 'assessment_group',
          chapterId: chId,
          assessments: [],
          fields: [],
        });
      }
      targetGroup = chapterGroupMap.get(chId);
    }

    const variantDefs = buildAssessmentVariantDefs(
      asmt,
      targetGroup.key,
      targetGroup.title,
      normalizedSource
    );
    targetGroup.assessments.push({
      assessment: asmt,
      variants: variantDefs,
    });
    for (const v of variantDefs) {
      targetGroup.fields.push(v);
      addField(v);
    }
  }

  for (const grp of chapterGroupMap.values()) {
    if (grp.fields.length > 0) {
      groups.push(grp);
    }
  }
  if (examGroup.fields.length > 0) {
    groups.push(examGroup);
  }

  // 3. Chapter summary fields
  if (sourceChapters.length > 0) {
    const chSummaryGroup = {
      key: 'chapter_summary',
      title: 'คะแนนรวมรายบท (คำนวณจากชุดข้อมูลเต็ม)',
      kind: 'chapter_summary',
      fields: [],
    };
    for (const ch of sourceChapters) {
      const earnedField = {
        fieldId: `chapter:${ch.id}`,
        variant: 'earned',
        defaultLabel: `รวม ${ch.title || ch.id}`,
        groupKey: chSummaryGroup.key,
        groupTitle: chSummaryGroup.title,
        chapterId: ch.id,
        valueType: 'number',
        active: ch.active !== false,
      };
      const maxField = {
        fieldId: `chapter:${ch.id}`,
        variant: 'assessedMax',
        defaultLabel: `เต็มที่ประเมิน ${ch.title || ch.id}`,
        groupKey: chSummaryGroup.key,
        groupTitle: chSummaryGroup.title,
        chapterId: ch.id,
        valueType: 'number',
        active: ch.active !== false,
      };
      chSummaryGroup.fields.push(earnedField, maxField);
      addField(earnedField);
      addField(maxField);
    }
    groups.push(chSummaryGroup);
  }

  // 4. Category summary fields
  const catSummaryGroup = {
    key: 'category_summary',
    title: 'คะแนนรวมรายหมวด (คำนวณจากชุดข้อมูลเต็ม)',
    kind: 'category_summary',
    fields: [],
  };
  for (const catDef of CATEGORY_SUMMARY_DEFS) {
    const field = {
      fieldId: catDef.fieldId,
      variant: 'earned',
      defaultLabel: catDef.defaultLabel,
      groupKey: catSummaryGroup.key,
      groupTitle: catSummaryGroup.title,
      category: catDef.category,
      valueType: 'number',
      active: true,
    };
    catSummaryGroup.fields.push(field);
    addField(field);
  }
  groups.push(catSummaryGroup);

  // 5. Overall summary & grade fields
  const overallGroup = {
    key: 'overall_summary',
    title: 'สรุปคะแนนรวมและเกรด',
    kind: 'overall_summary',
    fields: [],
  };
  for (const def of OVERALL_SUMMARY_DEFS) {
    const field = { ...def };
    overallGroup.fields.push(field);
    addField(field);
  }
  groups.push(overallGroup);

  return {
    source: normalizedSource,
    groups,
    fields,
    fieldMap,
    chapterMap,
    assessmentMap,
    sourceChapters,
    sourceAssessments,
  };
}

const VALID_ASSESSMENT_VARIANTS = new Set(['raw', 'weighted', 'status', 'privateNote']);
const VALID_CHAPTER_VARIANTS = new Set(['earned', 'assessedMax']);

export function reconcilePresetColumns(
  columns = [],
  catalog,
  { source = EXPORT_SOURCES.PUBLISHED, allAssessments = [], allChapters = [] } = {}
) {
  const normalizedSource = normalizeSource(source);
  const allAsmtById = new Map((allAssessments || []).filter((a) => a?.id).map((a) => [a.id, a]));
  const allChById = new Map((allChapters || []).filter((c) => c?.id).map((c) => [c.id, c]));

  const entries = [];
  const warnings = [];
  const blockingIssues = [];
  const cleanColumns = [];

  for (let i = 0; i < (columns || []).length; i += 1) {
    const col = columns[i];
    const fieldId = typeof col?.fieldId === 'string' ? col.fieldId.trim() : '';
    const variant = typeof col?.variant === 'string' ? col.variant.trim() : '';
    const label = typeof col?.label === 'string' ? col.label : '';
    const normalizedCol = { fieldId, variant, label };

    if (fieldId.startsWith('assessment:') && variant === 'privateNote' && normalizedSource === EXPORT_SOURCES.PUBLISHED) {
      const msg = `คอลัมน์ "${label || fieldId}" เป็นหมายเหตุส่วนตัวครู ไม่สามารถส่งออกจากแหล่งข้อมูลที่เผยแพร่ได้`;
      entries.push({
        column: normalizedCol,
        status: 'disallowed_in_source',
        fieldDef: null,
        warning: msg,
      });
      warnings.push(msg);
      blockingIssues.push(msg);
      continue;
    }

    const catalogMatch = catalog?.fieldMap?.get(makeFieldKey(fieldId, variant)) || null;
    if (catalogMatch) {
      if (catalogMatch.active === false) {
        const msg = `คอลัมน์ "${label || catalogMatch.defaultLabel}" อ้างอิงรายการที่ถูกปิดใช้งาน (Archived) — ข้อมูลประวัติยังคงแสดงได้หากต้องการ`;
        entries.push({
          column: normalizedCol,
          status: 'archived',
          fieldDef: catalogMatch,
          warning: msg,
        });
        warnings.push(msg);
        cleanColumns.push(normalizedCol);
      } else {
        entries.push({
          column: normalizedCol,
          status: 'ok',
          fieldDef: catalogMatch,
          warning: null,
        });
        cleanColumns.push(normalizedCol);
      }
      continue;
    }

    if (fieldId.startsWith('assessment:') && VALID_ASSESSMENT_VARIANTS.has(variant)) {
      const asmtId = fieldId.slice('assessment:'.length);
      const courseAsmt = allAsmtById.get(asmtId);
      if (courseAsmt && courseAsmt.active === false) {
        const fallbackDefs = buildAssessmentVariantDefs(
          courseAsmt,
          'archived',
          'รายการที่ปิดใช้งาน',
          normalizedSource
        );
        const archivedFieldDef = fallbackDefs.find((d) => d.variant === variant) || null;
        const msg = `คอลัมน์ "${label || courseAsmt.title}" (ID: ${asmtId}) อ้างอิงรายการที่ถูกปิดใช้งาน (Archived)`;
        entries.push({
          column: normalizedCol,
          status: 'archived',
          fieldDef: archivedFieldDef,
          warning: msg,
        });
        warnings.push(msg);
        cleanColumns.push(normalizedCol);
        continue;
      }

      const msg = courseAsmt
        ? `คอลัมน์ "${label || courseAsmt.title}" (ID: ${asmtId}) ยังไม่ได้เผยแพร่ในชุดข้อมูลคะแนนเผยแพร่`
        : `ไม่พบรายการประเมิน ID "${asmtId}" ("${label || fieldId}") ในโครงสร้างรายวิชาปัจจุบัน (ระบบไม่จับคู่แทนด้วยชื่อ)`;
      entries.push({
        column: normalizedCol,
        status: 'missing',
        fieldDef: null,
        warning: msg,
      });
      warnings.push(msg);
      blockingIssues.push(msg);
      continue;
    }

    if (fieldId.startsWith('chapter:') && VALID_CHAPTER_VARIANTS.has(variant)) {
      const chId = fieldId.slice('chapter:'.length);
      const courseCh = allChById.get(chId);
      if (courseCh && courseCh.active === false) {
        const archivedFieldDef = {
          fieldId,
          variant,
          defaultLabel: variant === 'assessedMax' ? `เต็มที่ประเมิน ${courseCh.title}` : `รวม ${courseCh.title}`,
          chapterId: chId,
          valueType: 'number',
          active: false,
        };
        const msg = `คอลัมน์ "${label || courseCh.title}" (บท ID: ${chId}) อ้างอิงบทเรียนที่ถูกปิดใช้งาน (Archived)`;
        entries.push({
          column: normalizedCol,
          status: 'archived',
          fieldDef: archivedFieldDef,
          warning: msg,
        });
        warnings.push(msg);
        cleanColumns.push(normalizedCol);
        continue;
      }

      const msg = courseCh
        ? `คอลัมน์ "${label || courseCh.title}" (บท ID: ${chId}) ยังไม่ได้เผยแพร่ในชุดข้อมูลคะแนนเผยแพร่`
        : `ไม่พบบทเรียน ID "${chId}" ("${label || fieldId}") ในโครงสร้างรายวิชาปัจจุบัน (ระบบไม่จับคู่แทนด้วยชื่อ)`;
      entries.push({
        column: normalizedCol,
        status: 'missing',
        fieldDef: null,
        warning: msg,
      });
      warnings.push(msg);
      blockingIssues.push(msg);
      continue;
    }

    const msg = `ไม่พบฟิลด์ "${label || fieldId}" (${fieldId}:${variant}) ในโครงสร้างปัจจุบัน`;
    entries.push({
      column: normalizedCol,
      status: 'missing',
      fieldDef: null,
      warning: msg,
    });
    warnings.push(msg);
    blockingIssues.push(msg);
  }

  return {
    entries,
    warnings,
    blockingIssues,
    hasWarnings: warnings.length > 0,
    hasBlockingIssues: blockingIssues.length > 0,
    cleanColumns,
  };
}

function getBucketEarnedOrNull(bucket, roundingMode) {
  if (!bucket || (bucket.statusCounts?.graded || 0) === 0) {
    // D017: zero graded assessments => blank null (never fake 0)
    return null;
  }
  const value = typeof bucket.earnedUnrounded === 'number' ? bucket.earnedUnrounded : bucket.earned;
  return roundScore(value, roundingMode);
}

function formatPreviewNumber(value, roundingMode) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return '—';
  }
  if (roundingMode === ROUNDING_MODES.ROUND_HALF_UP_INT) {
    return String(Math.round(value));
  }
  return formatScoreDisplay(value);
}

function resolveStudentFinalGrade({
  source,
  sourceDoc,
  summary,
  activeAssessments,
  chapters,
  course,
  gradingPolicy,
  publishedStructure,
}) {
  if (source === EXPORT_SOURCES.PUBLISHED) {
    const fg = sourceDoc?.finalGrade || null;
    if (!fg) {
      return null;
    }
    const fingerprintSummary = calculateStudentScores({
      assessments: activeAssessments,
      chapters,
      scoresMap: sourceDoc?.scores || {},
      semesterMax: course?.semesterMax || publishedStructure?.semesterMax || null,
      includeArchived: false,
    });
    const status = evaluateGradeConfirmationStatus(fg, {
      policyConfirmed: gradingPolicy ? gradingPolicy.confirmed === true : true,
      policyVersion: gradingPolicy ? gradingPolicy.policyVersion : fg.policyVersion,
      structureVersion: publishedStructure?.version ?? course?.structureVersion ?? 1,
      sourceDraftVersion: sourceDoc.sourceDraftVersion,
      scoreFingerprint: fingerprintSummary.scoreFingerprint,
    });
    return status.valid ? status.displayGrade : null;
  }

  if (!gradingPolicy || gradingPolicy.confirmed !== true) {
    return null;
  }
  const semesterMax = course?.semesterMax;
  if (typeof semesterMax !== 'number' || semesterMax <= 0) {
    return null;
  }
  const plan = summarizeStructurePlan(activeAssessments, semesterMax);
  if (!plan.matchesSemesterMax) {
    return null;
  }
  const evaluation = evaluateFinalGrade({
    scoreSummary: summary,
    policy: gradingPolicy,
    semesterMax,
  });
  return evaluation.status === 'computed' ? evaluation.grade : null;
}

function evaluateAssessmentCell({
  assessment,
  variant,
  source,
  rawEntry,
  hasEntry,
  roundingMode,
}) {
  if (!assessment) {
    return { rawValue: null, displayValue: '—', valueType: 'text' };
  }

  if (variant === 'status') {
    if (source === EXPORT_SOURCES.PUBLISHED && !hasEntry) {
      return { rawValue: 'ยังไม่เผยแพร่', displayValue: 'ยังไม่เผยแพร่', valueType: 'text' };
    }
    const normalized = source === EXPORT_SOURCES.DRAFT
      ? normalizeDraftEntry(rawEntry)
      : (() => {
          const check = validateScoreEntry(rawEntry, assessment);
          return check.valid ? check.value : { rawScore: null, status: SCORE_STATUS.PENDING };
        })();
    const label = SCORE_STATUS_META[normalized.status]?.label || normalized.status;
    return { rawValue: label, displayValue: label, valueType: 'text' };
  }

  if (variant === 'publicNote') {
    const note = typeof rawEntry?.publicNote === 'string' ? rawEntry.publicNote.trim() : '';
    return note
      ? { rawValue: note, displayValue: note, valueType: 'text' }
      : { rawValue: null, displayValue: '—', valueType: 'text' };
  }

  if (variant === 'privateNote') {
    if (source !== EXPORT_SOURCES.DRAFT) {
      return { rawValue: null, displayValue: '—', valueType: 'text' };
    }
    const normalized = normalizeDraftEntry(rawEntry);
    return normalized.privateNote
      ? { rawValue: normalized.privateNote, displayValue: normalized.privateNote, valueType: 'text' }
      : { rawValue: null, displayValue: '—', valueType: 'text' };
  }

  const check = validateScoreEntry(rawEntry, assessment);
  if (!check.valid || check.value.status !== SCORE_STATUS.GRADED) {
    return { rawValue: null, displayValue: '—', valueType: 'number' };
  }

  const rawScore = check.value.rawScore;
  if (variant === 'raw') {
    return {
      rawValue: rawScore,
      displayValue: formatScoreDisplay(rawScore),
      valueType: 'number',
    };
  }

  const weighted = normalizeDecimalNoise(
    calculateWeightedScore(rawScore, assessment.rawMax, assessment.weightedMax)
  );
  const roundedWeighted = roundScore(weighted, roundingMode);
  return {
    rawValue: roundedWeighted,
    displayValue: formatPreviewNumber(roundedWeighted, roundingMode),
    valueType: 'number',
  };
}

export function buildExportMatrix({
  course = null,
  classrooms = [],
  chapters = [],
  assessments = [],
  gradingPolicy = null,
  publishedStructure = null,
  students = [],
  scoresByStudentId = {},
  source = EXPORT_SOURCES.PUBLISHED,
  selectedClassroomIds = [],
  studentFilterMode = 'all',
  selectedStudentIds = [],
  includeInactiveStudents = false,
  selectedColumns = [],
  splitRooms = false,
  format = EXPORT_FORMATS.XLSX,
  previewLimit = PREVIEW_ROW_LIMIT,
} = {}) {
  const normalizedSource = normalizeSource(source);
  const normalizedFormat = format === EXPORT_FORMATS.CSV ? EXPORT_FORMATS.CSV : EXPORT_FORMATS.XLSX;
  const effectiveSplitRooms = normalizedFormat === EXPORT_FORMATS.XLSX && Boolean(splitRooms);

  const catalog = buildExportFieldCatalog({
    chapters,
    assessments,
    source: normalizedSource,
    publishedStructure,
  });

  const reconciliation = reconcilePresetColumns(selectedColumns, catalog, {
    source: normalizedSource,
    allAssessments: assessments,
    allChapters: chapters,
  });

  const errors = [];
  const warnings = [...reconciliation.warnings];

  if (!Array.isArray(selectedColumns) || selectedColumns.length === 0) {
    errors.push('กรุณาเลือกอย่างน้อย 1 คอลัมน์สำหรับส่งออก');
  } else if (selectedColumns.length > MAX_EXPORT_COLUMNS) {
    errors.push(`เลือกคอลัมน์ได้สูงสุด ${MAX_EXPORT_COLUMNS} คอลัมน์`);
  }

  if (reconciliation.hasBlockingIssues) {
    errors.push(...reconciliation.blockingIssues);
  }

  const validatedColumns = [];
  for (let i = 0; i < reconciliation.entries.length; i += 1) {
    const entry = reconciliation.entries[i];
    const col = entry.column;
    const labelCheck = validateColumnLabel(col.label || entry.fieldDef?.defaultLabel || '');
    if (!labelCheck.valid) {
      errors.push(`คอลัมน์ที่ ${i + 1}: ${labelCheck.error}`);
    }
    validatedColumns.push({
      fieldId: col.fieldId,
      variant: col.variant,
      label: labelCheck.valid ? labelCheck.value : col.label,
      valueType: entry.fieldDef?.valueType || 'text',
      status: entry.status,
      warning: entry.warning,
      fieldDef: entry.fieldDef,
    });
  }

  const classroomById = new Map((classrooms || []).filter((r) => r?.id).map((r) => [r.id, r]));
  const selectedRoomSet = new Set((selectedClassroomIds || []).map((id) => String(id).trim()).filter(Boolean));
  const selectedStudentSet = new Set((selectedStudentIds || []).map((id) => String(id).trim()).filter(Boolean));

  const targetStudents = (students || [])
    .filter((s) => {
      if (!s || !s.studentId) return false;
      if (!includeInactiveStudents && s.active !== true) return false;
      if (!selectedRoomSet.has(s.classroomId)) return false;
      if (studentFilterMode === 'selected' && !selectedStudentSet.has(s.studentId)) return false;
      return true;
    })
    .sort((a, b) => {
      const roomA = classroomById.get(a.classroomId);
      const roomB = classroomById.get(b.classroomId);
      const roomOrderDiff = (roomA?.sortOrder ?? Number.MAX_SAFE_INTEGER) - (roomB?.sortOrder ?? Number.MAX_SAFE_INTEGER);
      if (roomOrderDiff !== 0) return roomOrderDiff;
      const roomNameDiff = String(roomA?.name || a.classroomId).localeCompare(String(roomB?.name || b.classroomId), 'th');
      if (roomNameDiff !== 0) return roomNameDiff;
      const numDiff = (a.number ?? 0) - (b.number ?? 0);
      if (numDiff !== 0) return numDiff;
      return String(a.studentId).localeCompare(String(b.studentId), 'en');
    });

  if (targetStudents.length === 0) {
    errors.push('ไม่พบนักเรียนที่ตรงกับห้องเรียนหรือเงื่อนไขที่เลือก');
  }

  const activeAssessments = (assessments || []).filter((a) => a && a.active !== false);
  const allAssessmentById = new Map((assessments || []).filter((a) => a?.id).map((a) => [a.id, a]));
  const roundingMode = gradingPolicy?.rounding || ROUNDING_MODES.DISPLAY_2DP;
  const semesterMax =
    normalizedSource === EXPORT_SOURCES.PUBLISHED
      ? (publishedStructure?.semesterMax || course?.semesterMax || null)
      : (course?.semesterMax || null);

  const summaryAssessments =
    normalizedSource === EXPORT_SOURCES.PUBLISHED
      ? catalog.sourceAssessments
      : activeAssessments;
  const summaryChapters =
    normalizedSource === EXPORT_SOURCES.PUBLISHED
      ? catalog.sourceChapters
      : (chapters || []).filter((c) => c && c.active !== false);

  const rows = [];
  for (const student of targetStudents) {
    const classroomName = classroomById.get(student.classroomId)?.name || student.classroomId;
    const sourceDoc = scoresByStudentId?.[student.studentId] || null;
    const scoresMap = sourceDoc?.scores && typeof sourceDoc.scores === 'object' ? sourceDoc.scores : {};

    const summary = calculateStudentScores({
      assessments: summaryAssessments,
      chapters: summaryChapters,
      scoresMap,
      semesterMax,
      includeArchived: false,
    });

    const chapterSummaryById = new Map(
      summary.byChapter
        .filter((b) => typeof b.chapterId === 'string')
        .map((b) => [b.chapterId, b])
    );

    const finalGrade = resolveStudentFinalGrade({
      source: normalizedSource,
      sourceDoc,
      summary,
      activeAssessments,
      chapters,
      course,
      gradingPolicy,
      publishedStructure,
    });

    const cells = validatedColumns.map((col) => {
      if (col.fieldId === 'student:number') {
        return { rawValue: student.number, displayValue: String(student.number), valueType: 'number' };
      }
      if (col.fieldId === 'student:studentId') {
        return { rawValue: student.studentId, displayValue: student.studentId, valueType: 'string_id' };
      }
      if (col.fieldId === 'student:fullName') {
        return { rawValue: student.fullName, displayValue: student.fullName, valueType: 'text' };
      }
      if (col.fieldId === 'student:classroom') {
        return { rawValue: classroomName, displayValue: classroomName, valueType: 'text' };
      }

      if (col.fieldId.startsWith('assessment:')) {
        const asmtId = col.fieldId.slice('assessment:'.length);
        const asmtMeta = catalog.assessmentMap.get(asmtId) || allAssessmentById.get(asmtId) || null;
        const hasEntry = Object.prototype.hasOwnProperty.call(scoresMap, asmtId);
        return evaluateAssessmentCell({
          assessment: asmtMeta,
          variant: col.variant,
          source: normalizedSource,
          rawEntry: hasEntry ? scoresMap[asmtId] : null,
          hasEntry,
          roundingMode,
        });
      }

      if (col.fieldId.startsWith('chapter:')) {
        const chId = col.fieldId.slice('chapter:'.length);
        const bucket = chapterSummaryById.get(chId) || null;
        if (col.variant === 'assessedMax') {
          const val = bucket ? bucket.assessedMax : 0;
          return { rawValue: val, displayValue: formatScoreDisplay(val), valueType: 'number' };
        }
        const earned = getBucketEarnedOrNull(bucket, roundingMode);
        return {
          rawValue: earned,
          displayValue: formatPreviewNumber(earned, roundingMode),
          valueType: 'number',
        };
      }

      if (col.fieldId.startsWith('category:')) {
        const category = col.fieldId.slice('category:'.length);
        const bucket = summary.byCategory?.[category] || null;
        const earned = getBucketEarnedOrNull(bucket, roundingMode);
        return {
          rawValue: earned,
          displayValue: formatPreviewNumber(earned, roundingMode),
          valueType: 'number',
        };
      }

      if (col.fieldId === 'summary:totalEarned') {
        const earned = getBucketEarnedOrNull(summary.totals, roundingMode);
        return {
          rawValue: earned,
          displayValue: formatPreviewNumber(earned, roundingMode),
          valueType: 'number',
        };
      }
      if (col.fieldId === 'summary:assessedMax') {
        const val = summary.totals.assessedMax;
        return { rawValue: val, displayValue: formatScoreDisplay(val), valueType: 'number' };
      }
      if (col.fieldId === 'summary:semesterMax') {
        const val = summary.totals.semesterMax;
        return { rawValue: val, displayValue: formatScoreDisplay(val), valueType: 'number' };
      }
      if (col.fieldId === 'summary:percent') {
        const pct = summary.totals.percent;
        const val = pct === null ? null : roundScore(pct, ROUNDING_MODES.ROUND_HALF_UP_2DP);
        return {
          rawValue: val,
          displayValue: val === null ? '—' : `${formatScoreDisplay(val)}%`,
          valueType: 'number',
        };
      }
      if (col.fieldId === 'summary:finalGrade') {
        return finalGrade
          ? { rawValue: finalGrade, displayValue: finalGrade, valueType: 'text' }
          : { rawValue: null, displayValue: '—', valueType: 'text' };
      }

      return { rawValue: null, displayValue: '—', valueType: 'text' };
    });

    rows.push({
      studentId: student.studentId,
      studentNumber: student.number,
      fullName: student.fullName,
      classroomId: student.classroomId,
      classroomName,
      cells,
    });
  }

  const headers = validatedColumns.map((c) => c.label);
  const usedSheetNames = new Set();
  const sheets = [];

  if (effectiveSplitRooms) {
    const byRoom = new Map();
    for (const row of rows) {
      if (!byRoom.has(row.classroomId)) {
        byRoom.set(row.classroomId, {
          classroomId: row.classroomId,
          classroomName: row.classroomName,
          rows: [],
        });
      }
      byRoom.get(row.classroomId).rows.push(row);
    }
    for (const group of byRoom.values()) {
      sheets.push({
        sheetName: sanitizeWorksheetName(group.classroomName, usedSheetNames),
        classroomId: group.classroomId,
        classroomName: group.classroomName,
        rows: group.rows,
      });
    }
  } else {
    const baseTitle = course?.title
      ? `${course.subjectCode ? `${course.subjectCode}_` : ''}${course.title}`
      : 'Scores';
    sheets.push({
      sheetName: sanitizeWorksheetName(baseTitle, usedSheetNames),
      classroomId: null,
      classroomName: 'ทุกห้องที่เลือก',
      rows,
    });
  }

  return {
    canExport: errors.length === 0,
    errors,
    warnings,
    reconciliation,
    catalog,
    source: normalizedSource,
    format: normalizedFormat,
    splitRooms: effectiveSplitRooms,
    headers,
    columns: validatedColumns,
    totalRows: rows.length,
    totalCols: validatedColumns.length,
    rows,
    previewRows: rows.slice(0, Math.max(1, previewLimit)),
    sheets,
    studentIdsIncluded: rows.map((r) => r.studentId),
  };
}
