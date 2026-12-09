import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeStaff } from '../../middleware/authorize.js';
import { requireOutlet } from '../../middleware/requireOutlet.js';
import { requirePlan } from '../../middleware/requirePlan.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { salesService } from './sales.service.js';
import { createSaleSchema, listSalesQuerySchema } from './sales.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const salesRouter = new Hono<AppEnv>();
salesRouter.use('*', authenticate);
salesRouter.use('*', requireOutlet);

salesRouter.post(
  '/',
  requirePlan('starter'),
  authorizeStaff(['manager', 'cashier']),
  requireIdempotencyKey,
  async (c) => {
    const body = createSaleSchema.parse(await c.req.json());
    const result = await salesService.createSale(c.get('ctx')!, body);
    return c.json(
      {
        data: result,
        requestId: c.get('requestId'),
      },
      201
    );
  }
);

salesRouter.get('/', async (c) => {
  const query = listSalesQuerySchema.parse(c.req.query());
  const result = await salesService.listSales(c.get('ctx')!, query);
  return c.json({
    data: result.data,
    meta: {
      page: query.page,
      limit: query.limit,
      total: result.total,
    },
    requestId: c.get('requestId'),
  });
});

salesRouter.get('/:id', async (c) => {
  const result = await salesService.getSaleById(c.get('ctx')!, c.req.param('id'));
  return c.json({
    data: result,
    requestId: c.get('requestId'),
  });
});

salesRouter.post('/:id/cancel', authorizeStaff(['manager', 'cashier']), async (c) => {
  const result = await salesService.cancelSale(c.get('ctx')!, c.req.param('id'));
  return c.json({
    data: result,
    requestId: c.get('requestId'),
  });
});
