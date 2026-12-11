import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { connectDB, disconnectDB } from '../../config/db.js';
import { initializeDatabase } from '../../config/initialize-db.js';
import { College, Branch, SeatMatrix, Student, Round } from '../../models/index.js';
import { sampleData } from '../../fixtures/sample-data.js';
import { loadOfficialColleges, insertOfficialColleges } from '../../seeds/colleges.seed.js';

test('Atlas official college seed is atomic, repeatable and preserves existing data', { timeout: 180000 }, async t => {
  const dbName = `counseldesk_test_${randomBytes(8).toString('hex')}`;
  let connection;
  try {
    connection = await connectDB({ ...process.env, MONGODB_DB_NAME: dbName });
    await initializeDatabase();
    const dataset = await loadOfficialColleges();
    const fixture = sampleData();
    const demo = await College.create(fixture.College);
    const another = await College.create({ ...fixture.College, _id: undefined, collegeCode: 'ANOTHER_DEMO' });
    await Branch.create(fixture.Branch);
    await SeatMatrix.create(fixture.SeatMatrix);
    const before = (await SeatMatrix.findById(fixture.SeatMatrix._id)).toObject();

    await t.test('all official colleges insert without altering demo records or creating seats', async () => {
      assert.deepEqual(await insertOfficialColleges(dataset), { inserted: 229, existing: 0, total: 229 });
      assert.equal(await College.countDocuments(), 231);
      assert.deepEqual((await College.findById(demo._id)).toObject(), demo.toObject());
      assert.deepEqual((await College.findById(another._id)).toObject(), another.toObject());
      assert.equal(await Branch.countDocuments(), 1);
      assert.equal(await SeatMatrix.countDocuments(), 1);
      assert.deepEqual((await SeatMatrix.findById(fixture.SeatMatrix._id)).toObject(), before);
      assert.equal(await Student.countDocuments(), 0);
    });

    await t.test('reruns preserve IDs, timestamps and administrator edits', async () => {
      const college = await College.findOne({ collegeCode: 'KA2026_A_001' });
      college.name = 'Administrator-maintained display name';
      college.isActive = false;
      await college.save();
      const saved = college.toObject();
      assert.deepEqual(await insertOfficialColleges(dataset), { inserted: 0, existing: 229, total: 229 });
      assert.deepEqual((await College.findById(college._id)).toObject(), saved);
    });

    await t.test('unique source listing index prevents duplicate institutions under another code', async () => {
      await assert.rejects(College.create({ ...dataset.colleges[0], collegeCode: 'DUPLICATE_OFFICIAL' }), error => error.code === 11000);
      assert.equal(await College.countDocuments(), 231);
    });

    await t.test('identity conflict aborts the batch without partial inserts', async () => {
      await College.deleteMany({ collegeCode: { $in: ['KA2026_C_001', 'KA2026_C_002'] } });
      const conflicting = await College.create({ name: 'Unrelated college', collegeCode: 'KA2026_C_002', location: 'Test', type: 'PRIVATE' });
      await assert.rejects(insertOfficialColleges(dataset), error => error.code === 'COLLEGE_SEED_CONFLICT');
      assert.equal(await College.countDocuments({ collegeCode: 'KA2026_C_001' }), 0);
      assert.deepEqual((await College.findById(conflicting._id)).toObject(), conflicting.toObject());
      await College.deleteOne({ _id: conflicting._id });
      assert.deepEqual(await insertOfficialColleges(dataset), { inserted: 2, existing: 227, total: 229 });
    });

    await t.test('a started counselling year blocks seed writes', async () => {
      await Round.create({ ...fixture.Round, status: 'OPEN' });
      const before = await College.find().sort({ collegeCode: 1 }).lean();
      await assert.rejects(insertOfficialColleges(dataset), error => error.code === 'YEAR_FROZEN');
      assert.deepEqual(await College.find().sort({ collegeCode: 1 }).lean(), before);
    });
  } finally {
    if (connection?.db?.databaseName === dbName && /^counseldesk_test_[a-f0-9]{16}$/.test(dbName)) await connection.db.dropDatabase();
    await disconnectDB();
  }
});
