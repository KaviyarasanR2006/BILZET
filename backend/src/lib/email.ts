import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let transporter: nodemailer.Transporter | null = null;
let lastTransportSignature = '';

function getTransporter(): nodemailer.Transporter | null {
  if (!env.SMTP_HOST) return null;
  const sig = `${env.SMTP_HOST}:${env.SMTP_PORT}:${env.SMTP_SECURE}:${env.SMTP_USER}:${env.SMTP_PASSWORD ? '1' : '0'}`;
  if (!transporter || sig !== lastTransportSignature) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER
        ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD }
        : undefined,
      connectionTimeout: 12000,
      greetingTimeout: 12000,
      socketTimeout: 15000,
    });
    lastTransportSignature = sig;
  }
  return transporter;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildInvoiceEmailHtml(params: {
  businessName: string;
  customerName: string;
  invoiceNumber: string;
  date: string;
  grandTotal: string;
  paymentStatus: string;
  bodyText: string;
  paymentInstructions?: string;
}): string {
  const safeBody = escapeHtml(params.bodyText).replace(/\n/g, '<br/>');
  return `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#f4f6fa;font-family:Inter,Segoe UI,Arial,sans-serif;color:#0f172a;">
    <table width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
      <tr>
        <td style="background:linear-gradient(135deg,#0d9488,#0f766e);padding:24px 28px;color:#ffffff;">
          <div style="font-size:20px;font-weight:800;letter-spacing:-0.02em;">${escapeHtml(params.businessName)}</div>
          <div style="font-size:12px;opacity:0.88;margin-top:4px;">Official Tax Invoice • Powered by BILZET</div>
        </td>
      </tr>
      <tr>
        <td style="padding:26px 28px;">
          <p style="font-size:14px;line-height:1.6;margin:0 0 18px 0;color:#334155;">${safeBody}</p>
          <table width="100%" cellpadding="0" cellspacing="0" style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;">
            <tr>
              <td style="padding:6px 10px;font-size:12px;color:#64748b;">Invoice Number</td>
              <td style="padding:6px 10px;font-size:13px;font-weight:700;text-align:right;color:#0f172a;">${escapeHtml(params.invoiceNumber)}</td>
            </tr>
            <tr>
              <td style="padding:6px 10px;font-size:12px;color:#64748b;">Invoice Date</td>
              <td style="padding:6px 10px;font-size:13px;font-weight:600;text-align:right;color:#0f172a;">${escapeHtml(params.date)}</td>
            </tr>
            <tr>
              <td style="padding:6px 10px;font-size:12px;color:#64748b;">Customer</td>
              <td style="padding:6px 10px;font-size:13px;font-weight:600;text-align:right;color:#0f172a;">${escapeHtml(params.customerName)}</td>
            </tr>
            <tr>
              <td style="padding:6px 10px;font-size:12px;color:#64748b;">Payment Status</td>
              <td style="padding:6px 10px;font-size:12px;font-weight:700;text-align:right;color:#0f766e;">${escapeHtml(params.paymentStatus)}</td>
            </tr>
            <tr>
              <td style="padding:10px 10px 4px;font-size:14px;font-weight:700;border-top:1px solid #cbd5e1;color:#0f172a;">Total Amount</td>
              <td style="padding:10px 10px 4px;font-size:18px;font-weight:800;border-top:1px solid #cbd5e1;text-align:right;color:#0d9488;">${escapeHtml(params.grandTotal)}</td>
            </tr>
          </table>
          ${params.paymentInstructions ? `<div style="margin-top:16px;padding:12px 14px;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;font-size:12px;color:#78350f;"><strong>Payment Instructions:</strong><br/>${escapeHtml(params.paymentInstructions)}</div>` : ''}
          <p style="font-size:12px;color:#64748b;margin:18px 0 0 0;">Your PDF invoice is attached to this email.</p>
        </td>
      </tr>
      <tr>
        <td style="background:#f8fafc;border-top:1px solid #e2e8f0;padding:14px 28px;font-size:11px;color:#94a3b8;text-align:center;">
          Thank you for your business! • Sent securely via BILZET
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

export async function sendEmail(options: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachment[];
}): Promise<{ delivered: boolean; mode: 'smtp' | 'mailpit' | 'dev_console' | 'unconfigured' | 'error'; error?: string }> {
  const tx = getTransporter();
  if (tx) {
    try {
      await tx.sendMail({
        from: env.SMTP_FROM,
        to: options.to,
        subject: options.subject,
        text: options.text,
        html: options.html,
        attachments: options.attachments,
      });
      return { delivered: true, mode: env.SMTP_IS_LOCAL_CAPTURE ? 'mailpit' : 'smtp' };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SMTP delivery failed';
      logger.error({ to: options.to, subject: options.subject, err: msg }, 'SMTP sendMail failed');
      return { delivered: false, mode: 'error', error: msg };
    }
  }

  if (!env.IS_PROD && env.DEV_OTP_CONSOLE) {
    logger.info({ to: options.to, subject: options.subject }, '[DEV EMAIL OUTPUT — OTP logged only in non-prod dev mode]');
    console.log(`\n[DEV EMAIL] To: ${options.to} | Subject: ${options.subject}\n${options.text}\n`);
    return { delivered: true, mode: 'dev_console' };
  }

  logger.warn({ to: options.to, subject: options.subject }, 'SMTP is not configured; email not dispatched.');
  return { delivered: false, mode: 'unconfigured', error: 'SMTP server is not configured.' };
}
