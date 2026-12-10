import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { connectDB, disconnectDB } from '../../config/db.js';
import { initializeDatabase } from '../../config/initialize-db.js';
import { checkInitialized } from '../../config/check-initialized.js';
import { httpConfig } from '../../config/http.js';
import { createApp } from '../../app.js';
import { startServer } from '../../server.js';
import { createAuthService } from '../../services/auth.service.js';
import { createDbmsEngine } from '../../services/index.js';
import { Admin, College, Student, AuthSession, RefreshCredential, RateLimit, SeatMatrix } from '../../models/index.js';
import { loadOfficialColleges } from '../../seeds/colleges.seed.js';
import { rateLimit } from '../../middlewares/rate-limit.js';

const logger = { info() {}, error() {} };
const run = (args, env) => new Promise((resolve, reject) => {
  const child = spawn(process.execPath, args, { env, cwd: new URL('../../', import.meta.url), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  child.on('error', reject);
  child.on('close', code => resolve({ code, output }));
});

test('Atlas HTTP API authenticates real requests and completes the counselling lifecycle', { timeout: 300000 }, async t => {
  const dbName = `counseldesk_test_${randomBytes(8).toString('hex')}`;
  const internalToken = randomBytes(32).toString('base64url');
  const accountPassword = randomBytes(24).toString('base64url');
  const env = { ...process.env, MONGODB_DB_NAME: dbName, INTERNAL_API_TOKEN: internalToken, TRUST_PROXY_HOPS: '0', CORS_ORIGINS: 'https://portal.example.test' };
  const config = httpConfig(env);
  let connection, server;
  let now = new Date('2026-01-02T00:00:00Z');
  let authNow = new Date();
  const auth = createAuthService({ ...config, clock: () => authNow });
  const engine = createDbmsEngine({ clock: () => now });
  let adminToken, studentToken, secondToken, student, second, college, branch, pool, round, allocation;
  try {
    connection = await connectDB(env);
    await assert.rejects(checkInitialized(), /not initialized/);
    await initializeDatabase();
    await checkInitialized();
    const bootstrapEnv = { ...env, BOOTSTRAP_ADMIN_NAME: 'API Administrator', BOOTSTRAP_ADMIN_EMAIL: 'api.admin@example.test', BOOTSTRAP_ADMIN_PASSWORD: accountPassword };
    const created = await run(['scripts/create-admin.js'], bootstrapEnv);
    assert.equal(created.code, 0, created.output);
    assert.equal(created.output.includes(accountPassword), false);
    assert.equal((await run(['scripts/create-admin.js'], bootstrapEnv)).code, 1);
    await College.create((await loadOfficialColleges()).colleges[0]);
    const app = createApp({ config, engine, auth, logger });
    server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    const request = async (method, path, body, token, expected = 200, headers = {}) => {
      const response = await fetch(base + path, { method,
        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const data = response.status === 204 ? null : await response.json();
      assert.equal(response.status, expected, `${method} ${path}: ${JSON.stringify(data)}`);
      assert.equal(JSON.stringify(data).includes('passwordHash'), false);
      return data;
    };
    const loginAdmin = () => request('POST', '/api/v1/auth/admins/login', { email: 'api.admin@example.test', password: accountPassword });
    const loginStudent = value => request('POST', '/api/v1/auth/students/login', { academicYear: 2026, email: value.email, password: accountPassword });

    await t.test('health and authentication enforce credentials and session boundaries', async () => {
      assert.deepEqual(await request('GET', '/health/ready'), { status: 'ready' });
      await request('GET', '/api/v1/auth/me', undefined, undefined, 401);
      await request('POST', '/api/v1/auth/admins/login', { email: 'api.admin@example.test', password: 'incorrect-password' }, undefined, 401);
      await request('POST', '/api/v1/auth/admins/login', { email: { $ne: '' }, password: accountPassword }, undefined, 400);
      const login = await loginAdmin();
      adminToken = login.accessToken;
      assert.equal(login.account.role, 'SUPER_ADMIN');
      assert.equal((await request('GET', '/api/v1/auth/me', undefined, adminToken)).type, 'Admin');
      const sessions = await AuthSession.find().select('+accessHash').lean();
      assert.equal(sessions[0].accessHash === adminToken, false);
      const stored = await RefreshCredential.find().select('+tokenHash').lean();
      assert.equal(stored[0].tokenHash === login.refreshToken, false);
    });

    await t.test('admin routes create validated catalogue resources and student credentials', async () => {
      college = await request('POST', '/api/v1/admin/colleges', { data: { collegeCode: 'API_COLLEGE', name: 'API College', location: 'Demo City', type: 'PRIVATE' } }, adminToken, 201);
      branch = await request('POST', '/api/v1/admin/branches', { data: { college: college._id, name: 'Computer Science', programCode: 'CS', programType: 'BE', department: 'Engineering', durationYears: 4 } }, adminToken, 201);
      const baseData = { academicYear: 2026, name: 'API Student', dateOfBirth: '2008-01-01', category: 'OPEN' };
      student = await request('POST', '/api/v1/admin/students', { data: { ...baseData, applicationNumber: 'API1', rank: 1, email: 'api.student@example.test' }, password: accountPassword }, adminToken, 201);
      second = await request('POST', '/api/v1/admin/students', { data: { ...baseData, applicationNumber: 'API2', rank: 2, email: 'api.second@example.test' }, password: accountPassword }, adminToken, 201);
      await request('PATCH', `/api/v1/admin/students/${student._id}/verification`, { verificationStatus: 'VERIFIED', eligibilityGroups: [] }, adminToken);
      const rules = await request('POST', '/api/v1/admin/rule-sets', { data: { academicYear: 2026, name: 'API Rules', version: 1, seatCategories: [{ category: 'OPEN', allowedStudentCategories: ['OPEN'], requiresVerification: false }] } }, adminToken, 201);
      pool = await request('PUT', '/api/v1/admin/seat-pools', { data: { academicYear: 2026, college: college._id, branch: branch._id, category: 'OPEN', totalSeats: 1 } }, adminToken);
      await request('PUT', '/api/v1/admin/seat-pools', { data: { academicYear: 2026, college: college._id, branch: branch._id, category: 'OPEN', totalSeats: 1, availableSeats: 100 } }, adminToken, 400);
      round = await request('POST', '/api/v1/admin/rounds', { data: { academicYear: 2026, roundNumber: 1, name: 'API Round', ruleSet: rules._id, startDate: '2026-01-01T00:00:00Z', preferenceDeadline: '2026-01-10T00:00:00Z', endDate: '2026-01-20T00:00:00Z' } }, adminToken, 201);
      studentToken = (await loginStudent(student)).accessToken;
      secondToken = (await loginStudent(second)).accessToken;
      await request('POST', '/api/v1/admin/colleges', {}, studentToken, 403);
      await request('GET', '/api/v1/me/allocations', undefined, adminToken, 403);
      await request('GET', `/api/v1/admin/students/${student._id}/allocations`, undefined, secondToken, 403);
    });

    await t.test('public reads include metadata-only colleges and sanitize projections', async () => {
      const all = await request('GET', '/api/v1/colleges?limit=1');
      assert.equal(all.items.length, 1); assert.equal(all.hasMore, true);
      assert.equal((await request('GET', '/api/v1/colleges?academicYear=2026')).items.length, 1);
      assert.equal((await request('GET', `/api/v1/colleges/${college._id}`)).collegeCode, 'API_COLLEGE');
      assert.equal((await request('GET', `/api/v1/colleges/${college._id}/branches`)).items[0]._id, branch._id);
      const catalogue = await request('GET', `/api/v1/seat-pools?academicYear=2026&college=${college._id}`);
      assert.equal(catalogue.items[0].college._id, college._id);
      assert.equal((await request('GET', '/api/v1/rounds?academicYear=2026')).items[0].managedBy, undefined);
      assert.equal((await request('GET', `/api/v1/rounds/${round._id}`)).ruleSet, undefined);
      await request('GET', '/api/v1/colleges/not-an-id', undefined, undefined, 400);
      await request('GET', '/api/v1/colleges?limit=999999', undefined, undefined, 400);
      await request('GET', '/api/v1/seat-pools', undefined, undefined, 400);
    });

    await t.test('preference ownership, optimistic versions and locks survive HTTP requests', async () => {
      await request('PATCH', `/api/v1/admin/rounds/${round._id}/status`, { status: 'OPEN' }, adminToken);
      const path = `/api/v1/me/rounds/${round._id}/preferences`;
      const choices = [{ college: college._id, branch: branch._id }];
      await request('PUT', path, { choices, actor: { type: 'SYSTEM' } }, studentToken, 400);
      const prefs = await request('PUT', path, { choices }, studentToken);
      await request('GET', path, undefined, secondToken, 404);
      await request('PUT', path, { choices }, studentToken, 409);
      const saved = await request('PUT', path, { choices, expectedVersion: prefs.__v }, studentToken);
      assert.equal((await request('GET', path, undefined, studentToken)).__v, saved.__v);
      await request('POST', `${path}/lock`, {}, studentToken);
      await request('PUT', path, { choices, expectedVersion: saved.__v }, studentToken, 409);
      await request('GET', `/api/v1/me/rounds/${round._id}/result`, undefined, studentToken, 403);
      await request('PATCH', `/api/v1/admin/students/${second._id}/verification`, { verificationStatus: 'VERIFIED', eligibilityGroups: [] }, adminToken, 409);
    });

    await t.test('authenticated workers preserve rank order and replay safety', async () => {
      now = new Date('2026-01-11T00:00:00Z');
      await request('PATCH', `/api/v1/admin/rounds/${round._id}/status`, { status: 'LOCKED' }, adminToken);
      await request('PATCH', `/api/v1/admin/rounds/${round._id}/status`, { status: 'PROCESSING' }, adminToken);
      const pendingPath = `/internal/v1/rounds/${round._id}/pending-students`;
      await request('GET', pendingPath, undefined, studentToken, 401);
      const pending = await request('GET', pendingPath, undefined, internalToken);
      assert.deepEqual(pending.items.map(value => value.rank), [1, 2]);
      assert.equal(pending.items[1].verificationStatus, 'PENDING');
      const processPath = value => `/internal/v1/rounds/${round._id}/students/${value._id}/process`;
      await request('POST', processPath(second), {}, internalToken, 409);
      const result = await request('POST', processPath(student), { proposedSeatMatrixId: pool._id }, internalToken);
      allocation = result.allocation;
      assert.equal((await request('POST', processPath(student), {}, internalToken))._id, result._id);
      assert.equal((await SeatMatrix.findById(pool._id)).availableSeats, 0);
      assert.equal((await request('POST', processPath(second), {}, internalToken)).outcome, 'UNALLOCATED');
      assert.equal((await request('GET', pendingPath, undefined, internalToken)).items.length, 0);
      const preview = await request('GET', `/api/v1/admin/students/${student._id}/rounds/${round._id}/result`, undefined, adminToken);
      assert.equal(preview.outcome, 'ALLOTTED');
    });

    await t.test('published results, seat decisions, audit and reconciliation work through HTTP', async () => {
      await request('PATCH', `/api/v1/admin/rounds/${round._id}/status`, { status: 'COMPLETED' }, adminToken);
      await request('PATCH', `/api/v1/admin/rounds/${round._id}/status`, { status: 'PUBLISHED' }, adminToken);
      assert.equal((await request('GET', `/api/v1/me/rounds/${round._id}/result`, undefined, studentToken)).allocation._id, allocation);
      const path = `/api/v1/me/allocations/${allocation}/decisions`;
      await request('POST', path, { roundId: round._id, action: 'ACCEPT' }, secondToken, 403);
      assert.equal((await request('POST', path, { roundId: round._id, action: 'ACCEPT' }, studentToken)).status, 'ACCEPTED');
      await request('POST', path, { roundId: round._id, action: 'ACCEPT' }, studentToken);
      assert.equal((await request('GET', '/api/v1/me/allocations', undefined, studentToken)).items.length, 1);
      assert.equal((await request('GET', `/api/v1/admin/students/${student._id}/allocations`, undefined, adminToken)).items.length, 1);
      assert.ok((await request('GET', '/api/v1/admin/audit-events?academicYear=2026&limit=1', undefined, adminToken)).hasMore);
      assert.equal((await request('GET', '/api/v1/admin/reconciliation?academicYear=2026', undefined, adminToken)).consistent, true);
      assert.equal((await request('POST', path, { roundId: round._id, action: 'RELEASE' }, studentToken)).status, 'RELEASED');
      assert.equal((await SeatMatrix.findById(pool._id)).availableSeats, 1);
    });

    await t.test('refresh rotation, reuse detection, logout and expiry are durable', async () => {
      const login = await loginStudent(student);
      const refreshed = await request('POST', '/api/v1/auth/refresh', { refreshToken: login.refreshToken });
      await request('GET', '/api/v1/auth/me', undefined, login.accessToken, 401);
      assert.equal((await createAuthService({ ...config, clock: () => authNow }).authenticate(refreshed.accessToken)).account.id.toString(), student._id);
      await request('POST', '/api/v1/auth/refresh', { refreshToken: login.refreshToken }, undefined, 401);
      await request('GET', '/api/v1/auth/me', undefined, refreshed.accessToken, 401);
      const another = await loginStudent(student);
      await request('POST', '/api/v1/auth/logout', {}, another.accessToken, 204);
      await request('GET', '/api/v1/auth/me', undefined, another.accessToken, 401);
      await request('POST', '/api/v1/auth/refresh', { refreshToken: another.refreshToken }, undefined, 401);
      const expiring = await loginStudent(student);
      authNow = new Date(authNow.getTime() + 901000);
      await request('GET', '/api/v1/auth/me', undefined, expiring.accessToken, 401);
      const renewed = await request('POST', '/api/v1/auth/refresh', { refreshToken: expiring.refreshToken });
      await request('GET', '/api/v1/auth/me', undefined, renewed.accessToken);
      authNow = new Date(authNow.getTime() + 604800000);
      await request('POST', '/api/v1/auth/refresh', { refreshToken: renewed.refreshToken }, undefined, 401);
      authNow = new Date();
    });

    await t.test('concurrent refresh replay revokes the session instead of minting two valid families', async () => {
      const login = await auth.login('Student', { academicYear: 2026, email: student.email, password: accountPassword });
      const outcomes = await Promise.allSettled([auth.refresh(login.refreshToken), auth.refresh(login.refreshToken)]);
      const success = outcomes.filter(value => value.status === 'fulfilled');
      assert.equal(success.length, 1);
      assert.equal(outcomes.filter(value => value.status === 'rejected' && value.reason.status === 401).length, 1);
      await assert.rejects(auth.authenticate(success[0].value.accessToken), error => error.status === 401);
    });

    await t.test('suspended admins and auditor accounts cannot perform admin operations', async () => {
      await Admin.updateOne({ email: 'api.admin@example.test' }, { $set: { status: 'SUSPENDED' } });
      await request('GET', '/api/v1/auth/me', undefined, adminToken, 401);
      await request('POST', '/api/v1/auth/admins/login', { email: 'api.admin@example.test', password: accountPassword }, undefined, 401);
      await Admin.updateOne({ email: 'api.admin@example.test' }, { $set: { status: 'ACTIVE', role: 'AUDITOR' } });
      const auditor = await loginAdmin();
      await request('GET', '/api/v1/admin/reconciliation?academicYear=2026', undefined, auditor.accessToken, 403);
    });

    await t.test('MongoDB rate limits are shared and atomic across middleware instances', async () => {
      const scope = `test-${randomBytes(4).toString('hex')}`;
      const limiters = [0, 1].map(() => rateLimit({ scope, limit: 2, windowMs: 60000 }));
      const outcomes = await Promise.allSettled(Array.from({ length: 8 }, (_, i) => limiters[i % 2]({ ip: '127.0.0.1' }, { set() {} }, () => {})));
      assert.equal(outcomes.filter(value => value.status === 'fulfilled').length, 2);
      assert.equal(outcomes.filter(value => value.status === 'rejected' && value.reason.status === 429).length, 6);
      await RateLimit.deleteMany({});
      for (let i = 0; i < 10; i++) await request('POST', '/api/v1/auth/admins/login', { email: 'missing@example.test', password: 'incorrect-password' }, undefined, 401);
      await request('POST', '/api/v1/auth/admins/login', { email: 'missing@example.test', password: 'incorrect-password' }, undefined, 429);
      assert.equal(await Student.countDocuments(), 2);
    });

    await t.test('Render server startup, graceful close and restart preserve Atlas sessions', async () => {
      const login = await auth.login('Student', { academicYear: 2026, email: student.email, password: accountPassword });
      await new Promise(resolve => server.close(resolve));
      server = undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        const probe = createServer();
        probe.listen(0, '127.0.0.1');
        await once(probe, 'listening');
        const port = probe.address().port;
        await new Promise(resolve => probe.close(resolve));
        const runtime = await startServer({ env: { ...env, PORT: String(port) }, logger });
        try {
          assert.equal((await fetch(`http://127.0.0.1:${port}/health/ready`)).status, 200);
          const identity = await fetch(`http://127.0.0.1:${port}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${login.accessToken}` } });
          assert.equal(identity.status, 200);
          assert.equal((await identity.json()).id, student._id);
        } finally {
          await runtime.close();
          assert.equal(connection.readyState, 0);
          connection = await connectDB(env);
        }
      }
    });
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    if (connection?.db?.databaseName === dbName && /^counseldesk_test_[a-f0-9]{16}$/.test(dbName)) await connection.db.dropDatabase();
    await disconnectDB();
  }
});
