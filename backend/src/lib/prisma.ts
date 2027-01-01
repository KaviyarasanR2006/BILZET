import { PrismaClient } from '@prisma/client';
import { env } from '../config/env.js';

declare global {
  // eslint-disable-next-line no-var
  var __retailposPrisma: PrismaClient | undefined;
}

export const prisma =
  globalThis.__retailposPrisma ??
  new PrismaClient({
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

// Reuse singleton across warm serverless invocations (e.g., Vercel + Neon PostgreSQL)
globalThis.__retailposPrisma = prisma;
