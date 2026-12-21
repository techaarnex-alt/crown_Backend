const { validateDefinition } = require('./formula.service');

const methodConstants = new Set(['meanNormalPT', 'isi']);
const canonicalKeys = {
  astAltRatio: 'ast-alt', ureaCreatinineRatio: 'urea-creatinine', bunCreatinineRatio: 'bun-creatinine',
  ldlHdlRatio: 'ldl-hdl', tcHdlRatio: 'tc-hdl', tgHdlRatio: 'tg-hdl', urineAlbumin24h: 'urine-albumin-24h',
};
const keyFor = (key) => canonicalKeys[key] || key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase());
const contexts = { egfr: 'collection-demographics', uacr: 'urine-specimen', urineAlbumin24h: 'urine-specimen' };

function adaptFormula(record) {
  const key = keyFor(record.key);
  const dependencies = record.dependencies.map(({ variable, requiredUnit }) => ({
    variable,
    requiredUnit,
    ...(record.key === 'egfr' && variable === 'serumCreatinine' ? { conversion: 'creatinine' }
      : contexts[record.key] === 'urine-specimen' && ['urineAlbumin', 'urineCreatinine'].includes(variable)
        ? { conversion: 'urine-mass' } : {}),
    ...(methodConstants.has(variable) ? { source: 'constant' } : {}),
  }));
  const rules = record.validationRules.map((condition) => {
    const comparison = condition.match(/^([A-Za-z_][A-Za-z0-9_]*)\s*(>=|<=|==|!=|>|<)\s*([A-Za-z_][A-Za-z0-9_]*|-?\d+(?:\.\d+)?)$/);
    if (!comparison) throw new Error('Unsupported validation rule for ' + key + ': ' + condition);
    const [, left, operator, right] = comparison;
    const inverse = { '>=': '<', '<=': '>', '==': '!=', '!=': '==', '>': '<=', '<': '>=' };
    const status = left === 'triglycerides' && right === '400' ? 'METHOD_NOT_APPLICABLE' : 'INVALID_INPUT';
    return { when: (left === 'output' ? '(' + record.expression + ')' : left) + ' ' + inverse[operator] + ' ' + right,
      status, message: 'Requires ' + condition + '.' };
  });
  const definition = {
    name: record.name, category: record.category, expression: record.expression,
    dependencies, outputUnit: record.outputUnit, outputType: record.outputType === 'text' ? 'category' : record.outputType, decimalPlaces: record.decimalPlaces,
    rules, method: record.methodNotes || '', reference: record.clinicalReferenceStatus || '',
    ...(contexts[record.key] ? { requiredContext: contexts[record.key] } : {}),
  };
  validateDefinition(definition);
  return { key, definition };
}

function adaptTemplate(record) {
  if (!record.key || !Array.isArray(record.options) || !record.options.length) throw new Error('Invalid result option template.');
  const options = [...record.options].sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).map((option) => {
    if (typeof option.label !== 'string' || !option.label.trim() || typeof option.value !== 'string' || !option.value.trim()) {
      throw new Error('Invalid option in ' + record.key);
    }
    return { label: option.label, value: option.value, reportLabel: option.reportLabel || option.label,
      interpretation: option.interpretation ?? null, isActive: option.isActive !== false };
  });
  if (new Set(options.map((option) => option.value)).size !== options.length) throw new Error('Duplicate template values.');
  return { key: record.key, name: record.name || record.key.split('_').map((part) =>
    part.charAt(0).toUpperCase() + part.slice(1)).join(' / '), options };
}

module.exports = { adaptFormula, adaptTemplate };
