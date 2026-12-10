import { Schema } from 'mongoose';
import { COLLEGE_TYPES, INSTITUTION_KINDS, MATRIX_ANNEXURES } from '../constants/domain.js';
import { options, text, code, state, integer, year, compile } from './shared/schema.js';

const listingSchema = new Schema({
  entryId: code(), sourceId: code(), academicYear: year(),
  annexure: state(MATRIX_ANNEXURES), serialNumber: integer(1), pdfPage: integer(1),
}, { _id: false, strict: 'throw' });

const schema = new Schema({
  collegeCode: code(), name: text(300), location: text(200), type: state(COLLEGE_TYPES),
  address: { ...text(1000), required: false },
  state: { ...text(80), required: false },
  institutionKind: { type: String, enum: INSTITUTION_KINDS },
  autonomous: Boolean, minorityInstitution: Boolean, womenOnly: Boolean,
  matrixListings: { type: [listingSchema], default: [], validate: {
    validator: values => Array.isArray(values) && new Set(values.map(value => value.entryId)).size === values.length,
    message: 'Matrix listing identities must be distinct',
  } },
  website: { type: String, trim: true, validate: { validator(value) {
    if (value == null) return true;
    try { return ['https:', 'http:'].includes(new URL(value).protocol); } catch { return false; }
  }, message: 'Website must be an HTTP(S) URL' } },
  isActive: { type: Boolean, default: true, required: true },
}, options);
schema.index({ collegeCode: 1 }, { unique: true });
schema.index({ location: 1, type: 1 });
schema.index({ 'matrixListings.entryId': 1 }, { unique: true, sparse: true });
export default compile('College', schema, 'colleges');
