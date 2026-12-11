import { z } from 'zod';
import { COLLEGE_TYPES, INSTITUTION_KINDS, MATRIX_ANNEXURES, VERIFICATION_STATUSES } from '../constants/domain.js';

export const object = fields => z.strictObject(fields);
export const empty = object({});
export const id = z.string().regex(/^[a-f0-9]{24}$/i);
const text = max => z.string().trim().min(1).max(max);
const integer = (min, max = Number.MAX_SAFE_INTEGER) => z.number().int().min(min).max(max);
export const year = integer(2000, 2200);
const code = text(40).toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]*$/);
const email = text(254).toLowerCase().pipe(z.email());
export const password = z.string().min(10).max(72).refine(value => Buffer.byteLength(value) <= 72);
const loginPassword = z.string().min(1).max(72).refine(value => Buffer.byteLength(value) <= 72);
const date = z.iso.datetime({ offset: true }).transform(value => new Date(value));
const queryNumber = (min, max) => z.string().regex(/^\d+$/).transform(Number).pipe(integer(min, max));
export const queryYear = queryNumber(2000, 2200);
export const paging = { page: queryNumber(1, 10000).default(1), limit: queryNumber(1, 100).default(25) };
const codes = z.array(code).max(100).refine(values => new Set(values).size === values.length);
export const schemas = {
  studentLogin: object({ academicYear: year, email, password: loginPassword }),
  adminLogin: object({ email, password: loginPassword }),
  refresh: object({ refreshToken: z.string().regex(/^[A-Za-z0-9_-]{64}$/) }),
  colleges: object({ ...paging, academicYear: queryYear.optional(), type: z.enum(COLLEGE_TYPES).optional(), location: text(200).optional() }),
  page: object(paging),
  yearPage: object({ ...paging, academicYear: queryYear }),
  pools: object({ ...paging, academicYear: queryYear, college: id.optional(), branch: id.optional(), category: code.optional() }),
  yearQuery: object({ academicYear: queryYear }),
  workerQuery: object({ afterRank: queryNumber(0, Number.MAX_SAFE_INTEGER).default(0), limit: queryNumber(1, 100).default(25) }),
  preferences: object({ choices: z.array(object({ college: id, branch: id })).max(1000), expectedVersion: integer(0).optional() }),
  decision: object({ roundId: id, action: z.enum(['ACCEPT', 'RELEASE', 'REQUEST_UPGRADE']) }),
  transition: object({ status: z.enum(['OPEN', 'LOCKED', 'PROCESSING', 'COMPLETED', 'PUBLISHED']) }),
  process: object({ proposedSeatMatrixId: id.optional() }),
  verification: object({ verificationStatus: z.enum(VERIFICATION_STATUSES), eligibilityGroups: codes }),
  student: object({ data: object({
    applicationNumber: code, academicYear: year, name: text(120), email,
    dateOfBirth: z.iso.date().transform(value => new Date(value)), rank: integer(1), category: code,
    eligibilityGroups: codes.optional(), verificationStatus: z.enum(VERIFICATION_STATUSES).optional(),
    status: z.enum(['REGISTERED', 'ELIGIBLE']).optional(),
  }), password }),
  college: object({ data: object({
    collegeCode: code, name: text(300), location: text(200), type: z.enum(COLLEGE_TYPES),
    address: text(1000).optional(), state: text(80).optional(), institutionKind: z.enum(INSTITUTION_KINDS).optional(),
    autonomous: z.boolean().optional(), minorityInstitution: z.boolean().optional(), womenOnly: z.boolean().optional(),
    website: z.url().refine(value => ['http:', 'https:'].includes(new URL(value).protocol)).optional(),
    isActive: z.boolean().optional(), matrixListings: z.array(object({
      entryId: code, sourceId: code, academicYear: year, annexure: z.enum(MATRIX_ANNEXURES),
      serialNumber: integer(1), pdfPage: integer(1),
    })).max(100).optional(),
  }) }),
  branch: object({ data: object({ college: id, name: text(120), programCode: code, programType: text(40), department: text(120), durationYears: integer(1, 8), isActive: z.boolean().optional() }) }),
  rules: object({ data: object({ academicYear: year, version: integer(1), name: text(120), seatCategories: z.array(object({
    category: code, allowedStudentCategories: codes.refine(values => values.length > 0),
    requiredEligibilityGroups: codes.optional(), requiresVerification: z.boolean().optional(),
  })).min(1).max(100) }) }),
  pool: object({ data: object({ academicYear: year, college: id, branch: id, category: code, totalSeats: integer(0) }) }),
  round: object({ data: object({
    academicYear: year, roundNumber: integer(1), name: text(120), ruleSet: id,
    startDate: date, preferenceDeadline: date, endDate: date, allowUpgrade: z.boolean().optional(), allowRelease: z.boolean().optional(),
  }) }),
};

export function validate({ body = empty, query = empty, params = empty } = {}) {
  return (req, _res, next) => {
    req.input = { body: body.parse(req.body ?? {}), query: query.parse(req.query), params: params.parse(req.params) };
    next();
  };
}
