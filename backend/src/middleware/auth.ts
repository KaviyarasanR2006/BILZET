import type { Request, Response, NextFunction } from 'express';
import { prisma } from '../lib/prisma.js';
import { hashSessionToken } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { recordLoginActivity } from '../lib/audit.js';
import { getTenantEntitlements } from '../lib/entitlements.js';
import type { FeatureKey } from '../config/plans.js';

export const SESSION_COOKIE_NAME = 'rpos_session';

export interface AuthContext {
  sessionId: string;
  userId: string;
  tenantId: string | null;
  email: string;
  name: string;
  roleKey: string;
  roleName: string;
  branchId: string | null;
  activeBranchId: string | null;
  preferredLocale: 'en' | 'ta';
  permissions: Set<string>;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
    const authHeader = req.get('authorization');
    const bearer = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
    const rawToken = cookieToken || bearer;

    if (!rawToken) {
      throw new AppError(401, 'Authentication required. Please sign in.', 'UNAUTHORIZED');
    }

    const tokenHash = hashSessionToken(rawToken);
    const session = await prisma.session.findUnique({
      where: { tokenHash },
      include: {
        user: {
          include: {
            tenant: { select: { id: true, isActive: true } },
            role: {
              include: {
                permissions: {
                  include: { permission: true },
                },
              },
            },
          },
        },
      },
    });

    if (!session || session.revokedAt || session.expiresAt <= new Date()) {
      throw new AppError(401, 'Session expired or revoked. Please sign in again.', 'SESSION_EXPIRED');
    }

    if (!session.user.isActive || !session.user.role.isActive) {
      throw new AppError(403, 'Your account or role has been deactivated.', 'ACCOUNT_DISABLED');
    }
    if (session.user.tenant && !session.user.tenant.isActive && session.user.role.key !== 'SUPER_ADMIN') {
      throw new AppError(403, 'Your business account has been suspended by the platform administrator.', 'TENANT_SUSPENDED');
    }

    const permSet = new Set(session.user.role.permissions.map((rp) => rp.permission.key));

    // Update lastSeen asynchronously without blocking response
    if (Date.now() - session.lastSeenAt.getTime() > 60_000) {
      prisma.session
        .update({ where: { id: session.id }, data: { lastSeenAt: new Date() } })
        .catch(() => {});
    }

    req.auth = {
      sessionId: session.id,
      userId: session.user.id,
      tenantId: session.user.tenantId,
      email: session.user.email,
      name: session.user.name,
      roleKey: session.user.role.key,
      roleName: session.user.role.name,
      branchId: session.user.branchId,
      activeBranchId: session.activeBranchId ?? session.user.branchId,
      preferredLocale: session.user.preferredLocale,
      permissions: permSet,
    };

    next();
  } catch (err) {
    next(err);
  }
}

export function requirePermission(permission: string) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) {
      next(new AppError(401, 'Authentication required.', 'UNAUTHORIZED'));
      return;
    }
    if (req.auth.roleKey === 'SUPER_ADMIN' || req.auth.permissions.has(permission)) {
      next();
      return;
    }
    recordLoginActivity({
      req,
      userId: req.auth.userId,
      email: req.auth.email,
      event: 'ACCESS_DENIED',
      metadata: { requiredPermission: permission, path: req.originalUrl },
    });
    next(new AppError(403, `Permission denied: requires "${permission}".`, 'FORBIDDEN'));
  };
}

export function requireAnyPermission(...permissions: string[]) {
  return (req: Request, _res: Response, next: NextFunction) => {
    if (!req.auth) {
      next(new AppError(401, 'Authentication required.', 'UNAUTHORIZED'));
      return;
    }
    if (req.auth.roleKey === 'SUPER_ADMIN' || permissions.some((p) => req.auth!.permissions.has(p))) {
      next();
      return;
    }
    next(new AppError(403, 'You do not have permission to perform this action.', 'FORBIDDEN'));
  };
}

/**
 * Enforces SaaS subscription feature entitlements on the backend.
 * Platform Super Admins bypass tenant feature gating; all tenant accounts
 * are checked dynamically (including automatic 30-day trial expiry downgrade).
 */
export function requireFeature(feature: FeatureKey) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    try {
      if (!req.auth) {
        next(new AppError(401, 'Authentication required.', 'UNAUTHORIZED'));
        return;
      }
      if (req.auth.roleKey === 'SUPER_ADMIN' && !req.auth.tenantId) {
        next();
        return;
      }
      if (!req.auth.tenantId) {
        next();
        return;
      }
      const ent = await getTenantEntitlements(req.auth.tenantId);
      if (!ent.features[feature]) {
        next(
          new AppError(
            402,
            `This feature (${feature}) requires an upgraded subscription plan. Your current effective plan is ${ent.effectivePlanName}.`,
            'FEATURE_LOCKED',
            { feature, effectivePlan: ent.effectivePlanCode, isTrialing: ent.isTrialing }
          )
        );
        return;
      }
      next();
    } catch (err) {
      next(err);
    }
  };
}

export function requirePlatformSuperAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.auth) {
    next(new AppError(401, 'Authentication required.', 'UNAUTHORIZED'));
    return;
  }
  if (req.auth.roleKey === 'SUPER_ADMIN' || req.auth.permissions.has('saas.manage')) {
    next();
    return;
  }
  next(new AppError(403, 'Platform Super Admin access required.', 'FORBIDDEN'));
}
