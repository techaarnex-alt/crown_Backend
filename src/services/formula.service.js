const { compile, evaluate, outputType, FormulaError } = require('../utils/formulaExpression');

const { normalizeUnit, convert, outputUnitFor, outputPrecisionFor, convertFormulaOutput } = require('../utils/formulaUnits');

const validateDefinition = (definition) => {
  const variables = definition.dependencies.map(({ variable }) => variable);
  if (new Set(variables).size !== variables.length) throw new FormulaError('INVALID_INPUT', 'Duplicate dependency variable.');
  const expression = compile(definition.expression, variables);
  const rules = (definition.rules || []).map((rule) => ({ ...rule, tree: compile(rule.when, variables) }));
  if (outputType(expression) !== (definition.outputType === 'category' ? 'string' : 'number')) {
    throw new FormulaError('INVALID_INPUT', 'Expression does not return the declared output type.');
  }
  if (rules.some(({ tree }) => outputType(tree) !== 'boolean')) {
    throw new FormulaError('INVALID_INPUT', 'Validation rules must return a comparison.');
  }
  return { expression, rules };
};

const calculate = (definition, inputs, { targetUnit, outputDecimalPlaces } = {}) => {
  try {
    const { expression, rules } = validateDefinition(definition);
    const values = Object.create(null);
    let pending;
    for (const dependency of definition.dependencies) {
      const { variable, requiredUnit, min, max, exclusiveMin } = dependency;
      const input = Object.hasOwn(inputs, variable) ? inputs[variable] : null;
      const raw = typeof input === 'object' && input !== null ? input.value : input;
      if (raw == null || (typeof raw === 'string' && !raw.trim())) {
        if (input && typeof input === 'object') convert(1, input.unit, requiredUnit, dependency);
        pending ||= new FormulaError('PENDING_INPUTS', 'Missing ' + variable + '.');
        continue;
      }
      if (typeof raw !== 'number' && (typeof raw !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(raw.trim()))) {
        throw new FormulaError('INVALID_INPUT', 'Invalid number for ' + variable + '.');
      }
      const unit = typeof input === 'object' ? input.unit : requiredUnit;
      let value;
      try {
        value = convert(Number(raw), unit, requiredUnit, dependency);
      } catch (error) {
        if (error.status !== 'INVALID_UNIT' || !input.parameterId) throw error;
        throw new FormulaError('INVALID_UNIT', error.message + ' Parameter: ' + input.label + ' (' + input.parameterId + ').');
      }
      if (!Number.isFinite(value) || (min != null && (exclusiveMin ? value <= min : value < min)) ||
          (max != null && value > max)) {
        throw new FormulaError('INVALID_INPUT', 'Value outside approved limits for ' + variable + '.');
      }
      values[variable] = value;
    }
    for (const rule of rules) {
      let matches;
      try { matches = evaluate(rule.tree, values); }
      catch (error) {
        if (error.status === 'PENDING_INPUTS') continue;
        throw error;
      }
      if (typeof matches !== 'boolean') throw new FormulaError('INVALID_INPUT', 'Validation rule must be a comparison.');
      if (matches) throw new FormulaError(rule.status, rule.message);
    }
    if (pending) {
      convertFormulaOutput(definition.outputType === 'category' ? '' : 1, definition, targetUnit);
      // Inspect independent subexpressions even when evaluation of the left operand waits.
      function inspect(node) {
        try { return evaluate(node, values); }
        catch (error) { if (error.status !== 'PENDING_INPUTS') throw error; }
        const [kind, op, left, right] = node;
        if (kind === 'binary') {
          inspect(left);
          if (inspect(right) === 0 && op === '/') throw new FormulaError('DIVISION_BY_ZERO', 'Denominator is zero.');
        } else if (kind === 'call' && op === 'if') {
          const condition = inspect(left[0]);
          if (typeof condition === 'boolean') inspect(left[condition ? 1 : 2]);
        } else if (kind === 'call') left.forEach(inspect);
        else if (kind === 'unary') inspect(left);
      }
      inspect(expression);
      throw pending;
    }
    const raw = evaluate(expression, values);
    if (definition.outputType === 'category' ? typeof raw !== 'string' : !Number.isFinite(raw)) {
      throw new FormulaError('INVALID_INPUT', 'Unexpected output type.');
    }
    const targetRaw = convertFormulaOutput(raw, definition, targetUnit);
    if (typeof targetRaw === 'number' && !Number.isFinite(targetRaw)) {
      throw new FormulaError('INVALID_INPUT', 'Converted output is not finite.');
    }
    const precision = outputDecimalPlaces ?? outputPrecisionFor(definition, targetUnit);
    const value = typeof targetRaw === 'number' ? targetRaw.toFixed(precision) : targetRaw;
    return { status: 'CALCULATED', raw: targetRaw, value, unit: outputUnitFor(definition, targetUnit) };
  } catch (error) {
    if (!(error instanceof FormulaError)) throw error;
    return { status: error.status, message: error.message, value: '' };
  }
};

module.exports = { calculate, validateDefinition, normalizeUnit, convert, convertFormulaOutput, outputPrecisionFor };
