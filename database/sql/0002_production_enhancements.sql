-- BILZET-POS Production Enhancements (Additive, Zero Data Loss)
-- Safe to run multiple times on PostgreSQL 16+

ALTER TYPE "LoginEventType" ADD VALUE IF NOT EXISTS 'PASSWORD_LOGIN_SUCCESS';
ALTER TYPE "LoginEventType" ADD VALUE IF NOT EXISTS 'PASSWORD_LOGIN_FAILED';
ALTER TYPE "LoginEventType" ADD VALUE IF NOT EXISTS 'PASSWORD_CHANGED';

ALTER TABLE "User"
  ADD COLUMN IF NOT EXISTS "passwordHash" TEXT,
  ADD COLUMN IF NOT EXISTS "mustChangePassword" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "passwordChangedAt" TIMESTAMP(3);

ALTER TABLE "Tenant"
  ADD COLUMN IF NOT EXISTS "trialUsed" BOOLEAN NOT NULL DEFAULT false;

-- Mark any existing tenant that already started a trial as trialUsed = true
UPDATE "Tenant" SET "trialUsed" = true WHERE "trialStartsAt" IS NOT NULL;

ALTER TABLE "Branch"
  ADD COLUMN IF NOT EXISTS "logoUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "signatureUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "sealUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "invoicePrefix" TEXT,
  ADD COLUMN IF NOT EXISTS "invoiceFooter" TEXT,
  ADD COLUMN IF NOT EXISTS "invoiceTerms" TEXT,
  ADD COLUMN IF NOT EXISTS "invoiceTemplateStyle" TEXT DEFAULT 'CLASSIC';

CREATE TABLE IF NOT EXISTS "WhatsAppConfig" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT,
  "branchId" TEXT NOT NULL UNIQUE REFERENCES "Branch"("id") ON DELETE CASCADE,
  "isEnabled" BOOLEAN NOT NULL DEFAULT false,
  "autoSendInvoice" BOOLEAN NOT NULL DEFAULT false,
  "businessPhoneNumberId" TEXT NOT NULL DEFAULT '',
  "invoiceTemplateName" TEXT NOT NULL DEFAULT 'invoice_pdf_share',
  "invoiceMessageTemplate" TEXT NOT NULL DEFAULT 'Hello {{customerName}}, thank you for shopping at {{businessName}}! Invoice {{invoiceNumber}} dated {{date}} for {{grandTotal}} ({{paymentStatus}}).',
  "countryCode" TEXT NOT NULL DEFAULT '91',
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "WhatsAppConfig_tenantId_idx" ON "WhatsAppConfig"("tenantId");

CREATE TABLE IF NOT EXISTS "WhatsAppMessageLog" (
  "id" TEXT PRIMARY KEY,
  "tenantId" TEXT,
  "branchId" TEXT NOT NULL,
  "invoiceId" TEXT,
  "recipientPhone" TEXT NOT NULL,
  "templateName" TEXT NOT NULL DEFAULT '',
  "messageBody" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'QUEUED',
  "providerMessageId" TEXT,
  "errorMessage" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "sentById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "WhatsAppMessageLog_branchId_createdAt_idx" ON "WhatsAppMessageLog"("branchId", "createdAt");
CREATE INDEX IF NOT EXISTS "WhatsAppMessageLog_invoiceId_createdAt_idx" ON "WhatsAppMessageLog"("invoiceId", "createdAt");
CREATE INDEX IF NOT EXISTS "WhatsAppMessageLog_status_idx" ON "WhatsAppMessageLog"("status");
