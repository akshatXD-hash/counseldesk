import { createHash, randomBytes } from 'node:crypto';
import mongoose from 'mongoose';
import { compare, hash } from 'bcryptjs';
import { Admin, Student, AuthSession, RefreshCredential } from '../models/index.js';
import { requireCondition } from './core.js';

export const digest = value => createHash('sha256').update(value).digest('hex');
const dummyHash = hash(randomBytes(32).toString('base64url'), 12);
const token = bytes => randomBytes(bytes).toString('base64url');

export function createAuthService({ accessSeconds = 900, refreshSeconds = 604800, clock = () => new Date() } = {}) {
  const unauthorized = condition => requireCondition(condition, 'UNAUTHORIZED', 'Valid authentication is required', 401);
  const identity = account => ({ id: account._id, name: account.name, email: account.email,
    ...(account.role ? { type: 'Admin', role: account.role } : { type: 'Student', academicYear: account.academicYear, applicationNumber: account.applicationNumber }) });
  async function accountFor(session, transaction) {
    const Model = session.accountType === 'Admin' ? Admin : Student;
    const account = await Model.findById(session.account).session(transaction ?? null);
    return account && (session.accountType !== 'Admin' || account.status === 'ACTIVE') ? account : null;
  }
  function credentials(now, expiresAt) {
    return { accessToken: token(32), refreshToken: token(48), tokenType: 'Bearer',
      accessExpiresAt: new Date(Math.min(now.getTime() + accessSeconds * 1000, expiresAt.getTime())), refreshExpiresAt: expiresAt };
  }
  async function login(accountType, { email, password, academicYear }) {
    const Model = accountType === 'Admin' ? Admin : Student;
    const account = await Model.findOne({ email, ...(accountType === 'Student' ? { academicYear } : {}) }).select('+passwordHash');
    const matches = await compare(password, account?.passwordHash ?? await dummyHash);
    unauthorized(matches && account && (accountType !== 'Admin' || account.status === 'ACTIVE'));
    const now = new Date(clock());
    const issued = credentials(now, new Date(now.getTime() + refreshSeconds * 1000));
    await mongoose.connection.transaction(async transaction => {
      const [session] = await AuthSession.create([{
        accountType, account: account._id, accessHash: digest(issued.accessToken),
        accessExpiresAt: issued.accessExpiresAt, expiresAt: issued.refreshExpiresAt,
      }], { session: transaction });
      await RefreshCredential.create([{ session: session._id, tokenHash: digest(issued.refreshToken), expiresAt: issued.refreshExpiresAt }], { session: transaction });
    });
    return { ...issued, account: identity(account) };
  }
  async function authenticate(accessToken) {
    unauthorized(typeof accessToken === 'string' && /^[A-Za-z0-9_-]{43}$/.test(accessToken));
    const now = new Date(clock());
    const session = await AuthSession.findOne({ accessHash: digest(accessToken), revokedAt: null, accessExpiresAt: { $gt: now }, expiresAt: { $gt: now } });
    unauthorized(session);
    const account = await accountFor(session);
    unauthorized(account);
    return { actor: { type: session.accountType, id: account._id }, sessionId: session._id, account: identity(account) };
  }
  async function refresh(refreshToken) {
    unauthorized(typeof refreshToken === 'string' && /^[A-Za-z0-9_-]{64}$/.test(refreshToken));
    const outcome = await mongoose.connection.transaction(async transaction => {
      const now = new Date(clock());
      const credential = await RefreshCredential.findOne({ tokenHash: digest(refreshToken), expiresAt: { $gt: now } }).session(transaction);
      if (!credential) return null;
      const session = await AuthSession.findOne({ _id: credential.session, revokedAt: null, expiresAt: { $gt: now } }).session(transaction);
      if (!session) return null;
      if (credential.consumedAt) {
        session.revokedAt = now;
        await session.save({ session: transaction });
        return null;
      }
      const account = await accountFor(session, transaction);
      if (!account) {
        session.revokedAt = now;
        await session.save({ session: transaction });
        return null;
      }
      const issued = credentials(now, session.expiresAt);
      credential.consumedAt = now;
      await credential.save({ session: transaction });
      session.accessHash = digest(issued.accessToken);
      session.accessExpiresAt = issued.accessExpiresAt;
      await session.save({ session: transaction });
      await RefreshCredential.create([{ session: session._id, tokenHash: digest(issued.refreshToken), expiresAt: session.expiresAt }], { session: transaction });
      return { ...issued, account: identity(account) };
    });
    unauthorized(outcome);
    return outcome;
  }
  async function logout(sessionId) {
    await AuthSession.updateOne({ _id: sessionId, revokedAt: null }, { $set: { revokedAt: new Date(clock()) } });
  }
  return { login, authenticate, refresh, logout };
}
