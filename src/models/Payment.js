const mongoose = require('mongoose');
const { PAYMENT_METHODS, PAYMENT_KINDS } = require('../constants/status');

const paymentSchema = new mongoose.Schema(
  {
    laboratoryId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Laboratory',
      required: [true, 'Laboratory reference is required'],
      index: true,
    },
    invoiceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Invoice',
      required: [true, 'Invoice reference is required'],
      index: true,
    },
    reportId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Report',
      required: [true, 'Report reference is required'],
      index: true,
    },
    amount: {
      type: Number,
      required: [true, 'Payment amount is required'],
      min: [0.01, 'Payment amount must be greater than zero'],
    },
    kind: {
      type: String,
      enum: Object.values(PAYMENT_KINDS),
      default: PAYMENT_KINDS.PAYMENT,
      index: true,
    },
    paidAt: {
      type: Date,
      default: Date.now,
    },
    method: {
      type: String,
      enum: Object.values(PAYMENT_METHODS),
      default: PAYMENT_METHODS.CASH,
    },
    reference: {
      type: String,
      trim: true,
      default: '',
    },
    // A client-generated UUID lets a retried request safely return the
    // original transaction instead of recording the amount a second time.
    clientRequestId: {
      type: String,
      trim: true,
      default: undefined,
    },
    receivedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    notes: {
      type: String,
      trim: true,
      default: '',
    },
  },
  {
    timestamps: true,
  }
);

paymentSchema.index({ laboratoryId: 1, invoiceId: 1 });
paymentSchema.index({ laboratoryId: 1, paidAt: -1 });
paymentSchema.index(
  { laboratoryId: 1, clientRequestId: 1 },
  {
    name: 'laboratoryId_1_clientRequestId_1',
    unique: true,
    // Historical payments without an idempotency key must never conflict.
    partialFilterExpression: { clientRequestId: { $type: 'string' } },
  }
);

paymentSchema.statics.ensureIdempotencyIndex = async function ensureIdempotencyIndex() {
  const indexName = 'laboratoryId_1_clientRequestId_1';
  const indexes = await this.collection.indexes();
  const existing = indexes.find((index) => index.name === indexName);
  const isCurrent = existing?.unique === true &&
    existing?.partialFilterExpression?.clientRequestId?.$type === 'string';

  if (isCurrent) return;
  if (existing) await this.collection.dropIndex(indexName);
  await this.collection.createIndex(
    { laboratoryId: 1, clientRequestId: 1 },
    {
      name: indexName,
      unique: true,
      partialFilterExpression: { clientRequestId: { $type: 'string' } },
    }
  );
};

const Payment = mongoose.model('Payment', paymentSchema);

module.exports = Payment;
