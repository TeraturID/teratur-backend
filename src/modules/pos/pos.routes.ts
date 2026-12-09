import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeStaff } from '../../middleware/authorize.js';
import { requirePlan } from '../../middleware/requirePlan.js';
import { requireOutlet } from '../../middleware/requireOutlet.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { posService } from './pos.service.js';
import { posMenuQuerySchema, posSaleSchema } from './pos.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const posRouter = new Hono<AppEnv>();
posRouter.use('*', authenticate);
posRouter.use('*', requireOutlet);

posRouter.get('/menu', async (c) => {
  const query = posMenuQuerySchema.parse(c.req.query());
  const result = await posService.getMenu(c.get('ctx')!.organizationId, query);
  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

posRouter.get('/active-shift', async (c) => {
  const ctx = c.get('ctx')!;
  const result = await posService.getActiveShift(ctx.organizationId, ctx.activeOutletId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

posRouter.post(
  '/sales',
  requirePlan('starter'),
  authorizeStaff(['manager', 'cashier']),
  requireIdempotencyKey,
  async (c) => {
    const body = posSaleSchema.parse(await c.req.json());
    const result = await posService.createPosSale(c.get('ctx')!, body);
    return c.json({ data: result, requestId: c.get('requestId') }, 201);
  }
);

posRouter.get('/receipt/:id', async (c) => {
  const result = await posService.getReceipt(c.get('ctx')!, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});
