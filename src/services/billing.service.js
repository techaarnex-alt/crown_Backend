const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Report = require('../models/Report');
const Patient = require('../models/Patient');
const ApiError = require('../utils/ApiError');
const ERROR_CODES = require('../constants/errorCodes');
const { INVOICE_STATUS, PAYMENT_KINDS } = require('../constants/status');
const { logAuditEvent } = require('./audit.service');

const getInvoices = async (laboratoryId, query = {}) => {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, parseInt(query.limit, 10) || 20));
  const skip = (page - 1) * limit;

  const filter = { laboratoryId };

  if (query.status) {
    filter.status = query.status;
  }
  if (query.reportId) {
    filter.reportId = query.reportId;
  }
  if (query.patientId) {
    filter.patientId = query.patientId;
  }

  const [invoices, total] = await Promise.all([
    Invoice.find(filter)
      .populate('patientId', 'patientNumber title name mobile')
      .populate('reportId', 'reportNumber fee discount paid paymentMethod status')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Invoice.countDocuments(filter),
  ]);

  return {
    invoices,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  };
};

const createInvoice = async (laboratoryId, data, actor = null, req = null) => {
  const report = await Report.findOne({ _id: data.reportId, laboratoryId });
  if (!report) {
    throw ApiError.notFound('Report not found');
  }

  const existingInvoice = await Invoice.findOne({ reportId: report._id, laboratoryId });
  if (existingInvoice) {
    return existingInvoice;
  }

  const invoiceCount = await Invoice.countDocuments({ laboratoryId });
  const invoiceNumber = `CPC/INV/${String(invoiceCount + 1).padStart(4, '0')}`;
  const total = data.total != null ? Number(data.total) : Number(report.fee || 0);
  const discount = data.discount != null ? Number(data.discount) : Number(report.discount || 0);
  const netTotal = Math.max(0, total - discount);

  const lineItems = Array.isArray(report.bookedServices) && report.bookedServices.length > 0
    ? report.bookedServices.map((s) => ({
        serviceId: s.serviceId,
        bookableTestId: s.bookableTestId,
        testName: s.name,
        testType: s.testType,
        rate: s.rateSnapshot,
      }))
    : (report.items || []).map((item) => ({
        serviceId: item.bookedServiceId || '',
        bookableTestId: item.bookableTestId || '',
        testName: item.testNameSnapshot,
        testType: item.testType || 'single_parameter',
        rate: item.rateSnapshot,
      }));

  const invoice = await Invoice.create({
    laboratoryId,
    invoiceNumber,
    reportId: report._id,
    patientId: report.patientId,
    total,
    discount,
    paid: 0,
    balance: netTotal,
    status: INVOICE_STATUS.PENDING,
    itemSnapshots: lineItems,
  });

  await logAuditEvent({
    laboratoryId,
    actorId: actor?._id,
    actorRole: actor?.role,
    entityType: 'Invoice',
    entityId: invoice._id,
    action: 'CREATE',
    afterJson: invoice.toObject(),
    req,
  });

  return invoice;
};

