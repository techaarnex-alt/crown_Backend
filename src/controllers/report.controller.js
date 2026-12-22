const catchAsync = require('../utils/catchAsync');
const { sendSuccess } = require('../utils/response');
const reportService = require('../services/report.service');
const { qualitativeOptions } = require('../utils/referenceRange');

const { isInterpretation, publishable } = require('../services/interpretations');
const { ROLES } = require('../constants/roles');

const withLegacyOptions = (report, user, queue = false) => {
  const value = typeof report.toObject === 'function' ? report.toObject({ virtuals: true }) : report;
  const clinical = [ROLES.ADMINISTRATOR, ROLES.TECHNICIAN, ROLES.PATHOLOGIST].includes(user?.role);
  const included = new Set((value.finalResultIds || []).map(String));
  const items = (value.items || []).filter(item => clinical || !isInterpretation(item) ||
    (value.status === 'Final' && included.has(String(item._id)) && publishable(item)));
  if (queue) return { ...value, items: items.map(item => isInterpretation(item) ? item : {
    testNameSnapshot: item.testNameSnapshot, bookedServiceId: item.bookedServiceId
  }) };
  return { ...value, ...(!clinical && { finalizedRevisions: undefined }), items: items.map((item) =>
    item.resultConfig || isInterpretation(item) ? item : {
      ...item,
      legacyResultOptions: qualitativeOptions(item.rangeSnapshot, item.inputType, item.testNameSnapshot),
    }) };
};

const getReports = catchAsync(async (req, res) => {
  const result = await reportService.getReports(req.laboratoryId, req.query);
  return sendSuccess(res, 200, 'Reports retrieved successfully', result.reports.map(report => withLegacyOptions(report, req.user, req.query.view === 'queue')), {
    pagination: result.pagination,
  });
});

const getReportById = catchAsync(async (req, res) => {
  const report = await reportService.getReportById(req.laboratoryId, req.params.id);
  return sendSuccess(res, 200, 'Report retrieved successfully', withLegacyOptions(report, req.user));
});

const createReport = catchAsync(async (req, res) => {
  const result = await reportService.createReport(req.laboratoryId, req.body, req.user, req);
  return sendSuccess(res, 201, 'Draft report created successfully', withLegacyOptions(result.report, req.user));
});

const updateResults = catchAsync(async (req, res) => {
  const report = await reportService.updateResults(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Results saved successfully', withLegacyOptions(report, req.user));
});

const finalizeReport = catchAsync(async (req, res) => {
  const report = await reportService.finalizeReport(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Report finalised successfully', withLegacyOptions(report, req.user));
});

const reopenReport = catchAsync(async (req, res) => {
  const report = await reportService.reopenReport(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Report reopened successfully for corrections', withLegacyOptions(report, req.user));
});

const requestDocument = catchAsync(async (req, res) => {
  const document = await reportService.requestDocument(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 201, 'Document generated successfully', document);
});

const updateReport = catchAsync(async (req, res) => {
  const report = await reportService.updateReport(
    req.laboratoryId,
    req.params.id,
    req.body,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Report updated successfully', withLegacyOptions(report, req.user));
});

const reorderReportItems = catchAsync(async (req, res) => {
  const report = await reportService.reorderReportItems(
    req.laboratoryId,
    req.params.id,
    req.body.orderedItemIds,
    req.user,
    req
  );
  return sendSuccess(res, 200, 'Report items reordered successfully', withLegacyOptions(report, req.user));
});

const previewResults = catchAsync(async (req, res) => {
  const items = await reportService.previewResults(req.laboratoryId, req.params.id, req.body.items);
  return sendSuccess(res, 200, 'Results preview', items);
});

const applyApprovedFormulas = catchAsync(async (req, res) => {
  const result = await reportService.applyApprovedFormulas(req.laboratoryId, req.params.id,
    req.body.expectedVersion, req.user, req, req.body.refreshStale);
  return sendSuccess(res, 200, 'Approved formulas applied', result);
});

const getFormulaPreviews = catchAsync(async (req, res) => {
  const result = await reportService.getFormulaPreviews(req.laboratoryId, req.params.id);
  return sendSuccess(res, 200, 'Formula previews', result);
});

const saveCalculationInputs = catchAsync(async (req, res) => {
  const report = await reportService.saveCalculationInputs(req.laboratoryId, req.params.id, req.body, req.user, req);
  return sendSuccess(res, 200, 'Calculation inputs saved', withLegacyOptions(report, req.user));
});

module.exports = {
  withLegacyOptions,
  saveCalculationInputs,
  getFormulaPreviews,
  applyApprovedFormulas,
  previewResults,
  getReports,
  getReportById,
  createReport,
  updateResults,
  finalizeReport,
  reopenReport,
  requestDocument,
  updateReport,
  reorderReportItems,
};
