import crypto from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { getFiscalYearCode } from './branch.js';

/**
 * Race-free sequential invoice/document number generator inside PostgreSQL transactions.
 */
export async function nextDocumentNumber(
  tx: Prisma.TransactionClient,
  branchId: string,
  branchCode: string,
  prefix: string,
  padWidth = 5
): Promise<string> {
  const fy = getFiscalYearCode();
  const safePrefix = prefix.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 8) || 'INV';
  const id = crypto.randomUUID();

  const rows = await tx.$queryRaw<Array<{ lastNumber: number }>>`
    INSERT INTO "InvoiceSequence" ("id", "branchId", "prefix", "fiscalYear", "lastNumber")
    VALUES (${id}, ${branchId}, ${safePrefix}, ${fy}, 1)
    ON CONFLICT ("branchId", "prefix", "fiscalYear")
    DO UPDATE SET "lastNumber" = "InvoiceSequence"."lastNumber" + 1
    RETURNING "lastNumber"
  `;

  const seq = rows[0].lastNumber;
  return `${safePrefix}-${branchCode}-${fy}-${String(seq).padStart(padWidth, '0')}`;
}
