const mongoose = require('mongoose');

const laboratorySchema = new mongoose.Schema(
  {
    // Only for shared definitions whose original booking ID must remain unchanged.
    interpretationOverrides: { type: Map, of: Array, select: false, default: undefined },
    name: {
      type: String,
      required: [true, 'Laboratory name is required'],
      trim: true,
      maxlength: 120,
    },
    code: {
      type: String,
      required: [true, 'Laboratory code is required'],
      unique: true,
      uppercase: true,
      trim: true,
      default: 'CPC',
    },
    address: {
      type: String,
      required: [true, 'Laboratory address is required'],
      trim: true,
    },
    phones: {
      type: [String],
      default: ['8881403017'],
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: 'palm84869@gmail.com',
    },
    medicalCertificate: {
      type: String,
      trim: true,
      default: '',
    },
    authorisedSignatory: {
      type: String,
      trim: true,
      default: 'Dr. Parul Hans, MD (Pathology), Consultant Pathologist (Reg No. 00233)',
    },
    registrationDetails: {
      type: String,
      trim: true,
      default: '',
    },
    letterheadAssetUrl: {
      type: String,
      default: '/crown-report-letterhead.jpg',
    },
    watermarkAssetUrl: {
      type: String,
      default: '/crown-report-watermark.png',
    },
    timezone: {
      type: String,
      default: 'Asia/Kolkata',
    },
    isActive: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
  }
);

laboratorySchema.index({ code: 1, isActive: 1 });

const Laboratory = mongoose.model('Laboratory', laboratorySchema);

module.exports = Laboratory;
