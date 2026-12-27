import { describe, it, expect } from 'vitest';
import {
  generateOtpCode,
  hashOtp,
  verifyOtpHash,
  generateSessionToken,
  hashSessionToken,
  renderTemplate,
  sanitizeCsvCell,
} from './crypto.js';
import { getFiscalYearCode, buildStockKey } from './branch.js';

describe('Security, OTP, Template & Branch Helpers', () => {
  it('generates 6-digit numeric OTP codes and verifies HMAC hash safely', () => {
    const otp = generateOtpCode();
    expect(otp).toMatch(/^\d{6}$/);
    const hash = hashOtp('Admin@Retail.Local', otp);
    expect(verifyOtpHash('admin@retail.local', otp, hash)).toBe(true);
    expect(verifyOtpHash('admin@retail.local', '000000', hash)).toBe(otp === '000000');
    expect(verifyOtpHash('other@retail.local', otp, hash)).toBe(false);
  });

  it('generates unique opaque session tokens and hashes them deterministically', () => {
    const t1 = generateSessionToken();
    const t2 = generateSessionToken();
    expect(t1).not.toBe(t2);
    expect(t1.length).toBeGreaterThanOrEqual(40);
    expect(hashSessionToken(t1)).toBe(hashSessionToken(t1));
    expect(hashSessionToken(t1)).not.toBe(hashSessionToken(t2));
  });

  it('interpolates safe placeholders without evaluating code expressions', () => {
    const out = renderTemplate('Hello {{name}}, total={{total}}, hack={{process.exit(1)}}', {
      name: 'Arun',
      total: 'Rs. 120',
    });
    expect(out).toBe('Hello Arun, total=Rs. 120, hack={{process.exit(1)}}');
  });

  it('neutralizes CSV formula injection payloads', () => {
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe("'=CMD|\"/C calc\"!A0");
    expect(sanitizeCsvCell('+123')).toBe("'+123");
    expect(sanitizeCsvCell('-50')).toBe("'-50");
    expect(sanitizeCsvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(sanitizeCsvCell('Regular Product')).toBe('Regular Product');
  });

  it('computes Indian fiscal year code and unique non-null stock keys', () => {
    expect(getFiscalYearCode(new Date('2026-12-26T00:00:00Z'))).toBe('2627');
    expect(getFiscalYearCode(new Date('2027-02-15T00:00:00Z'))).toBe('2627');
    expect(getFiscalYearCode(new Date('2027-04-01T00:00:00Z'))).toBe('2728');
    expect(buildStockKey('b1', 'p1', null)).toBe('b1::p1::BASE');
    expect(buildStockKey('b1', 'p1', 'v2')).toBe('b1::p1::v2');
  });
});
