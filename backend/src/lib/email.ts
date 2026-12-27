import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from './logger.js';

let transporter: nodemailer.Transporter | null = null;

function getTransporter(): nodemailer.Transporter | null {
  if (!env.SMTP_HOST) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER
        ? { user: env.SMTP_USER, pass: env.SMTP_PASS }
        : undefined,
    });
  }
  return transporter;
}

export interface EmailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export async function sendEmail(options: {
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: EmailAttachment[];
}): Promise<{ delivered: boolean; mode: 'smtp' | 'dev_console' | 'unconfigured' }> {
  const tx = getTransporter();
  if (tx) {
    await tx.sendMail({
      from: env.SMTP_FROM,
      to: options.to,
      subject: options.subject,
      text: options.text,
      html: options.html,
      attachments: options.attachments,
    });
    return { delivered: true, mode: 'smtp' };
  }

  if (!env.IS_PROD && env.DEV_OTP_CONSOLE) {
    logger.info({ to: options.to, subject: options.subject, body: options.text }, '[DEV EMAIL OUTPUT]');
    return { delivered: true, mode: 'dev_console' };
  }

  logger.warn({ to: options.to, subject: options.subject }, 'SMTP is not configured; email not dispatched.');
  return { delivered: false, mode: 'unconfigured' };
}
