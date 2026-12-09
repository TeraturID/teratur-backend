import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePlan } from '../../middleware/requirePlan.js';
import { suppliersService } from './suppliers.service.js';
import { createSupplierSchema, updateSupplierSchema } from './suppliers.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const suppliersRouter = new Hono<AppEnv>();
suppliersRouter.use('*', authenticate);
suppliersRouter.use('*', requirePlan('growth'));

suppliersRouter.get('/', async (c) => {
  const result = await suppliersService.listSuppliers(c.get('ctx')!.organizationId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

suppliersRouter.get('/:id', async (c) => {
  const result = await suppliersService.getSupplierById(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

suppliersRouter.post('/', authorize('owner', 'admin'), async (c) => {
  const body = createSupplierSchema.parse(await c.req.json());
  const result = await suppliersService.createSupplier(c.get('ctx')!.organizationId, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

suppliersRouter.patch('/:id', authorize('owner', 'admin'), async (c) => {
  const body = updateSupplierSchema.parse(await c.req.json());
  const result = await suppliersService.updateSupplier(c.get('ctx')!.organizationId, c.req.param('id'), body);
  return c.json({ data: result, requestId: c.get('requestId') });
});

suppliersRouter.delete('/:id', authorize('owner', 'admin'), async (c) => {
  await suppliersService.deleteSupplier(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.body(null, 204);
});
