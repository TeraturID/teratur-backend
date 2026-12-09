import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeStaff } from '../../middleware/authorize.js';
import { dashboardService } from './dashboard.service.js';
import { dashboardQuerySchema } from './dashboard.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const dashboardRouter = new Hono<AppEnv>();
dashboardRouter.use('*', authenticate);

dashboardRouter.get('/', authorizeStaff(['manager', 'cashier']), async (c) => {
  const query = dashboardQuerySchema.parse(c.req.query());
  const ctx = c.get('ctx')!;
  const outletId = query.outletId || ctx.activeOutletId;

  const result = await dashboardService.getDashboardData(
    ctx.organizationId,
    outletId,
    query,
    ctx.planCode
  );

  return c.json({ data: result, requestId: c.get('requestId') });
});
