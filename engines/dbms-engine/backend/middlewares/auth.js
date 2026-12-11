import { timingSafeEqual } from 'node:crypto';
import { digest } from '../services/auth.service.js';
import { requireCondition } from '../services/core.js';

export function authenticate(auth) {
  return async (req, _res, next) => {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization') ?? '');
    requireCondition(match, 'UNAUTHORIZED', 'Valid authentication is required', 401);
    req.auth = await auth.authenticate(match[1]);
    next();
  };
}

export function requireRole(type) {
  return (req, _res, next) => {
    requireCondition(req.auth?.actor.type === type, 'FORBIDDEN', 'This account cannot access this endpoint', 403);
    if (type === 'Admin') requireCondition(['SUPER_ADMIN', 'COUNSELLING_ADMIN'].includes(req.auth.account.role), 'FORBIDDEN', 'An authorized administrator is required', 403);
    next();
  };
}

export function internalAuth(secret) {
  const expected = Buffer.from(digest(secret), 'hex');
  return (req, _res, next) => {
    const match = /^Bearer ([A-Za-z0-9_-]{32,256})$/.exec(req.get('authorization') ?? '');
    requireCondition(match && timingSafeEqual(Buffer.from(digest(match[1]), 'hex'), expected), 'UNAUTHORIZED', 'Valid worker authentication is required', 401);
    req.worker = { type: 'SYSTEM' };
    next();
  };
}
