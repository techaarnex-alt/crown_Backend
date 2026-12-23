const Doctor = require('../models/Doctor');
const Report = require('../models/Report');
const Settlement = require('../models/DoctorSettlement');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { logAuditEvent } = require('./audit.service');

const generateDoctorCode = async (laboratoryId) => {
  const count = await Doctor.countDocuments({ laboratoryId });
  return `DR-${String(count + 1).padStart(3, '0')}`;
};

const getDoctors = async (laboratoryId, query = {}) => {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 50));
  const skip = (page - 1) * limit;

  const filter = { laboratoryId, isActive: true };

  if (query.search) {
    const searchRegex = new RegExp(query.search.trim(), 'i');
    filter.$or = [
      { name: searchRegex },
      { doctorCode: searchRegex },
      { specialty: searchRegex },
      { mobile: searchRegex },
    ];
  }

  const [doctors, total] = await Promise.all([
    Doctor.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Doctor.countDocuments(filter),
  ]);

  return {
    doctors,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  };
};

const getDoctorById = async (laboratoryId, id) => {
  const doctor = await Doctor.findOne({ _id: id, laboratoryId, isActive: true }).lean();
  if (!doctor) {
    throw ApiError.notFound('Doctor not found', ERROR_CODES.NOT_FOUND);
  }
  return doctor;
};

const createDoctor = async (laboratoryId, data, actor = null, req = null) => {
  const doctorCode = data.doctorCode || (await generateDoctorCode(laboratoryId));

  const doctor = await Doctor.create({
    laboratoryId,
    doctorCode,
    name: data.name.trim(),
    specialty: data.specialty ? data.specialty.trim() : '',
    mobile: data.mobile ? data.mobile.trim() : '',
    address: data.address ? data.address.trim() : '',
    referralPercentage: Number(data.referralPercentage || 0),
  });

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Doctor',
    entityId: doctor._id,
    action: 'CREATE',
    afterJson: doctor.toObject(),
    req,
  });

  return doctor;
};

const updateDoctor = async (laboratoryId, id, data, actor = null, req = null) => {
  const doctor = await Doctor.findOne({ _id: id, laboratoryId, isActive: true });
  if (!doctor) {
    throw ApiError.notFound('Doctor not found', ERROR_CODES.NOT_FOUND);
  }

  const beforeJson = doctor.toObject();

  ['name', 'specialty', 'mobile', 'address', 'referralPercentage', 'isActive'].forEach((field) => {
    if (data[field] !== undefined) {
      doctor[field] = data[field];
    }
  });

  await doctor.save();

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Doctor',
    entityId: doctor._id,
    action: 'UPDATE',
    beforeJson,
    afterJson: doctor.toObject(),
    req,
  });

  return doctor;
};

const getDoctorEarnings = async (laboratoryId, doctorId, options = {}) => {
  const doctor = await Doctor.findOne({ _id: doctorId, laboratoryId, isActive: true }).lean();
  if (!doctor) {
    throw ApiError.notFound('Doctor not found', ERROR_CODES.NOT_FOUND);
  }

  const filter = {
    laboratoryId,
    doctorId: doctor._id,
  };

  if (options.startDate || options.endDate) {
    filter.createdAt = {};
    if (options.startDate) filter.createdAt.$gte = new Date(options.startDate);
    if (options.endDate) filter.createdAt.$lte = new Date(options.endDate);
  }

  // Fetch reports to calculate historical earnings strictly using snapshot percentage
  const reports = await Report.find(filter)
    .select('reportNumber fee paid doctorSnapshot createdAt')
    .sort({ createdAt: -1 })
    .lean();

  let totalBilled = 0;
  let totalEarnings = 0;

  const itemizedReports = reports.map((rep) => {
    const fee = Number(rep.fee || 0);
    // Crucial rule: Use doctorSnapshot.referralPercentage, NEVER current doctor.referralPercentage
    const snapshotPercentage = rep.doctorSnapshot?.referralPercentage ?? 0;
    const earning = (fee * snapshotPercentage) / 100;

    totalBilled += fee;
    totalEarnings += earning;

    return {
      reportId: rep._id,
      reportNumber: rep.reportNumber,
      fee,
      paid: rep.paid,
      referralPercentageSnapshot: snapshotPercentage,
      earning,
      createdAt: rep.createdAt,
    };
  });

  return {
    doctor: {
      id: doctor._id,
      doctorCode: doctor.doctorCode,
      name: doctor.name,
      currentReferralPercentage: doctor.referralPercentage,
    },
    summary: {
      reportCount: reports.length,
      totalBilled,
      totalEarnings,
    },
    reports: itemizedReports,
  };
};

// Apply payments to the oldest unpaid referrals first. Each period is a
// suffix of the same ledger, so it cannot contain more than the unpaid total.
function withPending(row, settledPaise) {
  const pendingPaise = Math.max(0, row.earnedPaise - settledPaise);
  return { ...row, settledPaise, pendingPaise,
    todayPendingPaise: Math.min(pendingPaise, row.todayPendingPaise),
    monthPendingPaise: Math.min(pendingPaise, row.monthPendingPaise),
    yearPendingPaise: Math.min(pendingPaise, row.yearPendingPaise) };
}

