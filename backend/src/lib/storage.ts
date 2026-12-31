import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { env } from '../config/env.js';

const INVOICES_DIR = path.resolve(env.STORAGE_ABS_DIR, 'invoices');

export function ensureInvoiceStorageDir(): string {
  if (!fs.existsSync(INVOICES_DIR)) {
    fs.mkdirSync(INVOICES_DIR, { recursive: true });
  }
  return INVOICES_DIR;
}

/** Securely stores generated invoice PDF outside public /uploads directory. */
export function saveInvoicePdfSecurely(invoiceId: string, invoiceNumber: string, pdfBuffer: Buffer): string {
  const dir = ensureInvoiceStorageDir();
  const safeName = `${invoiceId}-${invoiceNumber.replace(/[^A-Za-z0-9\-_]/g, '_')}.pdf`;
  const fullPath = path.resolve(dir, safeName);
  fs.writeFileSync(fullPath, pdfBuffer);
  return safeName;
}

export function readStoredInvoicePdf(storedName?: string | null): Buffer | null {
  if (!storedName) return null;
  const dir = ensureInvoiceStorageDir();
  const safe = path.basename(storedName);
  const full = path.resolve(dir, safe);
  if (!full.startsWith(dir) || !fs.existsSync(full)) return null;
  return fs.readFileSync(full);
}

/** Creates an HMAC-signed short-lived download token (default 15 minutes) for WhatsApp Business API fetch. */
export function createSignedInvoiceToken(invoiceId: string, ttlSeconds = 900): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${invoiceId}.${exp}`;
  const sig = crypto.createHmac('sha256', env.SESSION_SECRET).update(payload).digest('base64url');
  return `${Buffer.from(payload).toString('base64url')}.${sig}`;
}

export function verifySignedInvoiceToken(token: string): string | null {
  try {
    const [b64, sig] = token.split('.');
    if (!b64 || !sig) return null;
    const payload = Buffer.from(b64, 'base64url').toString('utf8');
    const expected = crypto.createHmac('sha256', env.SESSION_SECRET).update(payload).digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const [invoiceId, expStr] = payload.split('.');
    if (!invoiceId || !expStr || Number(expStr) < Math.floor(Date.now() / 1000)) return null;
    return invoiceId;
  } catch {
    return null;
  }
}
