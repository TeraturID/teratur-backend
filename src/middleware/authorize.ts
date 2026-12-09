import type { MiddlewareHandler } from 'hono';
import { HttpError } from './errorHandler.js';
import type { AppEnv } from '../types/hono.js';

export const authorize = (...allowedRoles: Array<'owner' | 'admin' | 'staff'>): MiddlewareHandler<AppEnv> => {
  return async (c, next) => {
    const ctx = c.get('ctx');
    if (!ctx) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Otentikasi dibutuhkan');
    }

    if (!allowedRoles.includes(ctx.orgRole)) {
      throw new HttpError(403, 'FORBIDDEN', 'Anda tidak memiliki akses untuk tindakan ini');
    }

    await next();
  };
};

export const authorizeStaff = (
  allowedStaffRoles: Array<'manager' | 'cashier' | 'barista' | 'kitchen' | 'helper'>,
  options?: { allowOwnerAdmin?: boolean }
): MiddlewareHandler<AppEnv> => {
  const allowOwnerAdmin = options?.allowOwnerAdmin ?? true;
  return async (c, next) => {
    const ctx = c.get('ctx');
    if (!ctx) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Otentikasi dibutuhkan');
    }

    if (allowOwnerAdmin && (ctx.orgRole === 'owner' || ctx.orgRole === 'admin')) {
      await next();
      return;
    }

    if (ctx.orgRole === 'staff' && ctx.staffRole && allowedStaffRoles.includes(ctx.staffRole as any)) {
      await next();
      return;
    }

    throw new HttpError(403, 'FORBIDDEN', 'Peran staf Anda tidak memiliki izin untuk tindakan ini');
  };
};
