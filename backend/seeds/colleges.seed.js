import { readFile } from 'node:fs/promises';
import { College, Round, CounsellingCycle } from '../models/index.js';
import { createContext, requireCondition, requireUnopenedYear } from '../services/core.js';

export async function loadOfficialColleges() {
  return JSON.parse(await readFile(new URL('./data/karnataka-colleges-2026.json', import.meta.url), 'utf8'));
}

export async function validateOfficialColleges(dataset) {
  const { source, colleges } = dataset ?? {};
  requireCondition(source && Array.isArray(colleges) && colleges.length > 0, 'INVALID_COLLEGE_SEED', 'Provide a source and nonempty college catalogue', 400);
  const codes = new Set();
  const entries = new Set();
  const listingCounts = {};
  for (const college of colleges) {
    await new College(college).validate();
    requireCondition(!codes.has(college.collegeCode), 'INVALID_COLLEGE_SEED', 'Duplicate college code in catalogue', 400);
    codes.add(college.collegeCode);
    requireCondition(college.matrixListings?.length > 0, 'INVALID_COLLEGE_SEED', 'Official colleges require source listings', 400);
    for (const listing of college.matrixListings) {
      requireCondition(listing.sourceId === source.id && listing.academicYear === source.academicYear,
        'INVALID_COLLEGE_SEED', 'Listing source or academic year does not match the manifest', 400);
      requireCondition(Number.isSafeInteger(source.pageCount) && listing.pdfPage <= source.pageCount,
        'INVALID_COLLEGE_SEED', 'Listing page is outside the source document', 400);
      requireCondition(!entries.has(listing.entryId), 'INVALID_COLLEGE_SEED', 'A source listing belongs to more than one college', 400);
      entries.add(listing.entryId);
      listingCounts[listing.annexure] = (listingCounts[listing.annexure] ?? 0) + 1;
    }
  }
  requireCondition(colleges.length === source.collegeCount && source.listingCounts
    && Object.keys(listingCounts).length === Object.keys(source.listingCounts).length
    && Object.entries(listingCounts).every(([annexure, count]) => count === source.listingCounts[annexure]),
  'INVALID_COLLEGE_SEED', 'Catalogue coverage does not match the source manifest', 400);
  return { colleges: colleges.length, listings: entries.size, academicYear: source.academicYear, listingCounts };
}

export async function insertOfficialColleges(dataset) {
  await validateOfficialColleges(dataset);
  const { source, colleges } = dataset;
  await College.createCollection();
  await College.createIndexes();
  await Round.createCollection();
  await CounsellingCycle.createCollection();
  await CounsellingCycle.createIndexes();
  const byCode = new Map(colleges.map(college => [college.collegeCode, college]));
  const byEntry = new Map(colleges.flatMap(college => college.matrixListings.map(listing => [listing.entryId, college.collegeCode])));
  const now = new Date();
  return createContext().transaction(source.academicYear, async session => {
    await requireUnopenedYear(source.academicYear, session);
    const existing = await College.find({ $or: [
      { collegeCode: { $in: [...byCode.keys()] } },
      { 'matrixListings.entryId': { $in: [...byEntry.keys()] } },
    ] }).session(session);
    for (const college of existing) {
      const expected = byCode.get(college.collegeCode);
      const ownEntries = new Set(college.matrixListings.map(listing => listing.entryId));
      requireCondition(expected && expected.matrixListings.every(listing => ownEntries.has(listing.entryId))
        && college.matrixListings.every(listing => !byEntry.has(listing.entryId) || byEntry.get(listing.entryId) === college.collegeCode),
      'COLLEGE_SEED_CONFLICT', 'An existing college code or source listing has a different identity');
    }
    const result = await College.bulkWrite(colleges.map(college => ({
      updateOne: {
        filter: { collegeCode: college.collegeCode },
        update: { $setOnInsert: { ...college, createdAt: now, updatedAt: now } },
        upsert: true,
        timestamps: false,
      },
    })), { session, ordered: true });
    return { inserted: result.upsertedCount, existing: result.matchedCount, total: colleges.length };
  });
}
