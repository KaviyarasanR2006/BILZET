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

if (!env.IS_PROD) {
  globalThis.__retailposPrisma = prisma;
}
