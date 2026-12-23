const mongoose = require('mongoose');
const { ObjectId } = mongoose.Schema.Types;

const schema = new mongoose.Schema({
  // Only one payment can consume a given opening balance revision.
  _id: String,
  laboratoryId: { type: ObjectId, required: true },
  doctorId: { type: ObjectId, ref: 'Doctor', required: true },
  settledBy: { type: ObjectId, ref: 'User', required: true },
  pendingBeforePaise: { type: Number, min: 1, required: true },
  amountPaise: { type: Number, min: 1, required: true },
}, { timestamps: true });
schema.index({ laboratoryId: 1, doctorId: 1 });

module.exports = mongoose.model('DoctorSettlement', schema);
