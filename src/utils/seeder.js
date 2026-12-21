const mongoose = require('mongoose');
const Laboratory = require('../models/Laboratory');
const User = require('../models/User');
const Doctor = require('../models/Doctor');
const Test = require('../models/Test');
const TestGroup = require('../models/TestGroup');
const { ROLES } = require('../constants/roles');
const logger = require('./logger');
const env = require('../config/env');

const CROWN_ADDRESS = 'Sector 16, Vridavan Road, Ishwar Kheda, Opp. Durga Mandir, Near Kalendi Park, S.G.P.G.I., Lucknow, Uttar Pradesh - 226929';
const PREVIOUS_CROWN_ADDRESS = '489, Ishwarikhera, In Front of Gyan Sarovar School, Lucknow, Uttar Pradesh';

const DEFAULT_DOCTORS = [];

const CURATED_TESTS = [];
const CURATED_GROUPS = [];

const seedInitialData = async () => {
  try {
    // Pinning the established laboratory ID preserves every existing test,
    // category, patient, report, and user attached to that tenant.
    let lab = null;
    if (env.LABORATORY_ID) {
      if (!mongoose.isValidObjectId(env.LABORATORY_ID)) {
        throw new Error('LABORATORY_ID must be a valid MongoDB ObjectId.');
      }
      lab = await Laboratory.findById(env.LABORATORY_ID);
      if (!lab) {
        const [legacyTestCount, legacyGroupCount] = await Promise.all([
          Test.countDocuments({ laboratoryId: env.LABORATORY_ID }),
          TestGroup.countDocuments({ laboratoryId: env.LABORATORY_ID }),
        ]);

        if (!legacyTestCount && !legacyGroupCount) {
          throw new Error(`Configured LABORATORY_ID ${env.LABORATORY_ID} was not found and has no existing catalogue data.`);
        }

        // The original catalogue still belongs to this ID, but the parent
        // Laboratory record was missing. Preserve the catalogue's tenant ID
        // and move only the accidental empty seed tenant's users to it.
        const emptySeedLab = await Laboratory.findOne({ code: 'CPC' });
        if (emptySeedLab) {
          emptySeedLab.code = `CPC-ORPHAN-${String(emptySeedLab._id).slice(-6).toUpperCase()}`;
          await emptySeedLab.save();
          await User.updateMany(
            { laboratoryId: emptySeedLab._id },
            { $set: { laboratoryId: new mongoose.Types.ObjectId(env.LABORATORY_ID) } }
          );
          logger.warn(`[Seeder] Moved users from empty seed laboratory ${emptySeedLab._id} to legacy laboratory ${env.LABORATORY_ID}.`);
        }

        lab = await Laboratory.create({
          _id: new mongoose.Types.ObjectId(env.LABORATORY_ID),
          name: 'Crown Pathology Center (CPC)',
          code: 'CPC',
          address: CROWN_ADDRESS,
          phones: ['8881403017'],
          email: 'palm84869@gmail.com',
          medicalCertificate: '',
          authorisedSignatory: 'Dr. Parul Hans, MD (Pathology), Consultant Pathologist (Reg No. 00233)',
          letterheadAssetUrl: '/crown-report-letterhead.jpg',
          watermarkAssetUrl: '/crown-report-watermark.png',
        });
        logger.info(`[Seeder] Repaired missing legacy laboratory ${env.LABORATORY_ID} with ${legacyTestCount} tests and ${legacyGroupCount} groups.`);
      }
    }

    if (!lab) lab = await Laboratory.findOne({ code: 'CPC' });
    if (!lab) lab = await Laboratory.findOne({ code: 'CCPL' });
    const isLegacyLab = Boolean(lab && lab.code !== 'CPC');

    if (!lab) {
      lab = await Laboratory.create({
        name: 'Crown Pathology Center (CPC)',
        code: 'CPC',
        address: CROWN_ADDRESS,
        phones: ['8881403017'],
        email: 'palm84869@gmail.com',
        medicalCertificate: '',
        authorisedSignatory: 'Dr. Parul Hans, MD (Pathology), Consultant Pathologist (Reg No. 00233)',
        letterheadAssetUrl: '/crown-report-letterhead.jpg',
        watermarkAssetUrl: '/crown-report-watermark.png',
      });
      logger.info('[Seeder] Default Laboratory CPC created.');
    } else if (isLegacyLab) {
      lab.name = 'Crown Pathology Center (CPC)';
      lab.code = 'CPC';
      lab.address = CROWN_ADDRESS;
      lab.phones = ['8881403017', '8188826799'];
      lab.email = 'palm84869@gmail.com';
      lab.authorisedSignatory = 'Dr. Parul Hans, MD (Pathology), Consultant Pathologist (Reg No. 00233)';
      lab.letterheadAssetUrl = '/crown-report-letterhead.jpg';
      lab.watermarkAssetUrl = '/crown-report-watermark.png';
      await lab.save();
      logger.info('[Seeder] Legacy CCPL laboratory upgraded to CPC.');
    } else if (lab.address === PREVIOUS_CROWN_ADDRESS) {
      lab = await Laboratory.findOneAndUpdate(
        { _id: lab._id, address: PREVIOUS_CROWN_ADDRESS },
        { $set: { address: CROWN_ADDRESS } },
        { new: true, runValidators: true }
      ) || lab;
    }

    // Default admin user
    let admin = await User.findOne({ username: 'admin', laboratoryId: lab._id }).select('+password');
    if (!admin) {
      admin = await User.create({
        laboratoryId: lab._id,
        name: 'Super Administrator',
        username: 'admin',
        email: 'admin@crownpathology.in',
        password: 'crown@2026', // Hashed by User model pre-save hook
        role: ROLES.ADMINISTRATOR,
      });
      logger.info('[Seeder] Default admin user (admin / crown@2026) created.');
    } else {
      // Only migrate the known copied-demo password. Later administrator password
      // changes remain untouched on every server restart.
      const usesLegacyPassword = await admin.comparePassword('CCPL@2026');
      if (usesLegacyPassword) {
        admin.password = 'crown@2026';
        admin.email = 'admin@crownpathology.in';
        await admin.save();
        logger.info('[Seeder] Legacy administrator credentials upgraded for CPC.');
      }
    }

    // Default pathologist user
    let pathologist = await User.findOne({ username: 'pathologist', laboratoryId: lab._id });
    if (!pathologist) {
      pathologist = await User.create({
        laboratoryId: lab._id,
        name: 'Dr. Parul Hans',
        username: 'pathologist',
        email: 'pathologist@crownpathology.in',
        password: 'crown@2026',
        role: ROLES.PATHOLOGIST,
      });
      logger.info('[Seeder] Default pathologist user created.');
    }

    // Default doctors
    for (const doc of DEFAULT_DOCTORS) {
      const exists = await Doctor.findOne({ laboratoryId: lab._id, name: doc.name });
      if (!exists) {
        await Doctor.create({
          laboratoryId: lab._id,
          ...doc,
        });
      }
    }
    logger.info('[Seeder] Default doctors seeded.');

    // Default tests
    for (const testData of CURATED_TESTS) {
      const exists = await Test.findOne({ laboratoryId: lab._id, name: testData.name });
      if (!exists) {
        await Test.create({
          laboratoryId: lab._id,
          ...testData,
        });
      }
    }
    logger.info('[Seeder] Curated tests catalogue seeded.');

    // Default test groups
    for (const groupData of CURATED_GROUPS) {
      const exists = await TestGroup.findOne({ laboratoryId: lab._id, code: groupData.code });
      if (!exists) {
        const tests = await Test.find({
          laboratoryId: lab._id,
          name: { $in: groupData.testNames },
        }).select('_id');

        await TestGroup.create({
          laboratoryId: lab._id,
          code: groupData.code,
          name: groupData.name,
          description: groupData.description,
          category: groupData.category,
          testNames: groupData.testNames,
          testIds: tests.map((t) => t._id),
        });
      }
    }
    logger.info('[Seeder] Curated test groups seeded.');

    return lab;
  } catch (error) {
    logger.error('[Seeder] Error during seeding:', error);
    throw error;
  }
};

module.exports = {
  seedInitialData,
};
