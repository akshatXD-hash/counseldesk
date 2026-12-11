import mongoose from 'mongoose';
import * as models from '../models/index.js';
import { StartupError } from './startup-error.js';

export async function checkInitialized() {
  const names = new Set((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).map(value => value.name));
  for (const Model of Object.values(models)) {
    if (!names.has(Model.collection.collectionName)) throw new StartupError('DATABASE_NOT_INITIALIZED', `Database is not initialized; missing collection ${Model.collection.collectionName}. Run npm run db:init against the same MONGODB_DB_NAME during maintenance`);
    const existing = await Model.collection.indexes();
    for (const [key, options] of Model.schema.indexes()) {
      if (!existing.some(index => JSON.stringify(index.key) === JSON.stringify(key)
        && Boolean(index.unique) === Boolean(options.unique)
        && Boolean(index.sparse) === Boolean(options.sparse)
        && index.expireAfterSeconds === options.expireAfterSeconds)) {
        throw new StartupError('DATABASE_INDEX_MISSING', `Required database indexes are missing on ${Model.collection.collectionName}; run npm run db:init against the same MONGODB_DB_NAME during maintenance`);
      }
    }
  }
}
