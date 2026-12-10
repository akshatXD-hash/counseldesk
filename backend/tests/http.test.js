import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { createApp } from '../app.js';
import { httpConfig } from '../config/http.js';
import { schemas } from '../validation/http.js';
import { internalAuth } from '../middlewares/auth.js';
import { errorHandler } from '../middlewares/errors.js';
import { AuthSession, RefreshCredential } from '../models/index.js';
import { sampleData } from '../fixtures/sample-data.js';

const config = httpConfig({ INTERNAL_API_TOKEN: randomBytes(32).toString('base64url'), CORS_ORIGINS: 'https://portal.example.test' });
const logger = { info() {}, error() {} };

test('HTTP configuration rejects unsafe defaults and malformed runtime values', () => {
  for (const values of [{}, { INTERNAL_API_TOKEN: 'REPLACE_WITH_A_RANDOM_BASE64URL_TOKEN' },
    { PORT: 'zero' }, { TRUST_PROXY_HOPS: 'true' }, { ACCESS_TOKEN_SECONDS: '0' },
    { CORS_ORIGINS: '*' }, { CORS_ORIGINS: 'https://portal.test/path' }, { NODE_ENV: 'production', CORS_ORIGINS: 'http://portal.test' }]) {
    assert.throws(() => httpConfig({ INTERNAL_API_TOKEN: config.internalToken, ...values,
      ...(!Object.keys(values).length ? { INTERNAL_API_TOKEN: undefined } : {}) }));
  }
  assert.equal(config.port, 10000);
  assert.equal(config.trustProxyHops, 0);
});

test('HTTP validation rejects actor injection, operators, weak passwords and invalid pagination', () => {
  for (const [schema, value] of [
    [schemas.adminLogin, { email: { $ne: null }, password: 'Password123' }],
    [schemas.preferences, { choices: [], actor: { type: 'SYSTEM' } }],
    [schemas.preferences, { choices: [], expectedVersion: '0' }],
    [schemas.preferences, { choices: [{ college: 'a'.repeat(24), branch: 'b'.repeat(24), rank: 1 }] }],
    [schemas.pool, { data: { academicYear: 2026, college: 'a'.repeat(24), branch: 'b'.repeat(24), category: 'OPEN', totalSeats: 1, availableSeats: 1 } }],
    [schemas.yearPage, { academicYear: '2026', limit: '101' }],
    [schemas.yearPage, { academicYear: ['2026', '2025'] }],
    [schemas.colleges, { location: { $regex: '.' } }],
    [schemas.round, { data: {} }],
  ]) assert.equal(schema.safeParse(value).success, false);
  assert.deepEqual(schemas.yearPage.parse({ academicYear: '2026' }), { academicYear: 2026, page: 1, limit: 25 });
});

test('worker credentials cannot be substituted with a student bearer token', () => {
  const middleware = internalAuth(config.internalToken);
  assert.throws(() => middleware({ get: () => `Bearer ${randomBytes(32).toString('base64url')}` }, {}, () => {}), error => error.status === 401);
  const req = { get: () => `Bearer ${config.internalToken}` };
  let passed = false;
  middleware(req, {}, () => { passed = true; });
  assert.ok(passed);
  assert.deepEqual(req.worker, { type: 'SYSTEM' });
});

test('auth models redact credential digests', () => {
  for (const [Model, key] of [[AuthSession, 'accessHash'], [RefreshCredential, 'tokenHash']]) {
    const value = new Model(sampleData()[Model.modelName]);
    assert.equal(value.toJSON()[key], undefined);
    assert.equal(value.toObject()[key], undefined);
    assert.equal(Model.schema.path(key).options.select, false);
    assert.ok(Model.schema.indexes().some(([fields, options]) => fields.expiresAt === 1 && options.expireAfterSeconds === 0));
  }
});

test('unexpected HTTP errors never expose driver messages or stacks', () => {
  let status, payload;
  errorHandler(logger)(new Error('mongodb://secret@example.test'), { requestId: 'test-request' }, {
    status(value) { status = value; return this; }, json(value) { payload = value; },
  }, () => {});
  assert.equal(status, 500);
  assert.deepEqual(payload, { error: { code: 'INTERNAL_ERROR', message: 'Request failed', requestId: 'test-request' } });
});

test('health, CORS and ingress errors work without a database connection', async () => {
  let ready = true;
  let failPing = false;
  const app = createApp({ config, logger, readiness: () => ready, ping: async () => { if (failPing) throw new Error('private-driver-detail'); } });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/health/live`)).status, 200);
    assert.equal((await fetch(`${base}/health/ready`)).status, 200);
    failPing = true;
    const unavailable = await fetch(`${base}/health/ready`);
    assert.equal(unavailable.status, 503);
    assert.deepEqual(await unavailable.json(), { status: 'unavailable' });
    const cors = await fetch(`${base}/api/v1/auth/me`, { method: 'OPTIONS', headers: { Origin: config.origins[0], 'Access-Control-Request-Method': 'GET' } });
    assert.equal(cors.status, 204);
    assert.equal(cors.headers.get('access-control-allow-origin'), config.origins[0]);
    assert.equal((await fetch(`${base}/api/v1/colleges`, { headers: { Origin: 'https://evil.test' } })).status, 403);
    assert.equal((await fetch(`${base}/anything`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: 'bad' })).status, 415);
    const badJson = await fetch(`${base}/anything`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' });
    assert.equal(badJson.status, 400);
    assert.equal((await fetch(`${base}/anything`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: 'x'.repeat(270000) }) })).status, 413);
    assert.equal((await fetch(`${base}/anything`, { headers: { 'X-Request-Id': 'bad id' } })).status, 400);
    const notFound = await fetch(`${base}/anything`);
    assert.equal(notFound.status, 404);
    assert.equal(notFound.headers.get('x-powered-by'), null);
    assert.equal(notFound.headers.get('cache-control'), 'no-store');
    ready = false;
    assert.equal((await fetch(`${base}/health/live`)).status, 200);
    assert.equal((await fetch(`${base}/health/ready`)).status, 503);
    assert.equal((await fetch(`${base}/api/v1/colleges`)).status, 503);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
