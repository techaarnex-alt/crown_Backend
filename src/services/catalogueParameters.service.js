const mongoose = require('mongoose');
const Test = require('../models/Test');
const { normalizeUnit } = require('../utils/formulaUnits');
const { normalizeClinicalName } = require('../utils/formulaDependency');

const referenceId = (value) => String(value?.$oid || value || '');
const parameterId = (parameter) => referenceId(parameter?.id || parameter?._id);

function resolveParameterUnit(unit, masterUnit) {
  return typeof unit === 'string' && unit.trim() ? unit.trim() : (typeof masterUnit === 'string' ? masterUnit.trim() : '');
}

function resolveParameterRange(param, master, unitSnapshot, fallbackRange = '') {
  const direct = String(param?.referenceRange || param?.range || '').trim();
  if (direct) return direct;
  const masterRange = String(master?.referenceRange || master?.range || '').trim();
  if (masterRange) {
    const masterUnit = String(master?.unit || '').trim();
    if (!unitSnapshot || !masterUnit || normalizeUnit(unitSnapshot) === normalizeUnit(masterUnit)) {
      return masterRange;
    }
  }
  return String(fallbackRange || '').trim();
}

async function loadLinkedMasters(laboratoryId, references, session = null) {
  const ids = [...new Set(references.map(referenceId).filter((id) => mongoose.isValidObjectId(id)))];
  if (!ids.length) return new Map();
  const records = await Test.find({
    _id: { $in: ids },
    $or: [{ laboratoryId }, { laboratoryId: null }],
  }).session(session).lean();
  return new Map(records.map((record) => [String(record._id), record]));
}

async function loadMastersByName(laboratoryId, names = [], session = null) {
  const cleanNames = [...new Set(names.map((n) => normalizeClinicalName(n)).filter(Boolean))];
  if (!cleanNames.length) return new Map();
  const records = await Test.find({
    $or: [{ laboratoryId }, { laboratoryId: null }, { laboratoryId: { $exists: false } }],
    isActive: { $ne: false },
  }).session(session).lean();

  const grouped = new Map();
  for (const record of records) {
    const key = normalizeClinicalName(record.name || record.investigation);
    if (!key || !cleanNames.includes(key)) continue;
    const list = grouped.get(key) || [];
    list.push(record);
    grouped.set(key, list);
  }
  return grouped;
}

function findUniqueMasterForParam(byNameMap, paramName, categoryName = '', currentUnit = '') {
  const key = normalizeClinicalName(paramName);
  const candidates = byNameMap.get(key) || [];
  if (!candidates.length) return null;

  const sameCat = categoryName
    ? candidates.filter((c) => String(c.category || '').trim().toLowerCase() === String(categoryName).trim().toLowerCase())
    : [];
  const pool = sameCat.length ? sameCat : candidates;

  const unitCompatible = currentUnit
    ? pool.filter((c) => !c.unit || normalizeUnit(c.unit) === normalizeUnit(currentUnit))
    : pool;
  if (unitCompatible.length === 1) return unitCompatible[0];
  if (pool.length === 1 && !currentUnit) return pool[0];
  return null;
}

async function withEffectiveParameterUnits(laboratoryId, parameters, session = null) {
  const masters = await loadLinkedMasters(laboratoryId, parameters.map((parameter) => parameter.testId), session);
  return parameters.map((parameter) => {
    const master = masters.get(referenceId(parameter.testId));
    const unit = resolveParameterUnit(parameter.unit, master?.unit);
    return {
      ...parameter,
      unit,
      referenceRange: resolveParameterRange(parameter, master, unit, parameter.referenceRange),
    };
  });
}

const configuredRate = (definition) => {
  const candidates = [definition?.rate, definition?.pricing?.mrp, definition?.pricing?.net];
  return candidates.map(Number).find((value) => Number.isFinite(value) && value > 0) || 0;
};

/**
 * Older imported panels describe their members through `testIds` / `testNames`
 * instead of the newer embedded `parameters` array. Convert those panel members
 * to reportable parameter definitions before a booking snapshot is created.
 */
const resolveLegacyPanelParameters = async (laboratoryId, panel, session = null) => {
  if (Array.isArray(panel?.parameters) && panel.parameters.length) return panel.parameters;

  const panelTestIds = (panel?.testIds || [])
    .map((id) => referenceId(id))
    .filter((id) => mongoose.isValidObjectId(id));
  const panelTestNames = (panel?.testNames || [])
    .map((name) => String(name || '').trim())
    .filter(Boolean);

  if (!panelTestIds.length && !panelTestNames.length) return [];

  const matchers = [];
  if (panelTestIds.length) matchers.push({ _id: { $in: panelTestIds } });
  if (panelTestNames.length) matchers.push({ name: { $in: panelTestNames } });

  const masters = await Test.find({
    laboratoryId: { $in: [laboratoryId, null] },
    isActive: { $ne: false },
    $or: matchers,
  }).session(session).lean();

  const byId = new Map(masters.map((test) => [String(test._id), test]));
  const byName = new Map(masters.map((test) => [String(test.name || '').trim().toLowerCase(), test]));
  const ordered = [];
  const seen = new Set();

  const addMaster = (master, fallbackName = '') => {
    if (!master || seen.has(String(master._id))) return;
    seen.add(String(master._id));
    ordered.push({
      id: String(master._id),
      _id: String(master._id),
      testId: master._id,
      name: master.name || fallbackName,
      unit: master.unit || '',
      referenceRange: master.referenceRange || '',
      rate: configuredRate(master),
      inputType: master.inputType || 'numeric',
      defaultResult: master.defaultResult || '',
      optional: Boolean(master.optional),
    });
  };

  panelTestIds.forEach((id) => addMaster(byId.get(String(id))));
  panelTestNames.forEach((name) => addMaster(byName.get(name.toLowerCase()), name));
  return ordered;
};

function parameterLeaves(rows, path = []) {
  return rows.flatMap(row => {
    const children = ['parameters', 'children', 'groups', 'tests', 'subParameters']
      .flatMap(key => Array.isArray(row?.[key]) ? row[key] : []);
    if (children.length) return parameterLeaves(children, [...path, row.name].filter(Boolean));
    if (!row || ['heading', 'group', 'section'].includes(row.type || row.inputType)) return [];
    return [{ ...row, groupPath: path }];
  });
}

module.exports = {
  parameterLeaves,
  configuredRate, resolveLegacyPanelParameters,
  referenceId,
  parameterId,
  loadLinkedMasters,
  loadMastersByName,
  findUniqueMasterForParam,
  resolveParameterUnit,
  resolveParameterRange,
  withEffectiveParameterUnits,
};
