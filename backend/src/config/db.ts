import mongoose from 'mongoose';
import { env, logger } from './env.js';

let cachedPromise: Promise<typeof mongoose> | null = null;

function connectionUri(): string {
  if (env.nodeEnv !== 'test') return env.mongodbUri;

  const uri = new URL(env.mongodbUri);
  const originalDatabaseName = decodeURIComponent(uri.pathname.replace(/^\/+/, ''));
  const databaseName = originalDatabaseName || 'bharat_airlines';
  if (uri.username && !uri.searchParams.has('authSource')) {
    uri.searchParams.set('authSource', originalDatabaseName || 'admin');
  }
  uri.pathname = `/${databaseName}_test`;
  return uri.toString();
}

export async function connectDatabase(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  if (!cachedPromise) {
    mongoose.set('strictQuery', true);
    const uri = connectionUri();
    cachedPromise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: 8000,
        maxPoolSize: 10,
      })
      .then((conn) => {
        logger.info({ uri: uri.replace(/\/\/.*@/, '//***@') }, 'Connected to MongoDB');
        return conn;
      })
      .catch((err) => {
        cachedPromise = null;
        throw err;
      });
  }
  return cachedPromise;
}

export async function disconnectDatabase(): Promise<void> {
  cachedPromise = null;
  await mongoose.disconnect();
}
