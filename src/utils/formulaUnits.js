const { FormulaError } = require('./formulaExpression');

const aliases = {
  'million/cumm': 'million/ul', 'million/cu.mm': 'million/ul', 'million/mm3': 'million/ul',
  'mill/cumm': 'million/ul', 'mill/mm3': 'million/ul', 'mill/ul': 'million/ul',
  'millions/ul': 'million/ul', 'millions/mm3': 'million/ul', 'millions/cumm': 'million/ul',
  'x106/ul': 'million/ul', '10^6/ul': 'million/ul', 'x10^6/ul': 'million/ul',
  '10^6/mm3': 'million/ul', 'x10^6/mm3': 'million/ul',
  'cells/mm3': 'cells/ul', 'cells/cumm': 'cells/ul', 'cells/cu.mm': 'cells/ul', 'cells/cu.mm.': 'cells/ul',
  '/cumm': 'cells/ul', '/mm3': 'cells/ul', '/ul': 'cells/ul',
  'thou/mm3': 'x103/ul', 'thou/cumm': 'x103/ul', 'thou/cu.mm': 'x103/ul', 'thou/ul': 'x103/ul',
  '10^3/ul': 'x103/ul', 'x10^3/ul': 'x103/ul', '10^3/mm3': 'x103/ul', 'x10^3/mm3': 'x103/ul',
  '10^3/cumm': 'x103/ul', 'x10^3/cumm': 'x103/ul', 'x103/mm3': 'x103/ul', 'x103/cumm': 'x103/ul',
  'thousands/mm3': 'x103/ul', 'thousands/cumm': 'x103/ul', 'thousands/ul': 'x103/ul',
  'k/ul': 'x103/ul', 'k/mm3': 'x103/ul', 'k/cumm': 'x103/ul',
  'gm/dl': 'g/dl', 'gm%': 'g/dl', 'g%': 'g/dl',
  'iu/l': 'u/l', 'units/l': 'u/l', 'mcg/dl': 'ug/dl',
  'ml/min/1.73m^2': 'ml/min/1.73m2',
  'sec': 's', 'seconds': 's', 'years': 'years',
  'percent': '%', 'percentage': '%', 'ratio': '',
};
const massConcentration = { 'mg/l': 1, 'mg/dl': 10, 'g/l': 1000, 'g/dl': 10000 };
const normalizeUnit = (unit) => {
  const key = String(unit ?? '').normalize('NFKC').toLowerCase().replace(/[\u00b5\u03bc]/g, 'u')
    .replace(/\u00b3/g, '3').replace(/\u00b2/g, '2').replace(/\u00d7/g, 'x').replace(/[\u2044\u2215]/g, '/').replace(/[\s\u200b-\u200f\ufeff]/g, '');
  return Object.hasOwn(aliases, key) ? aliases[key] : key;
};
const convert = (value, source, target, dependency) => {
  const from = normalizeUnit(source);
  const to = normalizeUnit(target);
  if (from === to) return value;
  if (from === 'x103/ul' && to === 'cells/ul') return value * 1000;
  if (from === 'cells/ul' && to === 'x103/ul') return value / 1000;
  if (dependency.conversion === 'urine-mass' &&
      Object.hasOwn(massConcentration, from) && Object.hasOwn(massConcentration, to)) {
    return value * massConcentration[from] / massConcentration[to];
  }
  if (dependency.conversion === 'creatinine' && from === 'umol/l' && to === 'mg/dl') return value / 88.4;
  throw new FormulaError('INVALID_UNIT', 'Incompatible unit for ' + dependency.variable +
    ': actual ' + (source || '(missing)') + ', expected ' + (target || '(unitless)') + '.');
};

const outputUnitFor = (definition, targetUnit) => targetUnit?.trim() ? targetUnit : definition.outputUnit;

function outputPrecisionFor(definition, targetUnit) {
  return normalizeUnit(outputUnitFor(definition, targetUnit)) === 'x103/ul' &&
    normalizeUnit(definition.outputUnit) === 'cells/ul'
    ? Math.max(2, definition.decimalPlaces) : definition.decimalPlaces;
}

function convertFormulaOutput(value, definition, targetUnit) {
  const unit = outputUnitFor(definition, targetUnit);
  if (definition.outputType === 'category' && normalizeUnit(unit) !== normalizeUnit(definition.outputUnit)) {
    throw new FormulaError('INVALID_UNIT', 'Categorical formula output units must match.');
  }
  return convert(value, definition.outputUnit, unit, { variable: 'formula output' });
}

module.exports = { normalizeUnit, convert, outputUnitFor, outputPrecisionFor, convertFormulaOutput };
