import type { Request } from 'express';
import { AppError } from './errors.js';

export function buildStockKey(branchId: string, productId: string, variantId?: string | null): string {
  return `${branchId}::${productId}::${variantId ?? 'BASE'}`;
}

export function getFiscalYearCode(date = new Date()): string {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  // Indian financial year: Apr-Mar
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  return `${String(startYear).slice(-2)}${String(endYear).slice(-2)}`;
}

/**
 * Enforces strict branch-level data isolation.
 * Users without `admin.all_branches` are locked to their assigned branch.
 */
export function resolveBranchId(req: Request, requestedBranchId?: string | null): string {
  const user = req.auth!;
  const hasAllBranches = user.permissions.has('admin.all_branches');

  if (!hasAllBranches) {
    if (!user.branchId) {
      throw new AppError(403, 'No branch is assigned to your account.', 'BRANCH_UNASSIGNED');
    }
    if (requestedBranchId && requestedBranchId !== user.branchId) {
      throw new AppError(403, 'Access denied for another branch.', 'BRANCH_ISOLATION_DENIED');
    }
    return user.branchId;
  }

  const target = requestedBranchId || user.activeBranchId || user.branchId;
  if (!target) {
    throw new AppError(400, 'Please select an active branch for this operation.', 'BRANCH_REQUIRED');
  }
  return target;
}

/** Returns branchId filter or undefined (for Super Admin viewing all branches). */
export function resolveOptionalBranchFilter(req: Request, requestedBranchId?: string | null): string | undefined {
  const user = req.auth!;
  const hasAllBranches = user.permissions.has('admin.all_branches');

  if (!hasAllBranches) {
    if (!user.branchId) {
      throw new AppError(403, 'No branch is assigned to your account.', 'BRANCH_UNASSIGNED');
    }
    if (requestedBranchId && requestedBranchId !== user.branchId && requestedBranchId !== 'ALL') {
      throw new AppError(403, 'Access denied for another branch.', 'BRANCH_ISOLATION_DENIED');
    }
    return user.branchId;
  }

  if (requestedBranchId === 'ALL') return undefined;
  return requestedBranchId || user.activeBranchId || undefined;
}
