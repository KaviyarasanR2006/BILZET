import dotenv from 'dotenv';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import crypto from 'node:crypto';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });
dotenv.config({ path: path.resolve(process.cwd(), '../.env') });

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  HOST: z.string().default('0.0.0.0'),
  APP_ORIGIN: z.string().default('http://localhost:5173'),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  SESSION_SECRET: z.string().min(32).optional(),
  OTP_SECRET: z.string().min(32).optional(),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  OTP_TTL_MINUTES: z.coerce.number().int().min(1).max(30).default(5),
  OTP_RESEND_COOLDOWN_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
  OTP_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(5),
  COOKIE_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  DEV_OTP_CONSOLE: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASS: z.string().optional().default(''),
  SMTP_PASSWORD: z.string().optional().default(''),
  SMTP_FROM_EMAIL: z.string().optional().default(''),
  SMTP_FROM_NAME: z.string().optional().default('BILZET'),
  SMTP_FROM: z.string().optional().default(''),
  UPLOAD_DIR: z.string().default('./uploads'),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(25).default(5),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().min(1000).default(15 * 60 * 1000),
  RATE_LIMIT_MAX: z.coerce.number().int().min(10).default(600),
  OTP_RATE_LIMIT_MAX: z.coerce.number().int().min(3).default(15),
  WHATSAPP_ENABLED: z
    .string()
    .optional()
    .transform((v) => v === 'true' || v === '1'),
  WHATSAPP_COUNTRY_CODE: z.string().default('91'),
  WHATSAPP_API_URL: z.string().optional().default('https://graph.facebook.com/v20.0'),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional().default(''),
  WHATSAPP_ACCESS_TOKEN: z.string().optional().default(''),
  WHATSAPP_PROVIDER_URL: z.string().optional().default(''),
  WHATSAPP_PROVIDER_TOKEN: z.string().optional().default(''),
  GOOGLE_CLIENT_ID: z.string().optional().default(''),
  GOOGLE_CLIENT_SECRET: z.string().optional().default(''),
  GOOGLE_REDIRECT_URI: z.string().optional().default(''),
  GOOGLE_CALLBACK_URL: z.string().optional().default(''),
  SUPER_ADMIN_EMAIL: z.string().optional().default(''),
  SOFTWARE_VERSION: z.string().optional().default('2.0.0'),
  STORAGE_DIR: z.string().optional().default('./storage'),
  RAZORPAY_KEY_ID: z.string().optional().default(''),
  RAZORPAY_KEY_SECRET: z.string().optional().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional().default(''),
});

const parsed = EnvSchema.safeParse({
  ...process.env,
  DATABASE_URL:
    process.env.DATABASE_URL ??
    (process.env.NODE_ENV === 'test'
      ? 'postgresql://test:test@localhost:5432/retailpos_test'
      : undefined),
});

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const raw = parsed.data;

if (raw.NODE_ENV === 'production') {
  if (!raw.SESSION_SECRET || !raw.OTP_SECRET) {
    console.error('SESSION_SECRET and OTP_SECRET (min 32 chars) are required in production.');
    process.exit(1);
  }
  if (raw.DEV_OTP_CONSOLE) {
    console.error('DEV_OTP_CONSOLE must be false in production.');
    process.exit(1);
  }
}

// Ephemeral fallback ONLY for development/test when secrets are omitted
const ephemeralSessionSecret = crypto.randomBytes(32).toString('hex');
const ephemeralOtpSecret = crypto.randomBytes(32).toString('hex');

const resolvedSmtpPassword = raw.SMTP_PASSWORD || raw.SMTP_PASS || '';
const resolvedFromEmail = raw.SMTP_FROM_EMAIL || raw.SMTP_USER || 'noreply@bilzet.local';
const resolvedSmtpFrom =
  raw.SMTP_FROM || `"${raw.SMTP_FROM_NAME || 'BILZET'}" <${resolvedFromEmail}>`;
const baseOrigins = raw.APP_ORIGIN.split(',').map((s) => s.trim()).filter(Boolean);
const devOrigins = raw.NODE_ENV !== 'production' ? ['http://localhost:5173', 'http://127.0.0.1:5173'] : [];
const isVercel = Boolean(process.env.VERCEL);
const vercelOrigins = [
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '',
  process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
].filter(Boolean);

const resolvedGoogleRedirectUri =
  raw.GOOGLE_REDIRECT_URI ||
  raw.GOOGLE_CALLBACK_URL ||
  'http://localhost:4000/api/v1/auth/google/callback';
const googlePlaceholders = new Set(['your_client_id', 'your_client_secret', 'changeme', '']);

export const env = {
  ...raw,
  TRUST_PROXY: raw.TRUST_PROXY || isVercel,
  SMTP_PASS: resolvedSmtpPassword,
  SMTP_PASSWORD: resolvedSmtpPassword,
  SMTP_FROM_EMAIL: resolvedFromEmail,
  SMTP_FROM: resolvedSmtpFrom,
  SMTP_IS_LOCAL_CAPTURE: ['localhost', '127.0.0.1', 'mailpit', 'mailhog'].includes((raw.SMTP_HOST || '').toLowerCase()),
  SESSION_SECRET: raw.SESSION_SECRET ?? ephemeralSessionSecret,
  OTP_SECRET: raw.OTP_SECRET ?? ephemeralOtpSecret,
  ALLOWED_ORIGINS: Array.from(new Set([...baseOrigins, ...devOrigins, ...vercelOrigins])),
  MAX_UPLOAD_BYTES: raw.MAX_UPLOAD_MB * 1024 * 1024,
  UPLOAD_ABS_DIR:
    isVercel && raw.UPLOAD_DIR === './uploads'
      ? path.join(os.tmpdir(), 'bilzet-uploads')
      : path.resolve(process.cwd(), raw.UPLOAD_DIR),
  STORAGE_ABS_DIR:
    isVercel && raw.STORAGE_DIR === './storage'
      ? path.join(os.tmpdir(), 'bilzet-storage')
      : path.resolve(process.cwd(), raw.STORAGE_DIR),
  GOOGLE_REDIRECT_URI: resolvedGoogleRedirectUri,
  GOOGLE_OAUTH_CONFIGURED:
    !googlePlaceholders.has(raw.GOOGLE_CLIENT_ID.trim().toLowerCase()) &&
    !googlePlaceholders.has(raw.GOOGLE_CLIENT_SECRET.trim().toLowerCase()),
  IS_PROD: raw.NODE_ENV === 'production',
  IS_TEST: raw.NODE_ENV === 'test',
};
