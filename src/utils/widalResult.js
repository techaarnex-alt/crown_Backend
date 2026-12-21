const WIDAL_TEST_CODE = 'ARL-305';
const WIDAL_DILUTIONS = ['1/20', '1/40', '1/80', '1/160', '1/320', '1/640'];
const WIDAL_ANTIGENS = [
  { key: 'typhiO', label: 'S. typhi O', aliases: ['s typhi o', 'widal s typhi o to'] },
  { key: 'typhiH', label: 'S. typhi H', aliases: ['s typhi h', 'widal s typhi h th'] },
  { key: 'paratyphiAH', label: 'S. paratyphi AH', aliases: ['s paratyphi ah', 'widal s typhi a h ah'] },
  { key: 'paratyphiBH', label: 'S. paratyphi BH', aliases: ['s paratyphi bh', 'widal s typhi b h bh'] },
];

const SERIALIZATION_PREFIX = 'SKDC-WIDAL-V1:';
const RESULTS = new Set(['+', '−']);
const INTERPRETATIONS = new Set(['Positive', 'Negative', 'Inconclusive']);

const id = (value) => String(value?.$oid ?? value ?? '');
const normalise = (value) => String(value ?? '')
  .toLowerCase()
  .replace(/salmonella/g, 's')
  .replace(/[^a-z0-9]+/g, ' ')
  .trim()
  .replace(/\s+/g, ' ');

function emptyWidalResult() {
  return {
    rows: Object.fromEntries(WIDAL_ANTIGENS.map(({ key }) => [
      key,
      Object.fromEntries(WIDAL_DILUTIONS.map((dilution) => [dilution, ''])),
    ])),
    interpretation: '',
  };
}

function sanitiseWidalResult(candidate) {
  const result = emptyWidalResult();
  if (!candidate || typeof candidate !== 'object') return result;
  for (const { key } of WIDAL_ANTIGENS) {
    for (const dilution of WIDAL_DILUTIONS) {
      const value = candidate.rows?.[key]?.[dilution];
      result.rows[key][dilution] = RESULTS.has(value) ? value : '';
    }
  }
  result.interpretation = INTERPRETATIONS.has(candidate.interpretation)
    ? candidate.interpretation
    : '';
  return result;
}

function serializeWidalResult(candidate) {
  const result = sanitiseWidalResult(candidate);
  return SERIALIZATION_PREFIX + JSON.stringify({
    version: 1,
    rows: WIDAL_ANTIGENS.map(({ key }) => WIDAL_DILUTIONS.map((dilution) => result.rows[key][dilution])),
    interpretation: result.interpretation,
  });
}

function deserializeWidalResult(value) {
  if (typeof value !== 'string' || !value.startsWith(SERIALIZATION_PREFIX)) return null;
  try {
    const payload = JSON.parse(value.slice(SERIALIZATION_PREFIX.length));
    if (payload?.version !== 1 || !Array.isArray(payload.rows) || payload.rows.length !== WIDAL_ANTIGENS.length) return null;
    if (!['', ...INTERPRETATIONS].includes(payload.interpretation)) return null;
    const rows = Object.fromEntries(WIDAL_ANTIGENS.map(({ key }, rowIndex) => {
      if (!Array.isArray(payload.rows[rowIndex]) || payload.rows[rowIndex].length !== WIDAL_DILUTIONS.length) throw new Error('Invalid Widal row');
      const row = Object.fromEntries(WIDAL_DILUTIONS.map((dilution, columnIndex) => [dilution, payload.rows[rowIndex][columnIndex]]));
      if (Object.values(row).some((entry) => !['', ...RESULTS].includes(entry))) throw new Error('Invalid Widal dilution');
      return [key, row];
    }));
    return sanitiseWidalResult({ rows, interpretation: payload.interpretation });
  } catch {
    return null;
  }
}

function isCompleteWidalResult(result) {
  return Boolean(result?.interpretation) && WIDAL_ANTIGENS.every(({ key }) =>
    WIDAL_DILUTIONS.every((dilution) => RESULTS.has(result.rows?.[key]?.[dilution])));
}

function isWidalBookedService(service) {
  const name = normalise(service?.name);
  return name === 'widal' || name === 'widal test' || String(service?.bookableTestId ?? '').trim().toUpperCase() === WIDAL_TEST_CODE;
}

function isUnsafeResultControl(row) {
  return Boolean(row?.formulaSnapshot) || ['select', 'radio', 'multi-select', 'calculated'].includes(row?.resultConfig?.control);
}

