// Read-only reconciliation of explicit MongoDB Extended JSON exports.
const fs = require('node:fs');
const { parseArgs } = require('node:util');
const { matchFormulaTarget } = require('../src/utils/formulaTargets');
const { convert, normalizeUnit } = require('../src/services/formula.service');
const { adaptFormula } = require('../src/services/labSeed.service');
const { parameterId, referenceId, resolveParameterUnit } = require('../src/services/catalogueParameters.service');
const { values: args } = parseArgs({ options: {
  formulas: { type: 'string' }, tests: { type: 'string' }, testgroups: { type: 'string' },
  configurations: { type: 'string' }, laboratory: { type: 'string' },
} });
const read = (file) => file ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')) : [];
const textKey = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const inScope = (record) => !record.laboratoryId || referenceId(record.laboratoryId) === args.laboratory;
if (!args.formulas || !args.laboratory) throw new Error('Supply --formulas and --laboratory. Optional: --tests --testgroups --configurations.');

const masters = read(args.tests).filter(inScope);
const masterById = new Map(masters.map((row) => [referenceId(row._id), row]));
const configs = read(args.configurations).filter((row) => referenceId(row.laboratoryId) === args.laboratory && row.parameterId !== '__approval_lock__');
const configKey = (testId, id) => JSON.stringify([testId, id]);
const byConfig = new Map();
const duplicateConfigurations = [];
for (const config of configs) {
  const key = configKey(config.testId, config.parameterId);
  if (byConfig.has(key)) duplicateConfigurations.push({ testId: config.testId, parameterId: config.parameterId });
  byConfig.set(key, config);
}
const formulaByKey = new Map();
for (const record of read(args.formulas).filter(inScope)) {
  const revision = record.versions?.find((item) => item.number === record.activeVersion) || record.versions?.at(-1);
  const adapted = revision ? null : adaptFormula(record);
  const key = adapted?.key || record.key;
  if (!formulaByKey.has(key) || record.laboratoryId) {
    formulaByKey.set(key, { key, definition: revision?.definition || adapted.definition,
      version: revision?.number || 1, formulaId: referenceId(record._id),
      active: Boolean(revision?.approvedAt && record.activeVersion === revision.number) });
  }
}
const formulas = [...formulaByKey.values()];
const services = read(args.testgroups).filter(inScope).flatMap((group) =>
  [...(group.tests || []), ...(group.panels || [])].map((row) => ({ ...row, group: group.name })));
const catalogue = [
  ...services.flatMap((service) => (service.parameters?.length ? service.parameters : [{ ...service, id: 'primary' }])
    .map((row) => ({ row, testId: parameterId(service), parameterId: parameterId(row), investigation: service.name, group: service.group }))),
  ...masters.map((row) => ({ row, testId: referenceId(row._id), parameterId: 'primary', investigation: row.name, group: row.category })),
].filter((entry) => entry.testId && entry.parameterId);
const catalogueKeys = new Set(catalogue.map((entry) => configKey(entry.testId, entry.parameterId)));
const orphanedConfigurations = args.testgroups && args.tests
  ? configs.filter((config) => !catalogueKeys.has(configKey(config.testId, config.parameterId))).map((config) =>
    ({ testId: config.testId, parameterId: config.parameterId, approvedFormulaId: config.approved?.formula?.formulaId })) : null;
const mapping = formulas.map((formula) => {
  const rows = catalogue.filter(({ row }) => matchFormulaTarget(row.name || row.investigation, formulas)?.key === formula.key);
  const candidates = rows.map(({ row, testId, parameterId: outputId, investigation, group }) => {
    const unit = resolveParameterUnit(row.unit, masterById.get(referenceId(row.testId))?.unit);
    const existing = byConfig.get(configKey(testId, outputId));
    const sourceRows = catalogue.filter((candidate) => candidate.testId === testId && candidate.parameterId !== outputId);
    const dependencies = formula.definition.dependencies.map((dependency) => {
      if (dependency.source === 'constant') return { variable: dependency.variable, sourceType: 'constant', status: 'Requires method review' };
      const names = new Set([textKey(dependency.variable)]);
      const eligible = sourceRows.filter(({ row: candidate }) => names.has(textKey(candidate.name))).filter(({ row: candidate }) => {
        try { convert(1, resolveParameterUnit(candidate.unit, masterById.get(referenceId(candidate.testId))?.unit),
          dependency.requiredUnit, dependency); return true; } catch { return false; }
      });
      const matches = eligible.map(({ row: candidate, parameterId: sourceId }) => ({
        parameterId: sourceId, masterTestId: referenceId(candidate.testId) || null,
        actualUnit: resolveParameterUnit(candidate.unit, masterById.get(referenceId(candidate.testId))?.unit),
      }));
      return { variable: dependency.variable, expectedUnit: dependency.requiredUnit, sourceType: 'local',
        status: matches.length === 1 ? 'Unique exact match' : matches.length > 1 ? 'Ambiguous' : 'Needs source review', matches };
    });
    const proposedDraft = args.configurations && !existing && formula.active &&
      !formula.definition.requiredContext && normalizeUnit(unit) === normalizeUnit(formula.definition.outputUnit) &&
      dependencies.every(({ status }) => status === 'Unique exact match')
      ? { laboratoryId: args.laboratory, testId, parameterId: outputId, draft: {
        result: { control: 'calculated', required: !row.optional, options: [] },
        formula: { formulaId: formula.formulaId, version: formula.version, bindings: dependencies.map(({ variable, matches }) =>
          ({ variable, parameterId: matches[0].parameterId })) },
      } } : null;
    return { investigation, group, testId, parameterId: outputId, targetMasterId: referenceId(row.testId) || null, unit,
      approval: existing?.approved?.formula ? 'Approved configuration exists' : existing ? 'Configuration exists' : 'Unverified',
      dependencies, proposedDraft };
  });
  return { key: formula.key, formulaId: formula.formulaId, version: formula.version, activeInExport: formula.active,
    expectedOutputUnit: formula.definition.outputUnit,
    status: !args.testgroups ? 'Incomplete catalogue export' : candidates.length ? 'Review candidates' : 'Missing target',
    candidates };
});
console.log(JSON.stringify({ mode: 'read-only dry run', supplied: { tests: Boolean(args.tests),
  testgroups: Boolean(args.testgroups), configurations: Boolean(args.configurations) },
  approvedConfigurationsInExport: args.configurations ? configs.filter((row) => row.approved?.formula).length : null,
  orphanedConfigurations, duplicateConfigurations, mapping }, null, 2));
