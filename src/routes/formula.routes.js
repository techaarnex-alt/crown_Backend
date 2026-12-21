const router = require('express').Router();
const Joi = require('joi');
const mongoose = require('mongoose');
const Formula = require('../models/Formula');
const { authenticate, authorize } = require('../middlewares/auth');
const validate = require('../middlewares/validate');
const { ROLES } = require('../constants/roles');
const { sendSuccess } = require('../utils/response');
const ApiError = require('../utils/ApiError');
const catchAsync = require('../utils/catchAsync');
const { logAuditEvent } = require('../services/audit.service');
const { calculate, validateDefinition } = require('../services/formula.service');
const { adaptFormula } = require('../services/labSeed.service');
const { FormulaError } = require('../utils/formulaExpression');
const { id, definition, values, version } = require('../validators/formula.validator');

router.use(authenticate, authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST));
const handle = (fn) => catchAsync(async (req, res) => {
  if (!req.laboratoryId) throw ApiError.forbidden('Laboratory context is required.');
  try {
    return sendSuccess(res, 200, 'Formula request completed', await fn(req));
  } catch (error) {
    if (error instanceof FormulaError) throw ApiError.badRequest(error.message);
    if (error instanceof mongoose.Error.VersionError || error.code === 11000) {
      throw ApiError.conflict('Formula changed or key already exists. Refresh and try again.');
    }
    throw error;
  }
});
const get = async (req, session = null) => {
  const formula = await Formula.findOne({ _id: req.params.id, laboratoryId: req.laboratoryId }).session(session);
  if (!formula) throw ApiError.notFound('Formula not found.');
  return formula;
};
const latest = (formula) => formula.versions.at(-1);
const select = (formula, number) => {
  const revision = number == null ? latest(formula) : formula.versions.find((item) => item.number === number);
  if (!revision) throw ApiError.notFound('Formula version not found.');
  return revision;
};
const params = validate(Joi.object({ id: id.required() }), 'params');
const audit = (req, formula, action, session) => logAuditEvent({
  laboratoryId: req.laboratoryId, actorId: req.user._id, actorRole: req.user.role,
  entityType: 'Formula', entityId: formula._id, action,
  afterJson: { version: latest(formula).number, activeVersion: formula.activeVersion }, req, session,
});
const transaction = (callback) => mongoose.connection.transaction(callback);
const mutate = (action, change, schema = {}) => [
  params, validate(Joi.object({ expectedRevision: Joi.number().integer().min(0).required(), ...schema })),
  handle((req) => transaction(async (session) => {
    const formula = await get(req, session);
    if (formula.__v !== req.body.expectedRevision) throw ApiError.conflict('Formula revision changed.');
    await change(req, formula, session);
    await formula.save({ session });
    await audit(req, formula, action, session);
    return formula;
  })),
];
const addVersion = (req, formula, source, restoredFrom) => {
  validateDefinition(source);
  formula.versions.push({ number: latest(formula).number + 1, definition: source,
    createdBy: req.user._id, restoredFrom });
};

const rawDraftFilter = (req) => ({
  $or: [{ laboratoryId: req.laboratoryId }, { laboratoryId: null }],
  status: 'draft', approvalStatus: 'pending', isActive: false, expression: { $type: 'string' },
  'versions.0': { $exists: false },
});
router.get('/', handle(async (req) => {
  const [managed, raw] = await Promise.all([
    Formula.find({ laboratoryId: req.laboratoryId, 'versions.0': { $exists: true } }).lean(),
    Formula.find(rawDraftFilter(req)).lean(),
  ]);
  const byKey = new Map(managed.map((formula) => [formula.key, formula]));
  const shared = new Map();
  for (const record of raw) {
    const { key, definition: draft } = adaptFormula(record);
    if (!shared.has(key) || record.laboratoryId) {
      shared.set(key, { _id: record._id, key, importedDraft: true, activeVersion: null,
        versions: [{ number: 1, definition: draft }] });
    }
  }
  for (const [key, draft] of shared) if (!byKey.has(key)) byKey.set(key, draft);
  return [...byKey.values()].sort((a, b) => a.key.localeCompare(b.key));
}));
router.post('/', validate(Joi.object({
  key: Joi.string().pattern(/^[a-z][a-z0-9-]*$/).max(80).required(), definition,
})), handle((req) => transaction(async (session) => {
  validateDefinition(req.body.definition);
  const [formula] = await Formula.create([{
    laboratoryId: req.laboratoryId, key: req.body.key,
    versions: [{ number: 1, definition: req.body.definition, createdBy: req.user._id }],
  }], { session });
  await audit(req, formula, 'CREATE', session);
  return formula;
})));
router.post('/validate', validate(Joi.object({ definition })), handle((req) => {
  validateDefinition(req.body.definition);
  return { valid: true };
}));
router.post('/preview', validate(Joi.object({ definition, values: values.required() })),
  handle((req) => calculate(req.body.definition, req.body.values)));

