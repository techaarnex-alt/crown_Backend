const { isInterpretation, publishable } = require('./interpretations');
const ERROR_CODES = require('../constants/errorCodes');
const ApiError = require('../utils/ApiError');
const { qualitativeOptions } = require('../utils/referenceRange');
const { widalGroups, deserializeWidalResult, isCompleteWidalResult } = require('../utils/widalResult');
const { setObservedValue } = require('./parameterConfiguration.service');

const text = value => String(value ?? '').trim();
function publication(report, { allowPartial = false, confirmPartial = false }) {
  const ids = [];
  const missing = [];
  const structured = new Set();
  const tests = report.items.filter(row => !isInterpretation(row)).map(row => ({
    ...(row.toObject?.() || row), name: row.testNameSnapshot, reportItemId: String(row._id),
  }));
  for (const group of widalGroups({ tests, bookedServices: report.bookedServices }).filter(g => g.canPersist)) {
    group.rows.forEach(row => structured.add(row.reportItemId));
    const values = group.rows.map(row => text(row.value));
    if (values.some(Boolean) && (new Set(values).size !== 1 || !isCompleteWidalResult(deserializeWidalResult(values[0])))) {
      throw ApiError.badRequest('Complete the Widal matrix and interpretation before finalizing.');
    }
  }
  for (const row of report.items) {
    if (isInterpretation(row)) {
      if (row.showTextRemark && row.needsReview && (text(row.value) || text(row.remark))) {
        throw ApiError.badRequest('Review or hide the template for ' + row.testNameSnapshot + ' before finalizing.');
      }
      if (publishable(row)) ids.push(row._id);
      continue;
    }
    if (['heading', 'section', 'group'].includes(row.inputType)) continue;
    const value = text(row.value);
    const config = row.resultConfig;
    const required = !row.optional && config?.required !== false;
    if (row.formulaSnapshot || config?.control === 'calculated') {
      const status = row.calculation?.status;
      if (!row.formulaSnapshot || !(value ? ['CALCULATED', 'OVERRIDDEN'].includes(status)
        : status === 'PENDING_INPUTS' && row.calculation.pendingBooked)) {
        throw ApiError.badRequest('Review invalid calculations before finalizing. ' + row.testNameSnapshot + ' - ' +
          (row.calculation?.message || 'Missing approved formula.'));
      }
      if (!required && !value && !allowPartial && !text(row.remark)) {
        throw ApiError.badRequest('Record a reason for each unresolved optional calculation before finalizing.');
      }
    } else if (!structured.has(String(row._id))) {
      if (['radio', 'select', 'multi-select'].includes(config?.control)) {
        const optionIds = (row.selectedOptions || []).map(option => option.id);
        if (Boolean(value) !== Boolean(optionIds.length)) throw ApiError.badRequest('Invalid selection for ' + row.testNameSnapshot);
        const verified = { resultConfig: config };
        setObservedValue(verified, { optionIds });
        if (text(verified.value) !== value) throw ApiError.badRequest('Review the saved selection for ' + row.testNameSnapshot);
      } else if (value) {
        if (/^(?:-|\u2014|n\/?a|null|undefined|nan|[+-]?infinity|pending|calculation pending|not entered|select(?: a)?(?: result)?)$/i.test(value)) {
          throw ApiError.badRequest('Enter a valid result or leave ' + row.testNameSnapshot + ' blank.');
        }
        const narrative = !config && (row.testType === 'document' || row.inputType === 'multiline');
        const options = config || narrative ? [] : qualitativeOptions(row.rangeSnapshot, row.inputType, row.testNameSnapshot);
        if (options.length && !options.includes(value)) throw ApiError.badRequest('Invalid option for ' + row.testNameSnapshot);
        if (!options.length && !narrative) setObservedValue({ resultConfig: config || { control: row.inputType } }, { value });
      }
    }
    if (value) ids.push(row._id);
    else if (required) missing.push(row.testNameSnapshot);
  }
  if (!ids.length) throw ApiError.badRequest('Enter at least one observed result before finalizing.');
  if (missing.length && allowPartial !== true) throw ApiError.badRequest('Please complete all required results or enable Allow Partial Report.', { missingTests: missing }, ERROR_CODES.INCOMPLETE_REPORT);
  if (missing.length && confirmPartial !== true) throw ApiError.badRequest('Please confirm that you want to finalize a partial report.');
  return { finalResultIds: ids, isPartial: missing.length > 0 };
}

module.exports = { publication };
