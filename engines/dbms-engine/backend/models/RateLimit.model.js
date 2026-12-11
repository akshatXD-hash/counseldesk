import { Schema } from 'mongoose';
import { options, integer, compile } from './shared/schema.js';

const schema = new Schema({
  key: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  count: integer(0), expiresAt: { type: Date, required: true },
}, options);
schema.index({ key: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default compile('RateLimit', schema, 'rate_limits');
