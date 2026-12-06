import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createAuthRouter } from './routes/auth.routes.js';
import { createMonoRouter } from './routes/mono.routes.js';
import { createTransactionsRouter } from './routes/transactions.routes.js';
import { createBudgetsRouter } from './routes/budgets.routes.js';

const DEFAULT_CORS_ORIGINS = [
  'http://localhost:5173',
  'https://localhost',
  'capacitor://localhost',
];

function getAllowedOrigins() {
  if (!process.env.CORS_ORIGINS) {
    return DEFAULT_CORS_ORIGINS;
  }
  return process.env.CORS_ORIGINS.split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

/**
 * Builds the configured Express application. Accepts optional dependency overrides for tests.
 */
export function createApp({ dbPool, fetchFn, categorizer } = {}) {
  const app = express();

  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(
    cors({
      origin: getAllowedOrigins(),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '1mb' }));

  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 25,
    standardHeaders: true,
    legacyHeaders: false,
  });

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));
  app.use('/api/auth', authLimiter, createAuthRouter({ dbPool }));
  app.use('/api/mono', createMonoRouter({ dbPool, fetchFn, categorizer }));
  app.use('/api/transactions', createTransactionsRouter({ dbPool }));
  app.use('/api/budgets', createBudgetsRouter({ dbPool }));

  return app;
}
