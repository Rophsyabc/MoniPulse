import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createAuthRouter } from './routes/auth.routes.js';
import { createMonoRouter } from './routes/mono.routes.js';
import { createTransactionsRouter } from './routes/transactions.routes.js';
import { createBudgetsRouter } from './routes/budgets.routes.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '../public');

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
export function createApp({
  dbPool,
  fetchFn,
  categorizer,
  staticDir = DEFAULT_PUBLIC_DIR,
} = {}) {
  const app = express();

  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", 'https://connect.withmono.com', 'https://connect.mono.co'],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'https://*.mono.co'],
          frameSrc: ["'self'", 'https://connect.mono.co', 'https://*.mono.co'],
          connectSrc: [
            "'self'",
            'https://api.withmono.com',
            'https://connect.mono.co',
            'https://*.mono.co',
          ],
        },
      },
    })
  );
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
  app.get('/api/config', (_req, res) =>
    res.json({
      monoPublicKey:
        process.env.VITE_MONO_PUBLIC_KEY || process.env.MONO_PUBLIC_KEY || '',
    })
  );

  app.use('/api/auth', authLimiter, createAuthRouter({ dbPool }));
  app.use('/api/mono', createMonoRouter({ dbPool, fetchFn, categorizer }));
  app.use('/api/transactions', createTransactionsRouter({ dbPool }));
  app.use('/api/budgets', createBudgetsRouter({ dbPool }));

  app.use('/api', (_req, res) => res.status(404).json({ error: 'API route not found' }));

  const hasBuiltFrontend =
    staticDir && fs.existsSync(path.join(staticDir, 'index.html'));

  if (hasBuiltFrontend) {
    app.use(express.static(staticDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) =>
      res.json({ name: 'NairaExpense API', status: 'ok', health: '/health' })
    );
  }

  return app;
}
