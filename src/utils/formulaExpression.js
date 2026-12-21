const functions = new Map([
  ['min', [2, Math.min]], ['max', [2, Math.max]], ['pow', [2, Math.pow]],
  ['abs', [1, Math.abs]], ['sqrt', [1, Math.sqrt]], ['round', [1, Math.round]],
  ['if', [3, null]],
]);
const operators = new Map([
  ['==', 1], ['!=', 1], ['<', 1], ['>', 1], ['<=', 1], ['>=', 1],
  ['+', 2], ['-', 2], ['*', 3], ['/', 3], ['^', 4],
]);
const binary = {
  '+': (a, b) => a + b, '-': (a, b) => a - b, '*': (a, b) => a * b,
  '/': (a, b) => {
    if (b === 0) throw new FormulaError('DIVISION_BY_ZERO', 'Denominator is zero.');
    return a / b;
  },
  '^': Math.pow, '==': (a, b) => a === b, '!=': (a, b) => a !== b,
  '<': (a, b) => a < b, '>': (a, b) => a > b,
  '<=': (a, b) => a <= b, '>=': (a, b) => a >= b,
};

class FormulaError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const invalid = (message) => new FormulaError('INVALID_INPUT', message);

const compile = (expression, variables) => {
  if (typeof expression !== 'string' || expression.length > 1024) throw invalid('Invalid expression length.');
  const tokens = [];
  const source = expression.trim();
  const token = /\s*(\d+(?:\.\d+)?|\.\d+|[A-Za-z_][A-Za-z_0-9]*|"[A-Za-z0-9 _-]{1,40}"|<=|>=|==|!=|[+*/^(),<>-])/y;
  while (token.lastIndex < source.length) {
    const match = token.exec(source);
    if (!match || tokens.length >= 256) throw invalid('Unsupported token or expression too complex.');
    tokens.push(match[1]);
  }
  let position = 0;
  const consume = (expected) => {
    if (tokens[position++] !== expected) throw invalid('Expected ' + expected + '.');
  };
  function parse(minimum = 0, depth = 0) {
    if (depth > 32) throw invalid('Expression nesting is too deep.');
    const start = tokens[position++];
    if (!start) throw invalid('Expected a value.');
    let node;
    if (start === '(') {
      node = parse(0, depth + 1);
      consume(')');
    } else if (start === '-' || start === '+') {
      node = ['unary', start, parse(4, depth + 1)];
    } else if (/^[\d.]/.test(start)) {
      node = ['literal', Number(start)];
    } else if (start.startsWith('"')) {
      node = ['literal', start.slice(1, -1)];
    } else if (tokens[position] === '(' && functions.has(start)) {
      position++;
      const args = [];
      for (let i = 0; i < functions.get(start)[0]; i++) {
        if (i) consume(',');
        args.push(parse(0, depth + 1));
      }
      consume(')');
      node = ['call', start, args];
    } else if (variables.includes(start)) {
      node = ['variable', start];
    } else {
      throw invalid('Unknown variable or function: ' + start);
    }
    while (operators.has(tokens[position]) && operators.get(tokens[position]) >= minimum) {
      const op = tokens[position++];
      node = ['binary', op, node, parse(operators.get(op) + (op === '^' ? 0 : 1), depth + 1)];
    }
    return node;
  }
  const tree = parse();
  if (position !== tokens.length) throw invalid('Unexpected trailing input.');
  return tree;
};

const numeric = (value) => {
  if (!Number.isFinite(value)) throw invalid('Expected a finite number.');
  return value;
};

function evaluate(node, values) {
  const [type, key, left, right] = node;
  switch (type) {
    case 'literal': return key;
    case 'variable': {
      const value = Object.hasOwn(values, key) ? values[key] : null;
      if (value == null || value === '') throw new FormulaError('PENDING_INPUTS', 'Missing ' + key + '.');
      return numeric(value);
    }
    case 'unary': return numeric(evaluate(left, values)) * (key === '-' ? -1 : 1);
    case 'call': {
      if (key === 'if') {
        const condition = evaluate(left[0], values);
        if (typeof condition !== 'boolean') throw invalid('Expected a comparison in if().');
        return evaluate(left[condition ? 1 : 2], values);
      }
      return numeric(functions.get(key)[1](...left.map((child) => numeric(evaluate(child, values)))));
    }
    case 'binary': {
      const result = binary[key](numeric(evaluate(left, values)), numeric(evaluate(right, values)));
      return typeof result === 'boolean' ? result : numeric(result);
    }
    default: throw invalid('Invalid expression node.');
  }
}
function outputType(node) {
  const [type, key, left, right] = node;
  if (type === 'literal') return typeof key;
  if (type === 'variable') return 'number';
  if (type === 'call' && key === 'if') {
    const yes = outputType(left[1]);
    if (outputType(left[0]) !== 'boolean' || yes !== outputType(left[2])) {
      throw invalid('Conditional requires a comparison and matching output types.');
    }
    return yes;
  }
  const children = type === 'call' ? left : type === 'unary' ? [left] : [left, right];
  if (children.some((child) => outputType(child) !== 'number')) throw invalid('Arithmetic requires numeric operands.');
  return type === 'binary' && operators.get(key) === 1 ? 'boolean' : 'number';
}

module.exports = { compile, evaluate, outputType, FormulaError };
