import type { Request } from 'express';
import { LoginEventType, Prisma } from '@prisma/client';
import { prisma } from './prisma.js';
import { logger } from './logger.js';

export async function recordAudit(params: {
  req?: Request;
  tenantId?: string | null;
  branchId?: string | null;
  userId?: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before?: unknown;
  after?: unknown;
}) {
  try {
    await prisma.auditLog.create({
      data: {
        tenantId: params.tenantId ?? params.req?.auth?.tenantId ?? null,
        branchId: params.branchId ?? null,
        userId: params.userId ?? null,
        action: params.action,
        entityType: params.entityType,
        entityId: params.entityId,
        before: params.before !== undefined ? (params.before as Prisma.InputJsonValue) : Prisma.JsonNull,
        after: params.after !== undefined ? (params.after as Prisma.InputJsonValue) : Prisma.JsonNull,
        ipAddress: params.req?.ip ?? null,
        userAgent: params.req?.get('user-agent')?.slice(0, 300) ?? null,
      },
    });
  } catch (err) {
    logger.error({ err, action: params.action }, 'Failed to write audit log');
  }
}

export async function recordLoginActivity(params: {
  req?: Request;
  userId?: string | null;
  email: string;
  event: LoginEventType;
  metadata?: Record<string, unknown>;
}) {
  try {
    await prisma.loginActivity.create({
      data: {
        userId: params.userId ?? null,
        email: params.email.toLowerCase(),
        event: params.event,
        ipAddress: params.req?.ip ?? null,
        userAgent: params.req?.get('user-agent')?.slice(0, 300) ?? null,
        metadata: params.metadata ? (params.metadata as Prisma.InputJsonValue) : Prisma.JsonNull,
      },
    });
  } catch (err) {
    logger.error({ err, event: params.event }, 'Failed to write login activity');
  }
}
