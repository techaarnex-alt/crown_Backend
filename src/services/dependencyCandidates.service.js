const Test = require('../models/Test');
const TestGroup = require('../models/TestGroup');
const { parameterId, resolveParameterUnit } = require('./catalogueParameters.service');
const { selectorMatches, sameContext, referenceId } = require('../utils/formulaDependency');
const { convert } = require('./formula.service');

async function listDependencyCandidates(laboratoryId, dependency, search = '', session = null) {
  const scope = { $or: [{ laboratoryId }, { laboratoryId: null }] };
  const masters = await Test.find({ ...scope, isActive: { $ne: false } }).sort({ name: 1 }).session(session).lean();
  const groups = await TestGroup.find({ ...scope, isActive: { $ne: false } }).sort({ laboratoryId: -1 }).session(session).lean();
  const byId = new Map(masters.map((master) => [String(master._id), master]));
  const entries = masters.map((master) => ({
    sourceType: 'master', masterTestId: String(master._id), name: master.name || master.investigation,
    masterName: master.name || master.investigation, category: master.category, unit: master.unit || '',
  }));
  const visited = new Set();
  for (const group of groups) {
    for (const service of [...(group.tests || []), ...(group.panels || [])]) {
      const serviceId = parameterId(service);
      if (!serviceId || visited.has(serviceId)) continue;
      visited.add(serviceId);
      for (const row of service.parameters || []) {
        const id = parameterId(row);
        if (!id) continue;
        const master = byId.get(referenceId(row.testId));
        entries.push({ sourceType: 'cross-service', sourceTestId: serviceId, parameterId: id,
          masterTestId: master && String(master._id), masterName: master?.name,
          name: row.name || master?.name, investigation: service.name, category: group.name,
          unit: resolveParameterUnit(row.unit, master?.unit) });
      }
    }
  }
  const query = search.trim().toLowerCase();
  return entries.filter((entry) => entry.name && [entry.name, entry.category, entry.investigation, entry.masterName]
    .some((value) => value?.toLowerCase().includes(query))).map((entry) => {
    try {
      convert(1, entry.unit, dependency.requiredUnit, dependency);
      return { ...entry, compatible: true };
    } catch (error) {
      if (error.status !== 'INVALID_UNIT') throw error;
      return { ...entry, compatible: false, reason: error.message };
    }
  });
}

module.exports = { listDependencyCandidates, selectorMatches, sameContext };
