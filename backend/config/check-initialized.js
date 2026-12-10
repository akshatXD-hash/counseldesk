import mongoose from 'mongoose';
import * as models from '../models/index.js';

export async function checkInitialized() {
  const names = new Set((await mongoose.connection.db.listCollections({}, { nameOnly: true }).toArray()).map(value => value.name));
  for (const Model of Object.values(models)) {
    if (!names.has(Model.collection.collectionName)) throw new Error('Database is not initialized; run db:init during maintenance');
    const existing = await Model.collection.indexes();
    for (const [key, options] of Model.schema.indexes()) {
      if (!existing.some(index => JSON.stringify(index.key) === JSON.stringify(key)
        && Boolean(index.unique) === Boolean(options.unique)
        && Boolean(index.sparse) === Boolean(options.sparse)
        && index.expireAfterSeconds === options.expireAfterSeconds)) {
        throw new Error('Required database indexes are missing; run db:init during maintenance');
      }
    }
  }
}
