const mongoose = require('mongoose');
const { clean } = require('../utils/interpretationHtml');
const ApiError = require('../utils/ApiError');

const isInterpretation = row => row?.parameterType === 'interpretation';
const meaningful = value => typeof value === 'string' && value.trim() &&
  !/^(?:null|undefined|pending|not entered|-)$/i.test(value.trim());

function templates(data, previous = {}) {
  const source = data.interpretations ?? previous.interpretations ?? [];
  const only = data.interpretationOnly ?? previous.interpretationOnly ?? false;
  if (!Array.isArray(source) || typeof only !== 'boolean' || data.interpretations === null ||
      (only && (!source.length || (data.parameters ?? previous.parameters)?.length))) {
    throw ApiError.badRequest('Interpretation-only tests require templates and no regular parameters.');
  }
  const used = new Set((data.parameters ?? previous.parameters ?? []).map(p => String(p.id || p._id)));
  const interpretations = source.map((item, index) => {
    if (!item || typeof item !== 'object') throw ApiError.badRequest('Invalid interpretation template.');
    const id = item?.id ?? String(new mongoose.Types.ObjectId());
    if (typeof id !== 'string' || !/^[a-f0-9]{24}$/.test(id) || used.has(id) ||
        typeof item?.name !== 'string' || !item.name.trim() || item.name.length > 200 ||
        (item.defaultResult !== undefined && typeof item.defaultResult !== 'string') ||
        (item.showTextRemark !== undefined && typeof item.showTextRemark !== 'boolean')) {
      throw ApiError.badRequest('Invalid interpretation ID, heading, default text or visibility.');
    }
    used.add(id);
    return { id, order: index + 1, name: item.name.trim(), contentFormat: item.contentFormat ?? 'plain',
      defaultResult: clean(item.defaultResult ?? '', item.contentFormat),
      showTextRemark: item.showTextRemark ?? true, parameterType: 'interpretation', inputType: 'text',
      rate: 0, unit: '', referenceRange: '', optional: true };
  });
  return { interpretations, interpretationOnly: only };
}

function snapshot(template, parent, displayOrder) {
  const value = clean(template.defaultResult ?? '', template.contentFormat);
  return { ...parent, _id: new mongoose.Types.ObjectId(), parameterDefId: template.id,
    parameterType: 'interpretation', interpretationOrder: template.order,
    testNameSnapshot: template.name, inputType: 'text', optional: true,
    value, contentFormat: template.contentFormat ?? 'plain', showTextRemark: template.showTextRemark ?? true,
    needsReview: Boolean(value.trim()), displayOrder,
    rateSnapshot: 0, alertableSnapshot: false, unitSnapshot: '', rangeSnapshot: '', remark: '' };
}

function applyInterpretation(row, input) {
  if (!isInterpretation(row)) {
    if (input.contentFormat !== undefined || input.showTextRemark !== undefined || input.reviewed !== undefined)
      throw ApiError.badRequest('Visibility and review apply only to interpretations.');
    return false;
  }
  if (input.override || input.optionIds !== undefined ||
      (input.value !== undefined && typeof input.value !== 'string') ||
      [input.showTextRemark, input.reviewed].some(v => v !== undefined && typeof v !== 'boolean')) {
    throw ApiError.badRequest('Invalid interpretation observation.');
  }
  const format = input.contentFormat ?? row.contentFormat ?? 'plain';
  if (format !== (row.contentFormat ?? 'plain') && input.value === undefined)
    throw ApiError.badRequest('Submit content when changing format.');
  const value = clean(input.value ?? row.value ?? '', format);
  const remark = input.remark?.trim() ?? row.remark ?? '';
  if (value !== row.value || format !== (row.contentFormat ?? 'plain') || remark !== (row.remark ?? '')) {
    row.value = value;
    row.contentFormat = format;
    row.needsReview = Boolean(value.trim() || remark);
  }
  if (input.reviewed === true) row.needsReview = false;
  if (input.showTextRemark !== undefined) row.showTextRemark = input.showTextRemark;
  if (input.remark !== undefined) row.remark = input.remark.trim();
  return true;
}

function publishable(row) {
  return row.showTextRemark === true && !row.needsReview && (meaningful(row.value) || meaningful(row.remark));
}
module.exports = { templates, snapshot, isInterpretation, applyInterpretation, publishable };
