import dotenv from 'dotenv';
import pino from 'pino';
import path from 'path';
import fs from 'node:fs';
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const externalShared = path.resolve(__dirname, '../../../shared');
const bundledShared = path.resolve(__dirname, './sharedAssets');

export const env = {
  port: Number(process.env.PORT ?? 4000),
  mongodbUri: process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27017/bharat_airlines',
  jwtSecret: process.env.JWT_SECRET ?? 'bharat_airlines_research_sim_dev_secret_2026',
  mlServiceUrl: process.env.ML_SERVICE_URL ?? 'http://127.0.0.1:8000',
  ollamaUrl: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434',
  cronSecret: process.env.CRON_SECRET ?? '',
  isServerless: Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME),
  corsOrigins: (process.env.CORS_ORIGINS ?? 'http://localhost:5173,http://localhost:5174')
    .split(',')
    .map((o) => o.trim()),
  sharedDir: fs.existsSync(path.join(externalShared, 'theme.json')) ? externalShared : bundledShared,
  nodeEnv: process.env.NODE_ENV ?? 'development',
};

export const logger = pino({
  level: process.env.LOG_LEVEL ?? 'info',
});
