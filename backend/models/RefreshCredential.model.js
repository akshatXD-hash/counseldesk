import { Schema } from 'mongoose';
import { options, reference, compile } from './shared/schema.js';

const schema = new Schema({
  tokenHash: { type: String, required: true, select: false, match: /^[a-f0-9]{64}$/ },
  session: reference('AuthSession'), consumedAt: Date,
  expiresAt: { type: Date, required: true },
}, options);
schema.index({ tokenHash: 1 }, { unique: true });
schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
export default compile('RefreshCredential', schema, 'refresh_credentials');
