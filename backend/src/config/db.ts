import mongoose from 'mongoose';
import { env, logger } from './env.js';

let cachedPromise: Promise<typeof mongoose> | null = null;

export async function connectDatabase(): Promise<typeof mongoose> {
  if (mongoose.connection.readyState === 1) {
    return mongoose;
  }
  if (!cachedPromise) {
    mongoose.set('strictQuery', true);
    cachedPromise = mongoose
      .connect(env.mongodbUri, {
        serverSelectionTimeoutMS: 8000,
        maxPoolSize: 10,
      })
      .then((conn) => {
        logger.info({ uri: env.mongodbUri.replace(/\/\/.*@/, '//***@') }, 'Connected to MongoDB (bharat_airlines)');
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
