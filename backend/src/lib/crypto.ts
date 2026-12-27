import crypto from 'node:crypto';
import { env } from '../config/env.js';

export function generateOtpCode(): string {
  // Cryptographically strong 6-digit code
  return String(crypto.randomInt(100000, 1000000));
}

export function hashOtp(email: string, code: string): string {
  return crypto
    .createHmac('sha256', env.OTP_SECRET)
    .update(`${email.trim().toLowerCase()}::${code.trim()}`)
    .digest('hex');
}

export function verifyOtpHash(email: string, code: string, expectedHash: string): boolean {
  const actual = Buffer.from(hashOtp(email, code), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(token: string): string {
  return crypto
    .createHmac('sha256', env.SESSION_SECRET)
    .update(token)
    .digest('hex');
}

/** Safe mustache-style placeholder replacement. No code execution possible. */
export function renderTemplate(template: string, variables: Record<string, string | number | null | undefined>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = variables[key];
    return val === null || val === undefined ? '' : String(val);
  });
}

export function sanitizeCsvCell(val: unknown): string {
  const str = val === null || val === undefined ? '' : String(val);
  // Prevent CSV formula injection in Excel
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}