const recordPayment = async (laboratoryId, invoiceId, data, actor = null, req = null) => {
  const clientRequestId = String(data.clientRequestId || '').trim();
  if (clientRequestId) {
    const existingPayment = await Payment.findOne({ laboratoryId, clientRequestId })
      .populate('invoiceId', 'invoiceNumber total discount paid refunded balance status')
      .lean();
    if (existingPayment) {
      return {
        payment: existingPayment,
        invoice: {
          id: existingPayment.invoiceId?._id || invoiceId,
          invoiceNumber: existingPayment.invoiceId?.invoiceNumber,
          total: existingPayment.invoiceId?.total,
          paid: existingPayment.invoiceId?.paid,
          refunded: existingPayment.invoiceId?.refunded || 0,
          balance: existingPayment.invoiceId?.balance,
          status: existingPayment.invoiceId?.status,
        },
        duplicate: true,
      };
    }
  }
  const session = await mongoose.startSession();
  session.startTransaction();

  try {
    const invoice = await Invoice.findOne({ _id: invoiceId, laboratoryId }).session(session);
    if (!invoice) {
      throw ApiError.notFound('Invoice not found');
    }

    if (invoice.status === INVOICE_STATUS.PAID || Number(invoice.balance || 0) <= 0) {
      throw new ApiError(
        400,
        'Payment has already been collected in full for this invoice.',
        ERROR_CODES.OVERPAYMENT_NOT_ALLOWED
      );
    }

    const paymentAmount = Number(data.amount);
    if (isNaN(paymentAmount) || paymentAmount <= 0) {
      throw ApiError.badRequest('Payment amount must be a positive number');
    }

    if (data.discount != null) {
      invoice.discount = Math.max(0, Number(data.discount));
    }

    const currentPaid = Number(invoice.paid || 0);
    const invoiceTotal = Number(invoice.total || 0);
    const invoiceDiscount = Number(invoice.discount || 0);
    const invoiceNetTotal = Math.max(0, invoiceTotal - invoiceDiscount);
    const currentRefunded = Number(invoice.refunded || 0);
    const newPaid = currentPaid + paymentAmount;

    // Prevent overpayment
    if (newPaid - currentRefunded > invoiceNetTotal) {
      throw new ApiError(
        400,
        `Payment of ₹${paymentAmount.toFixed(2)} exceeds remaining balance of ₹${Math.max(0, invoiceNetTotal - currentPaid).toFixed(2)}`,
        ERROR_CODES.OVERPAYMENT_NOT_ALLOWED
      );
    }

    // Append-only payment record
    const [payment] = await Payment.create(
      [
        {
          laboratoryId,
          invoiceId: invoice._id,
          reportId: invoice.reportId,
          amount: paymentAmount,
          kind: PAYMENT_KINDS.PAYMENT,
          method: data.method || 'Cash',
          reference: data.reference ? data.reference.trim() : '',
          ...(clientRequestId ? { clientRequestId } : {}),
          notes: data.notes ? data.notes.trim() : '',
          receivedBy: actor?._id || null,
          paidAt: new Date(),
        },
      ],
      { session }
    );

    // Update invoice balance and status
    invoice.paid = newPaid;
    invoice.grandTotal = invoiceNetTotal;
    invoice.balance = Math.max(0, invoiceNetTotal - (newPaid - currentRefunded));
    invoice.status = invoice.balance === 0 ? INVOICE_STATUS.PAID : (newPaid > currentRefunded ? INVOICE_STATUS.PARTIAL : INVOICE_STATUS.PENDING);
    await invoice.save({ session });

    // Update report paid amount
    await Report.updateOne(
      { _id: invoice.reportId, laboratoryId },
      { $set: { paid: newPaid - currentRefunded, discount: invoiceDiscount, paymentMethod: data.method || 'Cash' } },
      { session }
    );

    await logAuditEvent({
      laboratoryId,
      actorId: actor?._id,
      actorRole: actor?.role,
      entityType: 'Payment',
      entityId: payment._id,
      action: 'PAYMENT_RECORDED',
      afterJson: payment.toObject(),
      req,
      session,
    });

    await session.commitTransaction();
    session.endSession();

    return {
      payment,
      invoice: {
        id: invoice._id,
        invoiceNumber: invoice.invoiceNumber,
        total: invoice.total,
        paid: invoice.paid,
        refunded: invoice.refunded || 0,
        balance: invoice.balance,
        status: invoice.status,
      },
    };
  } catch (error) {
    await session.abortTransaction();
    session.endSession();
    throw error;
  }
};

const istDateKey = (value) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(value));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
};

const startOfIstDay = (key) => new Date(`${key}T00:00:00.000+05:30`);
const endOfIstDay = (key) => new Date(`${key}T23:59:59.999+05:30`);

const shiftIstDate = (key, days) => {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
};

