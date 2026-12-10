import { Router } from 'express';
import { authenticate, requireRole, internalAuth } from '../middlewares/auth.js';
import { rateLimit } from '../middlewares/rate-limit.js';
import { object, id, schemas, validate } from '../validation/http.js';
import { createApiController } from '../controllers/api.controller.js';

const collegeId = object({ collegeId: id });
const roundId = object({ roundId: id });
const studentId = object({ studentId: id });
const studentRound = object({ studentId: id, roundId: id });

export function apiRoutes({ auth, engine, reads, config, clock }) {
  const api = Router();
  const controller = createApiController({ engine, reads });
  api.use(rateLimit({ scope: 'api', limit: 300, windowMs: 60000, clock }));
  const authenticateUser = authenticate(auth);
  const authRoutes = Router();
  const loginIp = rateLimit({ scope: 'login-ip', limit: 30, windowMs: 900000, clock });
  const loginAccount = rateLimit({ scope: 'login-account', limit: 10, windowMs: 900000, clock,
    key: req => `${req.path}:${req.input.body.academicYear ?? ''}:${req.input.body.email}` });
  authRoutes.post('/students/login', loginIp, validate({ body: schemas.studentLogin }), loginAccount,
    async (req, res) => res.json(await auth.login('Student', req.input.body)));
  authRoutes.post('/admins/login', loginIp, validate({ body: schemas.adminLogin }), loginAccount,
    async (req, res) => res.json(await auth.login('Admin', req.input.body)));
  authRoutes.post('/refresh', rateLimit({ scope: 'refresh', limit: 60, windowMs: 900000, clock }), validate({ body: schemas.refresh }),
    async (req, res) => res.json(await auth.refresh(req.input.body.refreshToken)));
  authRoutes.post('/logout', authenticateUser, validate(), async (req, res) => { await auth.logout(req.auth.sessionId); res.status(204).end(); });
  authRoutes.get('/me', authenticateUser, validate(), (req, res) => res.json(req.auth.account));
  api.use('/auth', authRoutes);

  api.get('/colleges', validate({ query: schemas.colleges }), controller.colleges);
  api.get('/colleges/:collegeId', validate({ params: collegeId }), controller.college);
  api.get('/colleges/:collegeId/branches', validate({ params: collegeId, query: schemas.page }), controller.branches);
  api.get('/seat-pools', validate({ query: schemas.pools }), controller.pools);
  api.get('/rounds', validate({ query: schemas.yearPage }), controller.rounds);
  api.get('/rounds/:roundId', validate({ params: roundId }), controller.round);

  const me = Router();
  me.use(authenticateUser, requireRole('Student'));
  me.get('/rounds/:roundId/preferences', validate({ params: roundId }), controller.getPreferences);
  me.put('/rounds/:roundId/preferences', validate({ params: roundId, body: schemas.preferences }), controller.savePreferences);
  me.post('/rounds/:roundId/preferences/lock', validate({ params: roundId }), controller.lockPreferences);
  me.get('/rounds/:roundId/result', validate({ params: roundId }), controller.result);
  me.get('/allocations', validate({ query: schemas.page }), controller.history);
  me.post('/allocations/:allocationId/decisions', validate({ params: object({ allocationId: id }), body: schemas.decision }), controller.decide);
  api.use('/me', me);

  const admin = Router();
  admin.use(authenticateUser, requireRole('Admin'));
  admin.post('/students', validate({ body: schemas.student }), controller.createStudent);
  admin.patch('/students/:studentId/verification', validate({ params: studentId, body: schemas.verification }), controller.verifyStudent);
  admin.post('/colleges', validate({ body: schemas.college }), controller.createCollege);
  admin.post('/branches', validate({ body: schemas.branch }), controller.createBranch);
  admin.post('/rule-sets', validate({ body: schemas.rules }), controller.createRules);
  admin.put('/seat-pools', validate({ body: schemas.pool }), controller.configurePool);
  admin.post('/rounds', validate({ body: schemas.round }), controller.createRound);
  admin.patch('/rounds/:roundId/status', validate({ params: roundId, body: schemas.transition }), controller.transition);
  admin.get('/students/:studentId/rounds/:roundId/result', validate({ params: studentRound }), controller.result);
  admin.get('/students/:studentId/allocations', validate({ params: studentId, query: schemas.page }), controller.history);
  admin.get('/audit-events', validate({ query: schemas.yearPage }), controller.auditHistory);
  admin.get('/reconciliation', validate({ query: schemas.yearQuery }), controller.reconcile);
  api.use('/admin', admin);

  const internal = Router();
  internal.use(internalAuth(config.internalToken), rateLimit({ scope: 'worker', limit: 600, windowMs: 60000, clock }));
  internal.get('/rounds/:roundId/pending-students', validate({ params: roundId, query: schemas.workerQuery }), controller.pending);
  internal.post('/rounds/:roundId/students/:studentId/process', validate({ params: studentRound, body: schemas.process }), controller.process);
  return { api, internal };
}
