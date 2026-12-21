const mongoose = require('mongoose');

const option = new mongoose.Schema({
  label: { type: String, required: true },
  value: { type: String, required: true },
  reportLabel: String,
  interpretation: { type: String, enum: ['normal', 'abnormal', 'review', null], default: null },
  isActive: { type: Boolean, default: true },
}, { _id: false });
const schema = new mongoose.Schema({
  laboratoryId: { type: mongoose.Schema.Types.ObjectId, required: true },
  key: { type: String, required: true },
  name: { type: String, required: true },
  options: { type: [option], required: true },
}, { timestamps: true });
schema.index({ laboratoryId: 1, key: 1 }, { unique: true });

module.exports = mongoose.model('ResultOptionTemplate', schema);
