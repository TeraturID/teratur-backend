import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { warehousesService } from './warehouses.service.js';
import { createWarehouseSchema, updateWarehouseSchema } from './warehouses.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const warehousesRouter = new Hono<AppEnv>();
warehousesRouter.use('*', authenticate);

warehousesRouter.get('/', async (c) => {
  const outletId = c.req.param('outletId') as string;
  const result = await warehousesService.listWarehouses(c.get('ctx')!.organizationId, outletId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

warehousesRouter.post('/', authorize('owner', 'admin'), async (c) => {
  const outletId = c.req.param('outletId') as string;
  const body = createWarehouseSchema.parse(await c.req.json());
  const result = await warehousesService.createWarehouse(c.get('ctx')!.organizationId, outletId, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

export const warehouseSingleRouter = new Hono<AppEnv>();
warehouseSingleRouter.use('*', authenticate);

warehouseSingleRouter.patch('/:id', authorize('owner', 'admin'), async (c) => {
  const body = updateWarehouseSchema.parse(await c.req.json());
  const result = await warehousesService.updateWarehouse(
    c.get('ctx')!.organizationId,
    c.req.param('id'),
    body
  );
  return c.json({ data: result, requestId: c.get('requestId') });
});
