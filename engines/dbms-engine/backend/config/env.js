import { StartupError } from './startup-error.js';

export function databaseConfig(env = process.env) {
  const uri = env.MONGODB_URI?.trim();
  const dbName = env.MONGODB_DB_NAME?.trim();
  if (!uri || !/^mongodb(?:\+srv)?:\/\//.test(uri)) {
    throw new StartupError('MONGODB_URI_MISSING_OR_INVALID', 'Set MONGODB_URI to a complete MongoDB connection string in the runtime environment or backend/.env');
  }
  if (!dbName || !/^[A-Za-z0-9_-]{1,63}$/.test(dbName)) {
    throw new StartupError('MONGODB_DB_NAME_MISSING_OR_INVALID', 'Set MONGODB_DB_NAME to an explicit database name (letters, digits, _ or -)');
  }
  return { uri, dbName };
}
