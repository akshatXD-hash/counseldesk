import { Types } from 'mongoose';
import { College, Branch, Round, Preference, Student, Allocation, AuditEvent, SeatMatrix } from '../models/index.js';
import { admin, owner, get, requireCondition } from './core.js';

const publicRound = '_id academicYear roundNumber name startDate preferenceDeadline endDate status allowUpgrade allowRelease publishedAt';
export function pageResult(items, { page = 1, limit = 25 }) {
  return { items: items.slice(0, limit), page, limit, hasMore: items.length > limit };
}
const paginate = (query, paging) => query.skip((paging.page - 1) * paging.limit).limit(paging.limit + 1);
const pageStages = ({ page, limit }) => [{ $skip: (page - 1) * limit }, { $limit: limit + 1 }];

export function createHttpReadService() {
  async function college(collegeId) {
    const value = await get(College, collegeId);
    requireCondition(value.isActive, 'NOT_FOUND', 'College was not found', 404);
    return value.toObject();
  }
  async function colleges({ academicYear, type, location, ...paging }) {
    const filter = { isActive: true, ...(academicYear ? { 'matrixListings.academicYear': academicYear } : {}), ...(type ? { type } : {}), ...(location ? { location } : {}) };
    return pageResult(await paginate(College.find(filter).sort({ name: 1, _id: 1 }), paging).lean(), paging);
  }
  async function branches(collegeId, paging) {
    await college(collegeId);
    return pageResult(await paginate(Branch.find({ college: collegeId, isActive: true }).sort({ programCode: 1, _id: 1 }), paging).lean(), paging);
  }
  async function pools({ academicYear, college, branch, category, ...paging }) {
    const filter = { academicYear, ...(college ? { college: new Types.ObjectId(college) } : {}), ...(branch ? { branch: new Types.ObjectId(branch) } : {}), ...(category ? { category } : {}) };
    const rows = await SeatMatrix.aggregate([
      { $match: filter },
      { $lookup: { from: 'colleges', localField: 'college', foreignField: '_id', as: 'college' } }, { $unwind: '$college' },
      { $lookup: { from: 'branches', localField: 'branch', foreignField: '_id', as: 'branch' } }, { $unwind: '$branch' },
      { $match: { 'college.isActive': true, 'branch.isActive': true, $expr: { $eq: ['$branch.college', '$college._id'] } } },
      { $sort: { _id: 1 } }, ...pageStages(paging),
    ]).option({ maxTimeMS: 5000 });
    return pageResult(rows, paging);
  }
  async function rounds({ academicYear, ...paging }) {
    return pageResult(await paginate(Round.find({ academicYear }).select(publicRound).sort({ roundNumber: 1, _id: 1 }), paging).lean(), paging);
  }
  async function round(roundId) {
    const value = await Round.findById(roundId).select(publicRound).lean();
    requireCondition(value, 'NOT_FOUND', 'Round was not found', 404);
    return value;
  }
  async function preferences({ studentId, roundId, actor }) {
    await owner(actor, studentId);
    const round = await get(Round, roundId);
    const student = await get(Student, studentId);
    requireCondition(student.academicYear === round.academicYear, 'YEAR_MISMATCH', 'Round belongs to another academic year');
    const value = await Preference.findOne({ student: studentId, round: roundId }).lean();
    requireCondition(value, 'NOT_FOUND', 'Preference list was not found', 404);
    return value;
  }
  async function history({ studentId, actor, ...paging }) {
    await owner(actor, studentId);
    const rows = await Allocation.aggregate([
      { $match: { student: new Types.ObjectId(String(studentId)) } },
      { $lookup: { from: 'rounds', localField: 'round', foreignField: '_id', as: '_round' } },
      ...(actor.type === 'Admin' ? [] : [{ $match: { '_round.status': 'PUBLISHED' } }]),
      { $sort: { allocatedAt: 1, _id: 1 } }, ...pageStages(paging), { $unset: '_round' },
    ]).option({ maxTimeMS: 5000 });
    return pageResult(rows, paging);
  }
  async function auditHistory({ academicYear, actor, ...paging }) {
    await admin(actor);
    const rows = await AuditEvent.aggregate([
      { $lookup: { from: 'rounds', localField: 'round', foreignField: '_id', pipeline: [{ $project: { academicYear: 1 } }], as: '_round' } },
      { $lookup: { from: 'students', localField: 'student', foreignField: '_id', pipeline: [{ $project: { academicYear: 1 } }], as: '_student' } },
      { $match: { $or: [{ academicYear }, { '_round.academicYear': academicYear }, { '_student.academicYear': academicYear }] } },
      { $sort: { occurredAt: 1, _id: 1 } }, ...pageStages(paging), { $unset: ['_round', '_student'] },
    ]).option({ maxTimeMS: 5000 });
    return pageResult(rows, paging);
  }
  async function pendingStudents(roundId, { afterRank, limit }) {
    const round = await get(Round, roundId);
    requireCondition(round.status === 'PROCESSING', 'ROUND_NOT_PROCESSING', 'Round is not accepting allocation work');
    const rows = await Student.aggregate([
      { $match: { academicYear: round.academicYear, status: { $ne: 'WITHDRAWN' }, rank: { $gt: afterRank } } },
      { $sort: { rank: 1 } },
      { $lookup: { from: 'round_results', localField: '_id', foreignField: 'student', pipeline: [{ $match: { round: round._id } }, { $project: { _id: 1 } }], as: '_result' } },
      { $match: { '_result.0': { $exists: false } } }, { $limit: limit + 1 },
      { $project: { _id: 1, rank: 1, academicYear: 1, verificationStatus: 1, status: 1 } },
    ]).option({ maxTimeMS: 5000 });
    const items = rows.slice(0, limit);
    return { items, limit, hasMore: rows.length > limit, nextAfterRank: items.at(-1)?.rank ?? null };
  }
  return { college, colleges, branches, pools, rounds, round, preferences, history, auditHistory, pendingStudents };
}
