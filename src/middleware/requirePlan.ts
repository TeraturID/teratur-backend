import type { MiddlewareHandler } from 'hono';
import { HttpError } from './errorHandler.js';
import type { PlanCode } from '../db/schema/enums.js';
import type { AppEnv } from '../types/hono.js';

const PLAN_LEVELS: Record<PlanCode, number> = {
  free_trial: 0,
  starter: 0,
  growth: 1,
  pro: 2,
  business: 3,
};

export const requirePlan = (minPlan: PlanCode): MiddlewareHandler<AppEnv> => {
  return async (c, next) => {
    const ctx = c.get('ctx');
    if (!ctx) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Otentikasi dibutuhkan');
    }

    const currentLevel = PLAN_LEVELS[ctx.planCode] ?? 0;
    const requiredLevel = PLAN_LEVELS[minPlan] ?? 0;

    if (currentLevel < requiredLevel) {
      throw new HttpError(403, 'PLAN_REQUIRED', `Fitur ini membutuhkan paket minimal ${minPlan}`, {
        currentPlan: ctx.planCode,
        requiredPlan: minPlan,
      });
    }

    if (ctx.planStatus === 'expired') {
      throw new HttpError(403, 'PLAN_REQUIRED', 'Masa berlangganan anda telah berakhir', {
        currentPlan: ctx.planCode,
        status: ctx.planStatus,
      });
    }

    await next();
  };
};
