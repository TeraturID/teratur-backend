import type { MiddlewareHandler } from 'hono';
import { HttpError } from './errorHandler.js';
import type { AppEnv } from '../types/hono.js';

export const requireOutlet: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (!c.get('ctx')?.activeOutletId) {
    throw new HttpError(
      400,
      'OUTLET_REQUIRED',
      'Outlet aktif harus ditentukan melalui header X-Outlet-Id'
    );
  }
  await next();
};