const resolveDateRange = (query = {}) => {
  const today = istDateKey(new Date());
  const preset = query.datePreset || '';
  let start = query.startDate || '';
  let end = query.endDate || '';
  if (preset === 'today') start = end = today;
  if (preset === 'yesterday') start = end = shiftIstDate(today, -1);
  if (preset === 'thisWeek') {
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay() || 7;
    start = shiftIstDate(today, -(weekday - 1)); end = today;
  }
  if (preset === 'lastWeek') {
    const weekday = new Date(`${today}T12:00:00Z`).getUTCDay() || 7;
    end = shiftIstDate(today, -weekday); start = shiftIstDate(end, -6);
  }
  if (preset === 'thisMonth') { start = `${today.slice(0, 7)}-01`; end = today; }
  if (preset === 'lastMonth') {
    const currentMonthStart = `${today.slice(0, 7)}-01`;
    end = shiftIstDate(currentMonthStart, -1); start = `${end.slice(0, 7)}-01`;
  }
  if (preset === 'financialYear') {
    const [year, month] = today.split('-').map(Number);
    start = `${month >= 4 ? year : year - 1}-04-01`; end = today;
  }
  return {
    start: /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : '',
    end: /^\d{4}-\d{2}-\d{2}$/.test(end) ? end : '',
  };
};

const amount = (value) => Number(value || 0);
const sum = (rows, selector) => rows.reduce((total, row) => total + amount(selector(row)), 0);

const buildInvoiceFilter = async (laboratoryId, query = {}) => {
  const filter = { laboratoryId };
  const { start, end } = resolveDateRange(query);
  if (start || end) {
    filter.issuedAt = {};
    if (start) filter.issuedAt.$gte = startOfIstDay(start);
    if (end) filter.issuedAt.$lte = endOfIstDay(end);
  }
  const statusMap = { Unpaid: INVOICE_STATUS.PENDING, 'Partially Paid': INVOICE_STATUS.PARTIAL, Paid: INVOICE_STATUS.PAID, Refunded: INVOICE_STATUS.REFUNDED };
  if (query.paymentStatus && query.paymentStatus !== 'All') filter.status = statusMap[query.paymentStatus] || query.paymentStatus;
  if (query.invoiceNumber) filter.invoiceNumber = String(query.invoiceNumber).trim().toUpperCase();
  if (query.patientId) filter.patientId = query.patientId;

  if (query.patientName || query.search) {
    const term = String(query.patientName || query.search).trim();
    if (term) {
      const regex = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      const patients = await Patient.find({ laboratoryId, $or: [{ name: regex }, { patientNumber: regex }, { mobile: regex }] }).select('_id').lean();
      filter.patientId = { $in: patients.map((patient) => patient._id) };
    }
  }

  if (query.doctorId || query.testCategory) {
    const reportFilter = { laboratoryId };
    if (query.doctorId) reportFilter.doctorId = query.doctorId;
    if (query.testCategory) reportFilter['bookedServices.categoryName'] = query.testCategory;
    const reports = await Report.find(reportFilter).select('_id').lean();
    filter.reportId = { $in: reports.map((report) => report._id) };
  }
  return filter;
};

const invoiceSnapshot = (invoice) => ({
  id: invoice._id,
  invoiceNumber: invoice.invoiceNumber,
  issuedAt: invoice.issuedAt,
  total: amount(invoice.total),
  discount: amount(invoice.discount),
  netPayable: Math.max(0, amount(invoice.total) - amount(invoice.discount)),
  received: Math.max(0, amount(invoice.paid) - amount(invoice.refunded)),
  refunded: amount(invoice.refunded),
  pending: amount(invoice.balance),
  status: invoice.status,
  patient: invoice.patientId,
  report: invoice.reportId,
  tests: (invoice.itemSnapshots || []).map((item) => item.testName).filter(Boolean),
});

const getInvoicePaymentHistory = async (laboratoryId, invoiceId) => {
  const invoice = await Invoice.findOne({ _id: invoiceId, laboratoryId })
    .populate('patientId', 'patientNumber title name mobile')
    .populate('reportId', 'reportNumber doctorSnapshot')
    .lean();
  if (!invoice) throw ApiError.notFound('Invoice not found');
  const events = await Payment.find({ laboratoryId, invoiceId })
    .populate('receivedBy', 'name username role')
    .sort({ paidAt: 1, createdAt: 1, _id: 1 })
    .lean();
  let balance = Math.max(0, amount(invoice.total) - amount(invoice.discount));
  const timeline = events.map((event) => {
    const isRefund = event.kind === PAYMENT_KINDS.REFUND;
    balance += isRefund ? amount(event.amount) : -amount(event.amount);
    return {
      id: event._id,
      kind: isRefund ? 'Refund' : 'Payment',
      amount: amount(event.amount),
      method: event.method || 'Not Recorded',
      reference: event.reference || 'Not Recorded',
      paidAt: event.paidAt,
      receivedBy: event.receivedBy || null,
      notes: event.notes || '',
      balanceAfter: Math.max(0, balance),
    };
  });
  return { invoice: invoiceSnapshot(invoice), timeline };
};