async function getDoctorBalances(laboratoryId, id) {
  const doctors = await Doctor.find({ laboratoryId, isActive: true, ...(id && { _id: id }) })
    .select('name doctorCode isActive').sort({ name: 1 }).lean();
  if (!doctors.length) return [];
  const match = { laboratoryId: new Doctor.base.Types.ObjectId(laboratoryId),
    doctorId: { $in: doctors.map(d => d._id) } };
  const istOffset = 330 * 60000;
  const local = new Date(Date.now() + istOffset);
  const start = (month, day) => new Date(Date.UTC(local.getUTCFullYear(), month, day) - istOffset);
  const month = local.getUTCMonth();
  const earning = { $multiply: ['$fee', '$doctorSnapshot.referralPercentage'] };
  const since = date => ({ $sum: { $cond: [{ $gte: ['$createdAt', date] }, earning, 0] } });
  const [earnings, payments] = await Promise.all([
    Report.aggregate([
      { $match: match },
      // Fee (rupees) times the historical percentage gives paise.
      { $group: { _id: '$doctorId', total: { $sum: earning },
        today: since(start(month, local.getUTCDate())), month: since(start(month, 1)), year: since(start(0, 1)) } },
    ]),
    Settlement.aggregate([
      { $match: match },
      { $group: { _id: '$doctorId', total: { $sum: '$amountPaise' }, lastSettlement: { $max: '$createdAt' } } },
    ]),
  ]);
  const earned = new Map(earnings.map(row => [String(row._id), row]));
  const paid = new Map(payments.map(row => [String(row._id), row]));
  return doctors.map(doctor => {
    const key = String(doctor._id);
    const totals = earned.get(key);
    return withPending({ ...doctor, lastSettlement: paid.get(key)?.lastSettlement,
      earnedPaise: Math.round(totals?.total ?? 0),
      todayPendingPaise: Math.round(totals?.today ?? 0),
      monthPendingPaise: Math.round(totals?.month ?? 0),
      yearPendingPaise: Math.round(totals?.year ?? 0),
    }, paid.get(key)?.total || 0);
  });
}

async function getSettlementHistory(laboratoryId) {
  const payments = await Settlement.find({ laboratoryId })
    .sort({ createdAt: -1 })
    .populate({ path: 'doctorId', select: 'name doctorCode', match: { laboratoryId } })
    .populate({ path: 'settledBy', select: 'name', match: { laboratoryId } })
    .lean();
  return payments.map(payment => {
    // The original settlement key includes the cumulative amount paid before this entry.
    const [doctorId, previous] = payment._id.split(':');
    const { amountPaise, pendingBeforePaise, createdAt } = payment;
    return {
      _id: payment._id, doctorId, createdAt, amountPaise,
      name: payment.doctorId?.name, doctorCode: payment.doctorId?.doctorCode,
      recordedBy: payment.settledBy?.name,
      settledToDatePaise: Number(previous) + amountPaise,
      pendingBeforePaise: pendingBeforePaise ?? null,
      remainingPaise: pendingBeforePaise == null ? null : pendingBeforePaise - amountPaise,
    };
  });
}

async function settleDoctor(laboratoryId, id, actorId, body) {
  if (!/^[a-f\d]{24}$/i.test(id)) throw ApiError.badRequest('Invalid doctor ID');
  const [row] = await getDoctorBalances(laboratoryId, id);
  if (!row) throw ApiError.notFound('Doctor not found');
  if (!Number.isSafeInteger(row.pendingPaise) || row.pendingPaise <= 0 ||
      row.pendingPaise !== body?.pendingPaise || row.settledPaise !== body?.settledPaise) {
    throw ApiError.conflict('Balance changed. Refresh Doctor IP before settling.');
  }
  // Older clients omit the amount for full settlement.
  const { amountPaise = row.pendingPaise } = body;
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0 || amountPaise > row.pendingPaise) {
    throw ApiError.badRequest('Payment must be positive and within the pending balance.');
  }
  try {
    const payment = await Settlement.create({
      _id: row._id + ':' + row.settledPaise, laboratoryId, doctorId: row._id,
      settledBy: actorId, amountPaise, pendingBeforePaise: row.pendingPaise,
    });
    return withPending({ ...row, lastSettlement: payment.createdAt }, row.settledPaise + amountPaise);
  } catch (error) {
    if (error.code === 11000) throw ApiError.conflict('Already settled. Refresh Doctor IP.');
    throw error;
  }
}

module.exports = {
  getSettlementHistory,
  getDoctorBalances,
  settleDoctor,
  getDoctors,
  getDoctorById,
  createDoctor,
  updateDoctor,
  getDoctorEarnings,
};