function antigenForRow(row) {
  const identity = normalise(row?.name ?? row?.testNameSnapshot);
  return WIDAL_ANTIGENS.find(({ aliases }) => aliases.includes(identity)) || null;
}

function isExcludedMethod(service, rows) {
  return [service?.name, service?.method, ...rows.map((row) => row?.name ?? row?.testNameSnapshot),
    ...rows.map((row) => row?.parentPanelName)]
    .some((value) => /\bwidal\b.*\b(tube|slide)\b|\b(tube|slide)\b.*\bwidal\b/i.test(String(value ?? '')));
}

function widalGroupForRows(service, rows, key = '') {
  const antigenRows = Object.fromEntries(rows.map((row) => {
    const antigen = antigenForRow(row);
    return antigen ? [antigen.key, row] : null;
  }).filter(Boolean));
  const parameterIds = rows.map((row) => id(row.parameterDefId)).filter(Boolean);
  const hasVerifiedParameterMapping = rows.length === WIDAL_ANTIGENS.length &&
    Object.keys(antigenRows).length === WIDAL_ANTIGENS.length &&
    parameterIds.length === WIDAL_ANTIGENS.length && new Set(parameterIds).size === WIDAL_ANTIGENS.length;
  const legacySingleResult = isWidalBookedService(service) && rows.length === 1;
  // Keep existing free-text observations editable in their original control.
  if (normalise(service?.name) === 'widal test' && !hasVerifiedParameterMapping &&
      rows.some(row => String(row.value ?? '').trim() && !deserializeWidalResult(row.value))) return null;

  if (isExcludedMethod(service, rows) || (!hasVerifiedParameterMapping && !legacySingleResult)) return null;
  return {
    key: key || id(service?.serviceId) || id(service?.bookableTestId) || service?.name,
    service,
    rows,
    antigenRows,
    hasVerifiedParameterMapping,
    canPersist: rows.every((row) => !isUnsafeResultControl(row)),
  };
}

function widalGroups(report) {
  const rows = report?.tests || [];
  const services = report?.bookedServices || [];
  const groups = [];
  const assigned = new Set();

  for (const service of services) {
    const serviceId = id(service.serviceId);
    const testId = id(service.bookableTestId);
    const serviceRows = rows.filter((row) =>
      (serviceId && id(row.bookedServiceId) === serviceId) ||
      (!serviceId && testId && id(row.bookableTestId) === testId));
    // A row already linked to a booked service must retain that service's
    // identity (including Tube/Slide exclusions); only truly orphaned rows
    // may use the legacy parent-test fallback below.
    serviceRows.forEach((row) => assigned.add(row));
    const group = widalGroupForRows(service, serviceRows, serviceId || testId);
    if (group) {
      groups.push(group);
    }
  }

  // Legacy reports may omit bookedServices. A single parent-test identity is
  // still safe only when all four distinct Widal parameter IDs are present.
  const unassigned = rows.filter((row) => !assigned.has(row));
  const byParent = new Map();
  for (const row of unassigned) {
    const parentId = id(row.bookedServiceId) || id(row.bookableTestId);
    if (!parentId) continue;
    const entries = byParent.get(parentId) || [];
    entries.push(row);
    byParent.set(parentId, entries);
  }
  for (const [parentId, parentRows] of byParent) {
    const group = widalGroupForRows({
      serviceId: parentRows[0].bookedServiceId,
      bookableTestId: parentRows[0].bookableTestId,
      name: parentRows[0].parentPanelName,
    }, parentRows, parentId);
    if (group) groups.push(group);
  }
  return groups;
}

function widalResultFromRows(rows) {
  const encoded = [...new Set((rows || []).map((row) => String(row?.value ?? '')).filter((value) =>
    value.startsWith(SERIALIZATION_PREFIX)))];
  const decoded = encoded.map(deserializeWidalResult).filter(Boolean);
  return {
    result: decoded[0] || emptyWidalResult(),
    hasSerializedResult: decoded.length > 0,
    conflict: encoded.length > 1,
  };
}

function isWidalRow(row, report) {
  return widalGroups(report).some((group) => group.rows.some((item) => id(item.reportItemId) === id(row?.reportItemId)));
}

module.exports = { WIDAL_TEST_CODE, WIDAL_DILUTIONS, WIDAL_ANTIGENS, emptyWidalResult, serializeWidalResult, deserializeWidalResult, isCompleteWidalResult, isWidalBookedService, widalGroupForRows, widalGroups, widalResultFromRows, isWidalRow };