const recordRefund = async (laboratoryId, invoiceId, data, actor = null, req = null) => {
  const session = await mongoose.startSession();
  session.startTransaction();
  try {
    const invoice = await Invoice.findOne({ _id: invoiceId, laboratoryId }).session(session);
    if (!invoice) throw ApiError.notFound('Invoice not found');
    const refundAmount = amount(data.amount);
    const refundable = Math.max(0, amount(invoice.paid) - amount(invoice.refunded));
    if (!refundAmount || refundAmount > refundable) {
      throw ApiError.badRequest(`Refund amount cannot exceed the received amount of ₹${refundable.toFixed(2)}.`);
    }
    const [refund] = await Payment.create([{
      laboratoryId, invoiceId: invoice._id, reportId: invoice.reportId, amount: refundAmount,
      kind: PAYMENT_KINDS.REFUND, method: data.method || 'Other', reference: String(data.reference || '').trim(),
      notes: String(data.notes || '').trim(), receivedBy: actor?._id || null, paidAt: new Date(),
      ...(String(data.clientRequestId || '').trim() ? { clientRequestId: String(data.clientRequestId).trim() } : {}),
    }], { session });
    invoice.refunded = amount(invoice.refunded) + refundAmount;
    const netPayable = Math.max(0, amount(invoice.total) - amount(invoice.discount));
    const netReceived = amount(invoice.paid) - amount(invoice.refunded);
    invoice.balance = Math.max(0, netPayable - netReceived);
    invoice.status = netReceived === 0 && amount(invoice.refunded) > 0
      ? INVOICE_STATUS.REFUNDED
      : netReceived >= netPayable ? INVOICE_STATUS.PAID
        : netReceived > 0 ? INVOICE_STATUS.PARTIAL : INVOICE_STATUS.PENDING;
    await invoice.save({ session });
    await Report.updateOne({ _id: invoice.reportId, laboratoryId }, { $set: { paid: netReceived } }, { session });
    await logAuditEvent({ laboratoryId, actorId: actor?._id, actorRole: actor?.role, entityType: 'Payment', entityId: refund._id, action: 'REFUND_RECORDED', afterJson: refund.toObject(), req, session });
    await session.commitTransaction();
    return { refund, invoice: invoiceSnapshot(invoice) };
  } catch (error) {
    await session.abortTransaction();
    throw error;
  } finally {
    session.endSession();
  }
};

const getTodayReceived = async (laboratoryId, today = istDateKey(new Date())) => {
  const payments = await Payment.find({
    laboratoryId, paidAt: { $gte: startOfIstDay(today), $lte: endOfIstDay(today) },
  }).select('amount kind').lean();
  return sum(payments, payment => Math.round(amount(payment.amount) * 100)
    * (payment.kind === PAYMENT_KINDS.REFUND ? -1 : 1)) / 100;
};

