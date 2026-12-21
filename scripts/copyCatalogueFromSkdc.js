/*
 * One-time copy of the test catalogue from the SKDC database into the
 * Crown Pathology database.
 *
 * Copies only catalogue data (tests, test groups, formulas, parameter
 * configurations, result option templates). Patients, reports, invoices,
 * payments, doctors and users are NOT copied.
 *
 * Usage (from the backend folder, after `npm run seed` has created the Crown lab):
 *   node scripts/copyCatalogueFromSkdc.js "<SKDC mongodb+srv URI with db name>" <SKDC laboratory id>
 *
 * Example:
 *   node scripts/copyCatalogueFromSkdc.js "mongodb+srv://user:pass@cluster.mongodb.net/skdc" 6afea89e3c0b9ae4477e9de8
 *
 * Safe to run more than once: documents are upserted by _id.
 */
const mongoose = require('mongoose');
const env = require('../src/config/env');

const COLLECTIONS = ['tests', 'testgroups', 'formulas', 'parameterconfigurations', 'resultoptiontemplates'];

async function main() {
  const [sourceUri, sourceLabId] = process.argv.slice(2);
  if (!sourceUri || !sourceLabId || !mongoose.isValidObjectId(sourceLabId)) {
    console.error('Usage: node scripts/copyCatalogueFromSkdc.js "<SKDC MongoDB URI>" <SKDC laboratory id>');
    process.exit(1);
  }

  const source = await mongoose.createConnection(sourceUri).asPromise();
  const target = await mongoose.createConnection(env.MONGODB_URI).asPromise();

  const lab = await target.collection('laboratories').findOne({ code: 'CPC' });
  if (!lab) {
    throw new Error('Crown Pathology laboratory (code CPC) not found. Run `npm run seed` or start the server once first.');
  }
  const sourceId = new mongoose.Types.ObjectId(sourceLabId);
  const targetId = lab._id;
  console.log(`[Copy] Source lab ${sourceId} -> Crown lab ${targetId}`);

  const remap = (doc) => {
    const out = { ...doc };
    if (out.laboratoryId !== undefined) {
      out.laboratoryId = typeof out.laboratoryId === 'string' ? String(targetId) : targetId;
    }
    return out;
  };

  for (const name of COLLECTIONS) {
    const docs = await source
      .collection(name)
      .find({ $or: [{ laboratoryId: sourceId }, { laboratoryId: sourceLabId }, { laboratoryId: { $exists: false } }] })
      .toArray();
    if (!docs.length) {
      console.log(`[Copy] ${name}: nothing to copy`);
      continue;
    }
    const ops = docs.map((doc) => ({
      replaceOne: { filter: { _id: doc._id }, replacement: remap(doc), upsert: true },
    }));
    const result = await target.collection(name).bulkWrite(ops, { ordered: false });
    console.log(`[Copy] ${name}: ${docs.length} documents (inserted ${result.upsertedCount}, updated ${result.modifiedCount})`);
  }

  await source.close();
  await target.close();
  console.log('[Copy] Done.');
}

main().catch((error) => {
  console.error('[Copy] Failed:', error.message);
  process.exit(1);
});
