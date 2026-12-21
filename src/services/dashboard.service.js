const mongoose = require('mongoose');
const Patient = require('../models/Patient');
const Report = require('../models/Report');
const Invoice = require('../models/Invoice');
const { getTodayReceived } = require('./billing.service');
const { REPORT_STATUS } = require('../constants/status');

const getReportReadyNotifications = (laboratoryId) =>
  Report.aggregate([
    {
      $match: {
        laboratoryId: new mongoose.Types.ObjectId(String(laboratoryId)),
        status: REPORT_STATUS.FINAL,
        finalisedAt: { $type: 'date' },
        'items.0': { $exists: true },
        items: { $not: { $elemMatch: { value: { $not: /\S/ } } } },
      },
    },
    { $sort: { finalisedAt: -1, _id: -1 } },
    {
      $lookup: {
        from: Patient.collection.name,
        localField: 'patientId',
        foreignField: '_id',
        pipeline: [{
          $match: {
            laboratoryId: new mongoose.Types.ObjectId(String(laboratoryId)),
            onlineReportRequested: true,
            isActive: true,
          },
        }, { $project: { title: 1, name: 1 } }],
        as: 'patient',
      },
    },
    { $unwind: '$patient' },
    { $limit: 50 },
    {
      $project: {
        reportNumber: 1,
        finalisedAt: 1,
        patientName: { $trim: { input: { $concat: [{ $ifNull: ['$patient.title', ''] }, ' ', '$patient.name'] } } },
      },
    },
  ]);

const getDashboardStats = async (laboratoryId) => {
  const labObjectId = new mongoose.Types.ObjectId(String(laboratoryId));

  const [
    patientCount,
    reportStats,
    billingStats,
    todayReceived,
    recentReports,
  ] = await Promise.all([
    Patient.countDocuments({ laboratoryId, isActive: true }),
    Report.aggregate([
      { $match: { laboratoryId: labObjectId } },
      {
        $group: {
          _id: null,
          totalReports: { $sum: 1 },
          draftReports: {
            $sum: { $cond: [{ $eq: ['$status', REPORT_STATUS.DRAFT] }, 1, 0] },
          },
          readyReports: {
            $sum: { $cond: [{ $eq: ['$status', REPORT_STATUS.FINAL] }, 1, 0] },
          },
        },
      },
    ]),
    Invoice.aggregate([
      { $match: { laboratoryId: labObjectId } },
      {
        $group: {
          _id: null,
          totalBilled: { $sum: '$total' },
          totalCollected: { $sum: '$paid' },
          totalOutstanding: { $sum: '$balance' },
        },
      },
    ]),
    getTodayReceived(laboratoryId),
    Report.find({ laboratoryId })
      .populate('patientId', 'patientNumber title name')
      .sort({ createdAt: -1 })
      .limit(6)
      .select('reportNumber patientId patientSnapshot fee paid status testGroupNames createdAt reportedOn')
      .lean(),
  ]);

  const reportAgg = reportStats[0] || { totalReports: 0, draftReports: 0, readyReports: 0 };
  const billingAgg = billingStats[0] || { totalBilled: 0, totalCollected: 0, totalOutstanding: 0 };

  return {
    metrics: {
      todayReceived,
      registeredPatients: patientCount,
      draftReports: reportAgg.draftReports,
      readyReports: reportAgg.readyReports,
      totalReports: reportAgg.totalReports,
      totalBilled: billingAgg.totalBilled,
      totalCollected: billingAgg.totalCollected,
      totalOutstanding: billingAgg.totalOutstanding,
    },
    recentReports,
  };
};

module.exports = {
  getDashboardStats,
  getReportReadyNotifications,
};