router.post('/:id/import-draft', params, handle((req) => transaction(async (session) => {
  const source = await Formula.findOne({ ...rawDraftFilter(req), _id: req.params.id }).session(session).lean();
  if (!source) throw ApiError.notFound('Seed draft not found.');
  const { key, definition: draft } = adaptFormula(source);
  const existing = await Formula.findOne({ laboratoryId: req.laboratoryId, key, 'versions.0': { $exists: true } }).session(session);
  if (existing) return existing;
  const seed = { number: 1, definition: draft, createdBy: req.user._id };
  let record;
  if (source.laboratoryId) {
    record = await Formula.findOneAndUpdate({ ...rawDraftFilter(req), _id: source._id }, {
      $set: { key, versions: [seed], activeVersion: null, __v: 0 },
    }, { session, new: true });
  } else {
    [record] = await Formula.create([{ laboratoryId: req.laboratoryId, key, versions: [seed] }], { session });
  }
  if (!record) throw ApiError.conflict('Seed draft changed.');
  await audit(req, record, 'IMPORT_DRAFT', session);
  return record;
})));
router.get('/:id', params, handle(get));
router.get('/:id/usages', params, handle(async (req) => {
  await get(req);
  return require('../models/ParameterConfiguration').find({
    laboratoryId: req.laboratoryId,
    $or: [{ 'draft.formula.formulaId': req.params.id }, { 'approved.formula.formulaId': req.params.id }],
  }).lean();
}));
router.get('/:id/activation-impact/:version', validate(Joi.object({ id: id.required(), version: version.required() }), 'params'), handle(async (req) => {
  const formula = await get(req);
  const version = Number(req.params.version);
  if (!Number.isInteger(version) || version < 1) throw ApiError.badRequest('Invalid formula version.');
  select(formula, version);
  const assignments = await require('../models/ParameterConfiguration').find({
    laboratoryId: req.laboratoryId, 'approved.formula.formulaId': String(formula._id),
    'approved.formula.version': { $ne: version },
  }).select('testId parameterId approved.formula.version').lean();
  return { version, assignments };
}));
router.get('/:id/versions', params, handle(async (req) => (await get(req)).versions));
router.patch('/:id', ...mutate('DRAFT', (req, formula) => addVersion(req, formula, req.body.definition), { definition }));
router.post('/:id/validate', params, validate(Joi.object({ version })), handle(async (req) => {
  validateDefinition(select(await get(req), req.body.version).definition);
  return { valid: true };
}));
router.post('/:id/preview', params, validate(Joi.object({ version, values: values.required() })),
  handle(async (req) => calculate(select(await get(req), req.body.version).definition, req.body.values)));
router.post('/:id/approve', authorize(ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR), ...mutate('APPROVE', (req, formula) => {
  const revision = select(formula, req.body.version);
  if (revision.approvedAt) throw ApiError.conflict('Version is already approved.');
  revision.approvedBy = req.user._id;
  revision.approvedAt = new Date();
}, { version: version.required() }));
router.post('/:id/activate', authorize(ROLES.PATHOLOGIST, ROLES.ADMINISTRATOR), ...mutate('ACTIVATE', async (req, formula, session) => {
  const revision = select(formula, req.body.version);
  if (!revision.approvedAt) throw ApiError.conflict('Approve the formula version first.');
  const incompatible = await require('../models/ParameterConfiguration').exists({
    laboratoryId: req.laboratoryId, 'approved.formula.formulaId': String(formula._id),
    'approved.formula.version': { $ne: revision.number },
  }).session(session);
  if (incompatible) throw ApiError.conflict('Existing approved assignments use another version. Review them before activation.');
  formula.activeVersion = revision.number;
}, { version: version.required() }));
router.post('/:id/deactivate', ...mutate('DEACTIVATE', (req, formula) => { formula.activeVersion = null; }));
router.post('/:id/restore', ...mutate('RESTORE_DRAFT', (req, formula) => {
  const revision = select(formula, req.body.version);
  if (!revision.approvedAt) throw ApiError.conflict('Only approved versions can be restored.');
  addVersion(req, formula, revision.definition, revision.number);
}, { version: version.required() }));
module.exports = router;
