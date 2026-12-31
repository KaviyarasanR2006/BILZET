import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import rateLimit from 'express-rate-limit';
import path from 'node:path';
import { env } from './config/env.js';
import { prisma } from './lib/prisma.js';
import { errorHandler } from './lib/errors.js';
import { authRouter } from './routes/auth.js';
import { adminRouter } from './routes/admin.js';
import { productsRouter } from './routes/products.js';
import { inventoryRouter } from './routes/inventory.js';
import { partiesRouter } from './routes/parties.js';
import { posRouter } from './routes/pos.js';
import { returnsRouter } from './routes/returns.js';
import { reportsRouter } from './routes/reports.js';
import { subscriptionsRouter } from './routes/subscriptions.js';
import { saasAdminRouter } from './routes/saasAdmin.js';
import { shopRouter } from './routes/shop.js';
import { whatsappRouter } from './routes/whatsapp.js';
import { dealersRouter } from './routes/dealers.js';
import { syncRouter } from './routes/sync.js';

export function createApp() {
  const app = express();

  if (env.TRUST_PROXY) {
    app.set('trust proxy', 1);
  }

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.ALLOWED_ORIGINS.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Origin not allowed by CORS'));
        }
      },
      credentials: true,
    })
  );

  app.use(compression());
  app.use(cookieParser());
  // Preserve raw body for Razorpay HMAC webhook signature verification
  app.use((req, res, next) => {
    if (req.originalUrl.startsWith('/api/v1/subscriptions/webhook')) return next();
    express.json({ limit: '2mb' })(req, res, next);
  });
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  app.use(
    '/api',
    rateLimit({
      windowMs: env.RATE_LIMIT_WINDOW_MS,
      max: env.RATE_LIMIT_MAX,
      standardHeaders: true,
      legacyHeaders: false,
      skip: () => env.IS_TEST,
    })
  );

  // Static uploaded images (served safely with nosniff)
  app.use(
    '/uploads',
    (_req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      next();
    },
    express.static(path.resolve(env.UPLOAD_ABS_DIR))
  );

  // Health & readiness probe
  app.get('/api/v1/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      res.json({ success: true, status: 'ok', database: 'connected', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ success: false, status: 'degraded', database: 'disconnected' });
    }
  });

  // API v1 routers
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/admin', adminRouter);
  app.use('/api/v1/products', productsRouter);
  app.use('/api/v1/inventory', inventoryRouter);
  app.use('/api/v1/parties', partiesRouter);
  app.use('/api/v1/pos', posRouter);
  app.use('/api/v1/returns', returnsRouter);
  app.use('/api/v1/reports', reportsRouter);
  app.use('/api/v1/subscriptions', subscriptionsRouter);
  app.use('/api/v1/saas-admin', saasAdminRouter);
  app.use('/api/v1/shop', shopRouter);
  app.use('/api/v1/whatsapp', whatsappRouter);
  app.use('/api/v1/dealers', dealersRouter);
  app.use('/api/v1/sync', syncRouter);

  app.use((_req, res) => {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'API endpoint not found.' } });
  });

  app.use(errorHandler);
  return app;
}
