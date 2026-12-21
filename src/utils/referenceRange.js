const NUMBER = '[-+]?(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?|[-+]?\\.\\d+';
const numeric = new RegExp('^(?:' + NUMBER + ')$');
const interval = new RegExp('^(' + NUMBER + ')\\s*(?:[-–—]|to)\\s*(' + NUMBER + ')$', 'i');
const threshold = new RegExp('^(<=|>=|<|>|≤|≥|below|above)\\s*(' + NUMBER + ')$', 'i');
const numberFrom = (value) => {
  const text = String(value ?? '').trim().replace(/\u2212/g, '-');
  return numeric.test(text) ? Number(text.replace(/,/g, '')) : null;
};

// These are the only catalogue investigations that must always be recorded as
// a qualitative result, irrespective of whether their legacy reference range
// was populated. Keep this allow-list intentionally narrow.
const targetedPositiveNegativeTests = new Set([
  'rh(d) type',
  'rh(anti-d) type',
  'rh (anti-d) type',
  'chikungunya',
  'chikungunya igm',
  'chikungunya igg',
  'dengue ns1',
  'dengue (card method)',
  'anti-hav igm',
  'anti-hav igg',
  'anti-hav (hepatitis a virus antibody)',
  'dengue igg',
  'dengue igm',
  'dengue igg & igm',
  'scrub typhus',
  'scrub typhus igm',
  'scrub typhus igg',
  'anti-hav (total hepatitis a antibody)',
  'aso (anti-streptolysin o) qualitative',
]);

const normalizeTestName = (value) => String(value ?? '')
  .trim()
  .toLowerCase()
  .replace(/[‐-‒–—]/g, '-')
  .replace(/\s+/g, ' ');

const qualitativeOptions = (range, inputType, testName = '') => {
  const normalizedName = normalizeTestName(testName);
  if (normalizedName === 'abo group') return ['A', 'B', 'O', 'AB'];
  if (targetedPositiveNegativeTests.has(normalizedName)) return ['Negative', 'Positive'];

  const text = String(range ?? '').trim().toLowerCase();
  if (/^(?:non[- ]reactive|reactive)(?:\s*\/\s*(?:non[- ]reactive|reactive))?$/.test(text)) {
    return ['Non-reactive', 'Reactive'];
  }
  if (/^(?:negative|positive)(?:\s*\/\s*(?:negative|positive))?$/.test(text) ||
      /^positive\s+[\u2013\u2014-].*\/\s*negative$/.test(text) || (!text && inputType === 'qualitative')) {
    return ['Negative', 'Positive'];
  }
  return [];
};

const getResultFlag = (value, range, alertable = true, gender) => {
  if (alertable === false) return '';
  let reference = String(range ?? '').trim().replace(/\u2212/g, '-');
  const qualitative = qualitativeOptions(reference);
  if (qualitative.length) {
    const normalize = (text) => String(text ?? '').trim().toLowerCase().replace(/non[ -]reactive/g, 'non-reactive');
    const expected = normalize(reference);
    const observed = normalize(value);
    return qualitative.some((option) => normalize(option) === expected) &&
      qualitative.some((option) => normalize(option) === observed) && observed !== expected ? 'A' : '';
  }

  const observed = numberFrom(value);
  if (!Number.isFinite(observed)) return '';
  if (/^(?:male|female|m|f):/i.test(reference)) {
    const sex = String(gender ?? '').trim().toLowerCase();
    if (sex !== 'male' && sex !== 'female') return '';
    const sections = [...reference.matchAll(/\b(male|female|m|f):\s*(.*?)(?=\s*[\u00b7;]?\s*\b(?:male|female|m|f):|$)/gi)];
    reference = sections.find((section) => section[1].toLowerCase()[0] === sex[0])?.[2]?.trim() || '';
  }
  // A single trailing unit or parenthetical note is supported. Multiple rules stay unclassified.
  reference = reference.replace(/\s*\([^()]*\)\s*$/, '').replace(/\s*%$/, '').trim();
  const bounds = reference.match(interval);
  if (bounds) {
    const low = numberFrom(bounds[1]);
    const high = numberFrom(bounds[2]);
    return low > high ? '' : observed < low ? 'L' : observed > high ? 'H' : '';
  }
  const limit = reference.match(threshold);
  if (!limit) return '';
  const operator = limit[1].toLowerCase();
  const boundary = numberFrom(limit[2]);
  if (operator === '<' || operator === 'below') return observed >= boundary ? 'H' : '';
  if (operator === '<=' || operator === '\u2264') return observed > boundary ? 'H' : '';
  if (operator === '>' || operator === 'above') return observed <= boundary ? 'L' : '';
  return observed < boundary ? 'L' : '';
};

const checkOutOfRange = (...args) => Boolean(getResultFlag(...args));

module.exports = { numberFrom, getResultFlag, checkOutOfRange, qualitativeOptions };
