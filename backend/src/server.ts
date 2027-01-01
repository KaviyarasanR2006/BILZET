import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './lib/logger.js';
import { prisma } from './lib/prisma.js';

const app = createApp();

// Export Express instance for Vercel serverless runtime
export default app;

// Bind HTTP listener for local development and traditional Node hosting only
if (!process.env.VERCEL) {
  const server = app.listen(env.PORT, env.HOST, () => {
    logger.info(
      { port: env.PORT, host: env.HOST, env: env.NODE_ENV, devOtpConsole: env.DEV_OTP_CONSOLE },
      'RetailPOS Enterprise API server listening'
    );
  });

  async function shutdown(signal: string) {
    logger.info({ signal }, 'Shutting down gracefully...');
    server.close(async () => {
      await prisma.$disconnect().catch(() => {});
      process.exit(0);
    });
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}