const getBusinessReport = async (laboratoryId, query = {}) => {
  const invoiceFilter = await buildInvoiceFilter(laboratoryId, query);
  // A payment may settle a bill issued before the selected period.
  const { issuedAt, ...invoiceMatch } = invoiceFilter;
  const { start, end } = resolveDateRange(query);
  if (start && end && start > end) throw ApiError.badRequest('From date must not be after To date.');
  const paymentFilter = { laboratoryId };
  if (issuedAt) paymentFilter.paidAt = issuedAt;
  if (query.paymentMode && query.paymentMode !== 'All') paymentFilter.method = query.paymentMode;
  if (query.staffId) paymentFilter.receivedBy = query.staffId;
  const events = await Payment.find(paymentFilter)
    .populate('receivedBy', 'name username role')
    .populate({
      path: 'invoiceId', match: invoiceMatch, select: 'invoiceNumber patientId reportId',
      populate: [{ path: 'patientId', select: 'patientNumber title name mobile' },
        { path: 'reportId', select: 'reportNumber doctorSnapshot' }],
    })
    .sort({ paidAt: -1, _id: -1 }).lean();
  const payments = events.filter(event => event.invoiceId);
  if (paymentFilter.method || paymentFilter.receivedBy) {
    invoiceFilter._id = { $in: payments.map(event => event.invoiceId._id) };
  }
  const invoices = await Invoice.find(invoiceFilter)
    .populate('patientId', 'patientNumber title name mobile')
    .populate('reportId', 'reportNumber doctorSnapshot doctorId bookedServices')
    .sort({ issuedAt: -1, _id: -1 })
    .lean();
  const lastPaid = new Map();
  for (const event of payments) {
    const id = String(event.invoiceId._id);
    if (event.kind !== PAYMENT_KINDS.REFUND && !lastPaid.has(id)) lastPaid.set(id, event.paidAt);
  }
  const paymentRows = payments.filter((payment) => payment.kind !== PAYMENT_KINDS.REFUND);
  const refundRows = payments.filter((payment) => payment.kind === PAYMENT_KINDS.REFUND);
  const netPayable = sum(invoices, (invoice) => amount(invoice.total) - amount(invoice.discount));
  const received = sum(paymentRows, (payment) => payment.amount);
  const refunds = sum(refundRows, (payment) => payment.amount);
  const modeSummary = Object.values(require('../constants/status').PAYMENT_METHODS).map((method) => ({
    method,
    amount: sum(paymentRows.filter((payment) => payment.method === method), (payment) => payment.amount),
    count: paymentRows.filter((payment) => payment.method === method).length,
  })).filter((row) => row.amount || row.count);
  const statusCount = (status) => invoices.filter((invoice) => invoice.status === status).length;
  const page = Math.max(1, Number(query.page) || 1);
  const limit = query.includeAllTransactions === 'true' ? Math.max(1, payments.length) : Math.min(100, Math.max(1, Number(query.limit) || 25));
  const transactionRows = payments.slice((page - 1) * limit, page * limit).map((payment) => ({
    id: payment._id, kind: payment.kind === PAYMENT_KINDS.REFUND ? 'Refund' : 'Payment', amount: amount(payment.amount),
    method: payment.method, reference: payment.reference || 'Not Recorded', paidAt: payment.paidAt,
    receivedBy: payment.receivedBy, invoice: payment.invoiceId,
  }));
  const dailyMap = new Map();
  payments.forEach((payment) => {
    const key = istDateKey(payment.paidAt);
    const current = dailyMap.get(key) || { date: key, received: 0, refunds: 0, transactions: 0 };
    if (payment.kind === PAYMENT_KINDS.REFUND) current.refunds += amount(payment.amount);
    else current.received += amount(payment.amount);
    current.transactions += 1;
    dailyMap.set(key, current);
  });
  const testRevenue = new Map();
  invoices.forEach((invoice) => (invoice.itemSnapshots || []).forEach((item) => {
    const key = item.testName || 'Not Recorded';
    const row = testRevenue.get(key) || { name: key, amount: 0, count: 0 };
    row.amount += amount(item.rate); row.count += 1; testRevenue.set(key, row);
  }));
  const doctorRevenue = new Map();
  invoices.forEach((invoice) => {
    const doctor = invoice.reportId?.doctorSnapshot?.name || 'Self';
    const row = doctorRevenue.get(doctor) || { name: doctor, amount: 0, invoices: 0 };
    row.amount += Math.max(0, amount(invoice.total) - amount(invoice.discount)); row.invoices += 1; doctorRevenue.set(doctor, row);
  });
  const staffCollections = new Map();
  paymentRows.forEach((payment) => {
    const name = payment.receivedBy?.name || payment.receivedBy?.username || 'Not Recorded';
    const row = staffCollections.get(name) || { name, amount: 0, count: 0 };
    row.amount += amount(payment.amount); row.count += 1; staffCollections.set(name, row);
  });
  const today = istDateKey(new Date());
  const [todayInvoices, todayReceived] = await Promise.all([
    Invoice.find({ laboratoryId, issuedAt: { $gte: startOfIstDay(today), $lte: endOfIstDay(today) } }).select('total discount balance').lean(),
    getTodayReceived(laboratoryId, today),
  ]);
  return {
    range: { start, end },
    overview: {
      todayBilling: sum(todayInvoices, (invoice) => invoice.total),
      todayReceived,
      todayPending: sum(todayInvoices, (invoice) => invoice.balance),
      totalBilling: sum(invoices, (invoice) => invoice.total), netPayable, totalReceived: received - refunds,
      totalOutstanding: sum(invoices, (invoice) => invoice.balance), totalDiscount: sum(invoices, (invoice) => invoice.discount),
      totalRefund: refunds, totalPatients: new Set(invoices.map((invoice) => String(invoice.patientId?._id || invoice.patientId))).size,
      fullyPaidBills: statusCount(INVOICE_STATUS.PAID), partiallyPaidBills: statusCount(INVOICE_STATUS.PARTIAL),
      unpaidBills: statusCount(INVOICE_STATUS.PENDING), refundedBills: statusCount(INVOICE_STATUS.REFUNDED),
    },
    paymentModes: modeSummary,
    transactions: { rows: transactionRows, pagination: { page, limit, total: payments.length, pages: Math.max(1, Math.ceil(payments.length / limit)) } },
    invoices: invoices.map(invoiceSnapshot),
    outstanding: invoices.filter((invoice) => amount(invoice.balance) > 0).map((invoice) => ({ ...invoiceSnapshot(invoice), lastPaymentAt: lastPaid.get(String(invoice._id)) || null })),
    dailyCollections: Array.from(dailyMap.values()).sort((a, b) => b.date.localeCompare(a)).map((row) => ({ ...row, net: row.received - row.refunds })),
    charts: { revenueTrend: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b)).map((row) => ({ date: row.date, received: row.received, pending: 0 })), testRevenue: Array.from(testRevenue.values()).sort((a, b) => b.amount - a.amount), doctorRevenue: Array.from(doctorRevenue.values()).sort((a, b) => b.amount - a.amount), staffCollections: Array.from(staffCollections.values()).sort((a, b) => b.amount - a.amount) },
  };
};

