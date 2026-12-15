import dotenv from 'dotenv';
import pino from 'pino';
import path from 'path';
import fs from 'node:fs';

dotenv.config();

const externalShared = path.resolve(__dirname, '../../../shared');
const bundledShared = path.resolve(__dirname, './sharedAssets');
const nodeEnv =
  process.env.NODE_ENV ?? (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME ? 'production' : 'development');
const mongodbUri =
  process.env.MONGODB_URI ?? (nodeEnv === 'production' ? '' : 'mongodb://127.0.0.1:27017/bharat_airlines');
const jwtSecret =
  process.env.JWT_SECRET ?? (nodeEnv === 'production' ? '' : 'bharat_airlines_research_sim_dev_secret_2026');
const cronSecret = process.env.CRON_SECRET ?? '';
const defaultCorsOrigins = nodeEnv === 'production' ? '' : 'http://localhost:5173,http://localhost:5174';
const corsOrigins = (process.env.CORS_ORIGINS ?? defaultCorsOrigins)
  .split(',')
  .map((origin) => origin.trim())
  .map((origin) => origin.replace(/\/+$/, ''))
  .filter(Boolean);

if (nodeEnv === 'production') {
  if (!mongodbUri) throw new Error('MONGODB_URI must be configured in production.');
  if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters in production.');
  if (cronSecret.length < 32) throw new Error('CRON_SECRET must be at least 32 characters in production.');
  if (corsOrigins.length === 0) throw new Error('CORS_ORIGINS must contain the deployed dashboard origin in production.');
  if (corsOrigins.includes('*')) throw new Error('CORS_ORIGINS must list explicit origins; wildcard CORS is not allowed in production.');
}

export const env = {
  port: Number(process.env.PORT ?? 4000),
  mongodbUri,
  jwtSecret,
  mlServiceUrl: process.env.ML_SERVICE_URL ?? 'http://127.0.0.1:8000',
  ollamaUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
  initialMdPassword: process.env.MD_INITIAL_PASSWORD,
  cronSecret,
  isServerless: Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME),
  corsOrigins,
  sharedDir: fs.existsSync(path.join(externalShared, 'theme.json')) ? externalShared : bundledShared,
  nodeEnv,
};

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
});
