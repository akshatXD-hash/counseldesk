import { Schema } from 'mongoose';
import { options, state, compile } from './shared/schema.js';

const schema = new Schema({
  accountType: state(['Student', 'Admin']), account: { type: Schema.Types.ObjectId, required: true },
  accessHash: { type: String, required: true, select: false, match: /^[a-f0-9]{64}$/ },
  accessExpiresAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true }, revokedAt: Date,
}, options);
schema.index({ accessHash: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
schema.index({ accountType: 1, account: 1 });
export default compile('AuthSession', schema, 'auth_sessions');
