import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env, logger } from './config/env.js';
import { connectDatabase } from './config/db.js';
import { seedDatabaseIfEmpty } from './seeds/seedDatabase.js';
import { startSimulationLoop, catchUpSimulationIfNeeded } from './engines/simClockEngine.js';
import { authAndSystemRouter } from './routes/authAndSystemRoutes.js';
import { fleetRouter } from './routes/fleetRoutes.js';
import { routeAndHubRouter } from './routes/routeAndHubRoutes.js';
import { crewAndFuelRouter } from './routes/crewAndFuelRoutes.js';
import { financeAndLegalRouter } from './routes/financeAndLegalRoutes.js';
import { operationsAndAgentsRouter } from './routes/operationsAndAgentsRoutes.js';
import { publicWebsiteRouter } from './routes/publicWebsiteRoutes.js';
import { mlProxyRouter } from './routes/mlProxyRoutes.js';

let serverlessInitDone = false;

export function createApp() {
  const app = express();

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(
    cors({
      origin: (origin, cb) => {
        const isLocalOrigin = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin ?? '');
        const allowed = !origin || env.corsOrigins.includes(origin) || (env.nodeEnv !== 'production' && isLocalOrigin);
        cb(null, allowed);
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  app.use((_req, res, next) => {
    if (env.nodeEnv === 'production' && env.productionConfigErrors.length > 0) {
      logger.error(
        { missingSettings: env.productionConfigErrors },
        'Production backend configuration is incomplete'
      );
      res.status(503).json({
        error: 'Backend production configuration is incomplete.',
        missingSettings: env.productionConfigErrors,
      });
      return;
    }
    next();
  });

  // Ensure MongoDB connection, initial seed, and 24/7 elapsed-time catch-up in serverless Vercel
  app.use(async (req, _res, next) => {
    if (process.env.NODE_ENV === 'test') {
      next();
      return;
    }
    await connectDatabase();
    if (!serverlessInitDone) {
      await seedDatabaseIfEmpty(false);
      serverlessInitDone = true;
    }
    if (env.isServerless && req.path !== '/api/v1/sim/cron-tick') {
      void catchUpSimulationIfNeeded().catch(() => {});
    }
    next();
  });

  app.get('/', (_req, res) => {
    res.json({
      service: 'Bharat Airlines Command Center & Simulator API',
      status: 'running',
      serverlessMode: env.isServerless,
      apiPrefix: '/api/v1',
    });
  });

  app.use('/api/v1', authAndSystemRouter);
  app.use('/api/v1/fleet', fleetRouter);
  app.use('/api/v1/routes', routeAndHubRouter);
  app.use('/api/v1', crewAndFuelRouter);
  app.use('/api/v1', financeAndLegalRouter);
  app.use('/api/v1', operationsAndAgentsRouter);
  app.use('/api/v1', publicWebsiteRouter);
  app.use('/api/v1', mlProxyRouter);

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    logger.error({ err }, 'Unhandled backend error');
    res.status(500).json({ error: err.message || 'Internal server error' });
  });

  return app;
}

const app = createApp();

async function bootstrap() {
  if (env.productionConfigErrors.length > 0) {
    throw new Error(`Production backend configuration is incomplete: ${env.productionConfigErrors.join(', ')}`);
  }
  await connectDatabase();
  await seedDatabaseIfEmpty(false);
  startSimulationLoop();

  app.listen(env.port, () => {
    logger.info(`Bharat Airlines Command Center Backend listening on http://localhost:${env.port}`);
  });
}

if (process.env.NODE_ENV !== 'test' && !env.isServerless) {
  bootstrap().catch((err) => {
    logger.error({ err }, 'Failed to start Bharat Airlines backend');
    process.exit(1);
  });
}

export default app;
