import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { databaseFailure, startupDiagnostic, StartupError } from '../config/startup-error.js';
import { startServer } from '../server.js';

test('startup logs name the invalid setting without exposing its value', async () => {
  const secret = 'private-credential-value';
  for (const [overrides, code] of [
    [{ INTERNAL_API_TOKEN: secret }, 'INTERNAL_API_TOKEN_INVALID'],
    [{ MONGODB_URI: secret }, 'MONGODB_URI_MISSING_OR_INVALID'],
    [{ MONGODB_DB_NAME: `invalid.${secret}` }, 'MONGODB_DB_NAME_MISSING_OR_INVALID'],
    [{ NODE_ENV: 'production', CORS_ORIGINS: 'http://portal.example.test' }, 'CORS_HTTPS_REQUIRED'],
    [{ CORS_ORIGINS: `https://${secret}.test/path` }, 'CORS_ORIGINS_INVALID'],
    [{ PORT: secret }, 'HTTP_CONFIG_INVALID'],
  ]) {
    const logs = [];
    await assert.rejects(startServer({ env: {
      MONGODB_URI: 'mongodb://unused.test', MONGODB_DB_NAME: 'test',
      INTERNAL_API_TOKEN: randomBytes(32).toString('base64url'), ...overrides,
    }, logger: { info() {}, error(value) { logs.push(value); } } }), error => error.code === code);
    assert.equal(logs.length, 1);
    assert.equal(logs[0].includes(secret), false);
    assert.equal(JSON.parse(logs[0]).stage, 'configuration');
    assert.equal(JSON.parse(logs[0]).code, code);
  }
});

test('database startup diagnostics classify failures without copying driver messages', () => {
  const secret = 'mongodb://username:private-password@private-host.test';
  for (const [fields, code] of [
    [{ code: 18 }, 'MONGODB_AUTH_FAILED'],
    [{ code: 13 }, 'MONGODB_PERMISSION_DENIED'],
    [{ name: 'MongoParseError' }, 'MONGODB_URI_INVALID'],
    [{ name: 'MongoInvalidArgumentError' }, 'MONGODB_URI_INVALID'],
    [{ name: 'MongooseServerSelectionError' }, 'MONGODB_UNREACHABLE'],
    [{ name: 'MongoNetworkError' }, 'MONGODB_UNREACHABLE'],
    [{ code: 'ENOTFOUND' }, 'MONGODB_DNS_OR_NETWORK_FAILED'],
    [{}, 'MONGODB_CONNECTION_FAILED'],
  ]) {
    const failure = databaseFailure(Object.assign(new Error(secret), fields));
    const diagnostic = startupDiagnostic(failure, 'database_connection');
    assert.equal(diagnostic.code, code);
    assert.equal(JSON.stringify(diagnostic).includes(secret), false);
    assert.equal(diagnostic.stack, undefined);
  }
  const failure = new StartupError('MONGODB_REPLICA_SET_REQUIRED', 'Replica set required');
  assert.equal(databaseFailure(failure), failure);
});

test('initialization and listener failures preserve safe context without arbitrary details', () => {
  const error = Object.assign(new Error('sensitive-driver-message'), { code: 13 });
  assert.equal(startupDiagnostic(error, 'database_initialization').code, 'MONGODB_PERMISSION_DENIED');
  const missing = new StartupError('DATABASE_INDEX_MISSING', 'Required database indexes are missing on auth_sessions');
  assert.equal(startupDiagnostic(missing, 'database_initialization').code, 'DATABASE_INDEX_MISSING');
  for (const stage of ['configuration', 'database_connection', 'database_initialization', 'http_listener']) {
    const diagnostic = startupDiagnostic(new Error('sensitive-driver-message'), stage);
    assert.equal(diagnostic.stage, stage);
    assert.equal(JSON.stringify(diagnostic).includes('sensitive-driver-message'), false);
  }
});
