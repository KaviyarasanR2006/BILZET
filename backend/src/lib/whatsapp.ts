import { env } from '../config/env.js';
import { prisma } from './prisma.js';
import { renderTemplate } from './crypto.js';

export function isWhatsAppApiConfigured(): boolean {
  return Boolean(
    env.WHATSAPP_ENABLED &&
      (env.WHATSAPP_PHONE_NUMBER_ID || env.WHATSAPP_PROVIDER_URL) &&
      (env.WHATSAPP_ACCESS_TOKEN || env.WHATSAPP_PROVIDER_TOKEN)
  );
}

export function normalizePhoneForWhatsApp(rawPhone: string, countryCode = env.WHATSAPP_COUNTRY_CODE): string {
  const digits = (rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.length === 10 ? `${countryCode}${digits}` : digits;
}

export function buildWhatsAppShareUrl(phone: string, message: string, countryCode = env.WHATSAPP_COUNTRY_CODE): string {
  const fullPhone = normalizePhoneForWhatsApp(phone, countryCode);
  return fullPhone
    ? `https://wa.me/${fullPhone}?text=${encodeURIComponent(message)}`
    : `https://wa.me/?text=${encodeURIComponent(message)}`;
}

async function dispatchToProvider(params: {
  phone: string;
  message: string;
  templateName: string;
  phoneNumberId?: string;
  pdfUrl?: string;
  filename?: string;
}): Promise<{ ok: boolean; status: string; providerMessageId?: string; error?: string }> {
  if (!isWhatsAppApiConfigured()) {
    return {
      ok: false,
      status: 'DISABLED_NO_CREDENTIALS',
      error: 'WhatsApp Business API sending is disabled until WHATSAPP_ENABLED=true and valid credentials are configured in backend/.env.',
    };
  }

  const endpoint = env.WHATSAPP_PROVIDER_URL
    ? env.WHATSAPP_PROVIDER_URL
    : `${env.WHATSAPP_API_URL.replace(/\/$/, '')}/${params.phoneNumberId || env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const token = env.WHATSAPP_ACCESS_TOKEN || env.WHATSAPP_PROVIDER_TOKEN;

  const msg = {
    messaging_product: 'whatsapp',
    to: params.phone,
    ...(params.pdfUrl
      ? {
          type: 'document',
          document: {
            link: params.pdfUrl,
            filename: params.filename || 'invoice.pdf',
            caption: params.message,
          },
        }
      : {
          type: 'text',
          text: { body: params.message },
        }),
  };

  try {
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(msg),
    });
    const json = (await resp.json().catch(() => ({}))) as any;
    if (!resp.ok) {
      return {
        ok: false,
        status: 'FAILED',
        error: json?.error?.message || `Provider returned HTTP ${resp.status}`,
      };
    }
    return {
      ok: true,
      status: 'SENT',
      providerMessageId: json?.messages?.[0]?.id ?? json?.id ?? undefined,
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 'FAILED',
      error: err?.message || 'Network error reaching WhatsApp API provider.',
    };
  }
}

export async function getOrInitWhatsAppConfig(branchId: string, tenantId?: string | null) {
  const existing = await prisma.whatsAppConfig.findUnique({ where: { branchId } });
  if (existing) return existing;
  return prisma.whatsAppConfig.create({
    data: {
      branchId,
      tenantId: tenantId ?? null,
      countryCode: env.WHATSAPP_COUNTRY_CODE || '91',
    },
  });
}

export async function sendWhatsAppInvoiceMessage(params: {
  branchId: string;
  tenantId?: string | null;
  invoiceId: string;
  recipientPhone: string;
  businessName: string;
  customerName: string;
  invoiceNumber: string;
  date: string;
  grandTotal: string;
  paymentStatus: string;
  customerOptIn?: boolean;
  pdfUrl?: string;
  attachmentPath?: string | null;
  sentById?: string | null;
}) {
  const cfg = await getOrInitWhatsAppConfig(params.branchId, params.tenantId);
  const fullPhone = normalizePhoneForWhatsApp(params.recipientPhone, cfg.countryCode);
  const messageBody = renderTemplate(cfg.invoiceMessageTemplate, {
    businessName: params.businessName,
    customerName: params.customerName,
    invoiceNumber: params.invoiceNumber,
    date: params.date,
    grandTotal: params.grandTotal,
    paymentStatus: params.paymentStatus,
  });

  if (!fullPhone) {
    throw new Error('Customer phone number is required for WhatsApp delivery.');
  }

  // Enforce customer opt-in / consent before automated business messaging
  if (cfg.requireCustomerConsent && params.customerOptIn === false) {
    const log = await prisma.whatsAppMessageLog.create({
      data: {
        tenantId: params.tenantId ?? null,
        branchId: params.branchId,
        invoiceId: params.invoiceId,
        recipientPhone: fullPhone,
        templateName: cfg.invoiceTemplateName,
        messageBody,
        attachmentPath: params.attachmentPath ?? null,
        status: 'NO_CONSENT',
        errorMessage: 'Customer has not opted in to WhatsApp messages.',
        attempts: 1,
        sentById: params.sentById ?? null,
      },
    });
    return { log, delivered: false, status: 'NO_CONSENT', error: 'Customer opt-in consent is required.', shareUrl: buildWhatsAppShareUrl(fullPhone, messageBody, cfg.countryCode) };
  }

  const result = await dispatchToProvider({
    phone: fullPhone,
    message: messageBody,
    templateName: cfg.invoiceTemplateName,
    phoneNumberId: cfg.businessPhoneNumberId || undefined,
    pdfUrl: params.pdfUrl,
    filename: `${params.invoiceNumber}.pdf`,
  });

  const log = await prisma.whatsAppMessageLog.create({
    data: {
      tenantId: params.tenantId ?? null,
      branchId: params.branchId,
      invoiceId: params.invoiceId,
      recipientPhone: fullPhone,
      templateName: cfg.invoiceTemplateName,
      messageBody,
      attachmentPath: params.attachmentPath ?? null,
      status: result.status,
      providerMessageId: result.providerMessageId ?? null,
      errorMessage: result.error ?? null,
      attempts: 1,
      sentById: params.sentById ?? null,
    },
  });

  return {
    log,
    delivered: result.ok,
    status: result.status,
    error: result.error,
    shareUrl: buildWhatsAppShareUrl(fullPhone, messageBody, cfg.countryCode),
  };
}

export async function retryWhatsAppMessage(logId: string, branchId: string) {
  const existing = await prisma.whatsAppMessageLog.findUnique({ where: { id: logId } });
  if (!existing || existing.branchId !== branchId) {
    return null;
  }
  const cfg = await getOrInitWhatsAppConfig(branchId, existing.tenantId);
  const result = await dispatchToProvider({
    phone: existing.recipientPhone,
    message: existing.messageBody,
    templateName: existing.templateName,
    phoneNumberId: cfg.businessPhoneNumberId || undefined,
  });

  const updated = await prisma.whatsAppMessageLog.update({
    where: { id: existing.id },
    data: {
      status: result.status,
      providerMessageId: result.providerMessageId ?? existing.providerMessageId,
      errorMessage: result.error ?? null,
      attempts: { increment: 1 },
    },
  });
  return { log: updated, delivered: result.ok, status: result.status, error: result.error };
}