const getBillingSummary = async (laboratoryId, options = {}) => {
  const matchFilter = { laboratoryId: new mongoose.Types.ObjectId(String(laboratoryId)) };

  if (options.startDate || options.endDate) {
    matchFilter.createdAt = {};
    if (options.startDate) matchFilter.createdAt.$gte = new Date(options.startDate);
    if (options.endDate) matchFilter.createdAt.$lte = new Date(options.endDate);
  }

  // Aggregation pipeline for billing summary metrics
  const summaryResult = await Invoice.aggregate([
    { $match: matchFilter },
    {
      $group: {
        _id: null,
        totalInvoices: { $sum: 1 },
        totalBilled: { $sum: '$total' },
        totalCollected: { $sum: '$paid' },
        totalOutstanding: { $sum: '$balance' },
        paidInvoices: {
          $sum: { $cond: [{ $eq: ['$status', INVOICE_STATUS.PAID] }, 1, 0] },
        },
        partialInvoices: {
          $sum: { $cond: [{ $eq: ['$status', INVOICE_STATUS.PARTIAL] }, 1, 0] },
        },
        pendingInvoices: {
          $sum: { $cond: [{ $eq: ['$status', INVOICE_STATUS.PENDING] }, 1, 0] },
        },
      },
    },
  ]);

  const summary = summaryResult[0] || {
    totalInvoices: 0,
    totalBilled: 0,
    totalCollected: 0,
    totalOutstanding: 0,
    paidInvoices: 0,
    partialInvoices: 0,
    pendingInvoices: 0,
  };

  delete summary._id;

  return summary;
};

module.exports = {
  getInvoices,
  createInvoice,
  recordPayment,
  recordRefund,
  getInvoicePaymentHistory,
  getTodayReceived,
  getBusinessReport,
  getBillingSummary,
};
