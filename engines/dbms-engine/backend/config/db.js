import mongoose from 'mongoose';
import { databaseConfig } from './env.js';
import { StartupError, databaseFailure } from './startup-error.js';

export async function connectDB(env = process.env) {
  const { uri, dbName } = databaseConfig(env);
  try {
    await mongoose.connect(uri, {
      dbName, autoIndex: false, autoCreate: false,
      serverSelectionTimeoutMS: 10000,
    });
    const hello = await mongoose.connection.db.admin().command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') {
      throw new StartupError('MONGODB_REPLICA_SET_REQUIRED', 'MongoDB must be a replica set or sharded cluster; use the Atlas connection string');
    }
    return mongoose.connection;
  } catch (error) {
    await mongoose.disconnect();
    throw databaseFailure(error);
  }
}

export async function disconnectDB() {
  await mongoose.disconnect();
}
