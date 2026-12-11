import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { dbms } from './services/index.js';
import { createAuthService } from './services/auth.service.js';
import { createHttpReadService } from './services/http-read.service.js';
import { ServiceError } from './services/core.js';
import { apiRoutes } from './routes/api.routes.js';
import { errorHandler } from './middlewares/errors.js';

export function createApp({ config, engine = dbms, auth = createAuthService(config), reads = createHttpReadService(),
  readiness = () => mongoose.connection.readyState === 1,
  ping = () => mongoose.connection.db.admin().command({ ping: 1, maxTimeMS: 1000 }, { timeoutMS: 1500 }),
  clock = () => new Date(), logger = console } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxyHops);
  app.set('query parser', 'simple');
  app.use(helmet());
  app.use((req, res, next) => {
    const supplied = req.get('x-request-id');
    req.requestId = supplied && /^[A-Za-z0-9._:-]{1,100}$/.test(supplied) ? supplied : randomUUID();
    res.set('X-Request-Id', req.requestId);
    res.set('Cache-Control', 'no-store');
    const start = performance.now();
    res.on('finish', () => logger.info(JSON.stringify({ event: 'http_request', requestId: req.requestId, method: req.method, status: res.statusCode, durationMs: Math.round(performance.now() - start) })));
    if (supplied && supplied !== req.requestId) throw new ServiceError('INVALID_REQUEST_ID', 'Use 1–100 letters, digits, dots, underscores, colons or hyphens', 400);
    next();
  });
  app.get('/health/live', (_req, res) => res.json({ status: 'ok' }));
  let pendingPing;
  app.get('/health/ready', async (_req, res) => {
    try {
      if (!readiness()) return res.status(503).json({ status: 'unavailable' });
      if (!pendingPing) {
        let timer;
        pendingPing = Promise.race([
          Promise.resolve().then(ping),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Readiness timeout')), 2000); }),
        ]).finally(() => { clearTimeout(timer); pendingPing = undefined; });
      }
      await pendingPing;
      res.status(readiness() ? 200 : 503).json({ status: readiness() ? 'ready' : 'unavailable' });
    } catch {
      res.status(503).json({ status: 'unavailable' });
    }
  });
  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.origins.includes(origin)) return callback(null, true);
      callback(new ServiceError('ORIGIN_NOT_ALLOWED', 'Origin is not allowed', 403));
    },
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'], exposedHeaders: ['X-Request-Id', 'Retry-After'],
    maxAge: 600,
  }));
  app.use((req, _res, next) => {
    if (!readiness()) throw new ServiceError('SERVICE_UNAVAILABLE', 'Service temporarily unavailable', 503);
    const hasBody = Number(req.get('content-length') ?? 0) > 0 || req.get('transfer-encoding');
    if (hasBody && !req.is('application/json')) throw new ServiceError('UNSUPPORTED_MEDIA_TYPE', 'Use application/json', 415);
    next();
  });
  app.use(express.json({ limit: '256kb', strict: true, inflate: false }));
  const routes = apiRoutes({ config, engine, auth, reads, clock });
  app.use('/api/v1', routes.api);
  app.use('/internal/v1', routes.internal);
  app.use((_req, _res, next) => next(new ServiceError('NOT_FOUND', 'Endpoint was not found', 404)));
  app.use(errorHandler(logger));
  return app;
}
