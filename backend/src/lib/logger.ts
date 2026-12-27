import pino from 'pino';
import { env } from '../config/env.js';

export const logger = pino({
  level: env.IS_TEST ? 'silent' : env.IS_PROD ? 'info' : 'debug',
  redact: {
    paths: ['req.headers.cookie', 'req.headers.authorization', 'otp', 'token', 'SMTP_PASS'],
    censor: '[REDACTED]',
  },
});
