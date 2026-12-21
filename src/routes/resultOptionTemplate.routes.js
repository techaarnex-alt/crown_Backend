const router = require('express').Router();
const ResultOptionTemplate = require('../models/ResultOptionTemplate');
const { authenticate, authorize } = require('../middlewares/auth');
const { ROLES } = require('../constants/roles');
const { sendSuccess } = require('../utils/response');
const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const { adaptTemplate } = require('../services/labSeed.service');

router.get('/', authenticate, authorize(ROLES.ADMINISTRATOR, ROLES.PATHOLOGIST), catchAsync(async (req, res) => {
  if (!req.laboratoryId) throw ApiError.forbidden('Laboratory context is required.');
  const records = await ResultOptionTemplate.find({ $or: [{ laboratoryId: req.laboratoryId }, { laboratoryId: null }] }).lean();
  const byKey = new Map();
  for (const record of records) {
    if (!byKey.has(record.key) || record.laboratoryId) byKey.set(record.key, adaptTemplate(record));
  }
  const templates = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
  return sendSuccess(res, 200, 'Result option templates', templates);
}));

module.exports = router;
