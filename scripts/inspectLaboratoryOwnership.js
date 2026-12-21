const { connectDB, disconnectDB } = require('../src/config/db');
const { Test, TestGroup } = require('../src/models');

const inspect = async () => {
  await connectDB();
  try {
    const [tests, groups] = await Promise.all([
      Test.aggregate([
        {
          $group: {
            _id: '$laboratoryId',
            count: { $sum: 1 },
            active: { $sum: { $cond: [{ $ne: ['$isActive', false] }, 1, 0] } },
          },
        },
      ]),
      TestGroup.aggregate([
        { $group: { _id: '$laboratoryId', count: { $sum: 1 } } },
      ]),
    ]);
    console.log(JSON.stringify({ tests, groups }, null, 2));
  } finally {
    await disconnectDB();
  }
};

inspect().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
