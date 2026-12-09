import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeStaff } from '../../middleware/authorize.js';
import { requireOutlet } from '../../middleware/requireOutlet.js';
import { inventoryService } from './inventory.service.js';
import { stockAdjustmentSchema, inventoryQuerySchema } from './inventory.schemas.js';
import { paginationSchema } from '../../lib/pagination.js';
import { HttpError } from '../../middleware/errorHandler.js';
import type { AppEnv } from '../../types/hono.js';

export const inventoryRouter = new Hono<AppEnv>();
inventoryRouter.use('*', authenticate);

inventoryRouter.get('/', async (c) => {
  const query = inventoryQuerySchema.parse(c.req.query());
  const ctx = c.get('ctx')!;

  const result = await inventoryService.listInventory(
    ctx.organizationId,
    ctx.activeOutletId,
    {
      search: query.search,
      itemType: query.itemType,
      warehouseId: query.warehouseId,
      page: query.page,
      limit: query.limit,
    }
  );

  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

inventoryRouter.post(
  '/adjustments',
  requireOutlet,
  authorizeStaff(['manager']),
  async (c) => {
    const body = stockAdjustmentSchema.parse(await c.req.json());
    const result = await inventoryService.createAdjustment(c.get('ctx')!, body);
    return c.json({ data: result, requestId: c.get('requestId') }, 201);
  }
);

inventoryRouter.get('/:itemType/:itemId/movements', async (c) => {
  const itemType = c.req.param('itemType');
  const itemId = c.req.param('itemId');
  if (!['ingredient', 'finished_good'].includes(itemType)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'itemType harus ingredient atau finished_good');
  }

  const query = paginationSchema.parse(c.req.query());
  const result = await inventoryService.getMovements(
    c.get('ctx')!.organizationId,
    itemType as 'ingredient' | 'finished_good',
    itemId,
    { page: query.page, limit: query.limit }
  );

  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});
