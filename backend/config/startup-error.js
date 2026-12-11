export class StartupError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'StartupError';
    this.code = code;
  }
}

export function databaseFailure(error) {
  if (error instanceof StartupError) return error;
  if (error?.code === 18) return new StartupError('MONGODB_AUTH_FAILED', 'MongoDB authentication failed. Check the database username, password and authSource in MONGODB_URI.');
  if (error?.code === 13) return new StartupError('MONGODB_PERMISSION_DENIED', 'The MongoDB user lacks permission for this database. Check its Atlas database role and MONGODB_DB_NAME.');
  if (['MongoParseError', 'MongoInvalidArgumentError'].includes(error?.name)) return new StartupError('MONGODB_URI_INVALID', 'MONGODB_URI is malformed or contains unsupported options. Copy the complete connection string and URL-encode special characters in credentials.');
  if (['MongoServerSelectionError', 'MongoNetworkError', 'MongoNetworkTimeoutError', 'MongooseServerSelectionError'].includes(error?.name)) return new StartupError('MONGODB_UNREACHABLE', 'MongoDB could not be reached. Check the Atlas cluster status, network access list, URI hostname and TLS settings.');
  if (['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ETIMEOUT'].includes(error?.code)) return new StartupError('MONGODB_DNS_OR_NETWORK_FAILED', 'MongoDB DNS or network connection failed. Check the URI hostname and cluster availability.');
  return new StartupError('MONGODB_CONNECTION_FAILED', 'MongoDB connection failed. Check credentials, access, and replica-set/Atlas configuration.');
}

export function startupDiagnostic(error, stage) {
  if (error instanceof StartupError) return { event: 'startup_failed', stage, code: error.code, message: error.message };
  if (stage === 'database_initialization' && error?.code === 13) {
    const failure = databaseFailure(error);
    return { event: 'startup_failed', stage, code: failure.code, message: failure.message };
  }
  const messages = {
    configuration: 'Check runtime environment variable names and values.',
    database_connection: 'Check Atlas connection settings and network access.',
    database_initialization: 'Could not inspect required database collections and indexes. Check Atlas connectivity and database permissions.',
    http_listener: 'Could not start the HTTP listener. Check PORT and whether another process is using it.',
  };
  return { event: 'startup_failed', stage, code: 'STARTUP_FAILED', message: messages[stage] ?? 'Server startup failed.' };
}
