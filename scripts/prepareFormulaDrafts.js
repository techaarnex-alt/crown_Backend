const mongoose = require('mongoose');
const drafts = require('../src/constants/formulaDrafts');
const Formula = require('../src/models/Formula');
const Test = require('../src/models/Test');
const TestGroup = require('../src/models/TestGroup');

async function main() {
  const apply = process.argv.includes('--apply');
  const laboratory = process.env.FORMULA_REVIEW_LAB_ID;
  const uri = process.env.FORMULA_REVIEW_MONGO_URI;
  if (!uri && !apply) {
    console.log(JSON.stringify(drafts.map(({ key, name, dependencies }) => ({
      key, name, status: 'inventory unavailable', dependencies: dependencies.map(({ variable }) => variable),
    })), null, 2));
    return;
  }
  if (!uri || !mongoose.isValidObjectId(laboratory)) throw new Error('Set the isolated review database and laboratory ID.');
  await mongoose.connect(uri);
  if (!mongoose.connection.name.endsWith('_formula_review')) throw new Error('Review requires an isolated _formula_review database.');
  const laboratoryId = new mongoose.Types.ObjectId(laboratory);
  const filter = { $or: [{ laboratoryId }, { laboratoryId: null }] };
  const [masters, groups] = await Promise.all([Test.find(filter).lean(), TestGroup.find(filter).lean()]);
  const inventory = masters.map((entry) => ({ entry, testId: String(entry._id), parameterId: 'primary' }));
  for (const group of groups) {
    for (const service of [...(group.tests || []), ...(group.panels || [])]) {
      for (const entry of service.parameters?.length ? service.parameters : [{ ...service, id: 'primary' }]) {
        inventory.push({ entry, testId: String(service.id || service._id || ''), parameterId: String(entry.id || entry._id || '') });
      }
    }
  }
  const normalize = (value) => String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
  const report = [];
  for (const { key, sample, ...definition } of drafts) {
    const names = [key, definition.name].map(normalize);
    const matches = inventory.filter(({ entry }) => names.includes(normalize(entry.name || entry.investigation)));
    report.push({ key, status: matches.length > 1 ? 'ambiguous' : matches.length ? 'matched for review' : 'unmatched',
      matches: matches.map(({ entry, ...id }) => ({ ...id, name: entry.name, unit: entry.unit, method: entry.method })) });
    if (apply) await Formula.updateOne({ laboratoryId, key }, { $setOnInsert: {
      laboratoryId, key, versions: [{ number: 1, definition }],
    } }, { upsert: true });
  }
  console.log(JSON.stringify({ report, inventoryIssues: inventory.filter(({ entry, parameterId }) =>
    !parameterId || entry.defaultResult || entry.inputType === 'qualitative' || /negative|reactive/i.test(entry.referenceRange || '')
  ).map(({ entry, ...id }) => ({ ...id, name: entry.name, unit: entry.unit, defaultResult: entry.defaultResult,
    referenceRange: entry.referenceRange })) }, null, 2));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
