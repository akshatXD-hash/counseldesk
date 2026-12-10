import { RateLimit } from '../models/index.js';
import { digest } from '../services/auth.service.js';
import { ServiceError } from '../services/core.js';

export function rateLimit({ scope, limit, windowMs, key = req => req.ip, clock = () => new Date() }) {
  return async (req, res, next) => {
    const now = new Date(clock()).getTime();
    const bucket = Math.floor(now / windowMs);
    const expiresAt = new Date((bucket + 1) * windowMs);
    const filter = { key: digest(`${scope}:${key(req)}:${bucket}`) };
    let record;
    try {
      record = await RateLimit.findOneAndUpdate(filter, { $inc: { count: 1 }, $setOnInsert: { expiresAt } }, { upsert: true, returnDocument: 'after' });
    } catch (error) {
      if (error.code !== 11000) throw error;
      record = await RateLimit.findOneAndUpdate(filter, { $inc: { count: 1 } }, { returnDocument: 'after' });
    }
    if (!record || record.count > limit) {
      res.set('Retry-After', String(Math.max(1, Math.ceil((expiresAt.getTime() - now) / 1000))));
      throw new ServiceError('RATE_LIMITED', 'Too many requests; try again later', 429);
    }
    next();
  };
}
