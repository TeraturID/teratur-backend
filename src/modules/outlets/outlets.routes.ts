import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { outletsService } from './outlets.service.js';
import { createOutletSchema, updateOutletSchema } from './outlets.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const outletsRouter = new Hono<AppEnv>();
outletsRouter.use('*', authenticate);

outletsRouter.get('/', async (c) => {
  const result = await outletsService.listOutlets(c.get('ctx')!.organizationId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

outletsRouter.post('/', authorize('owner'), async (c) => {
  const body = createOutletSchema.parse(await c.req.json());
  const result = await outletsService.createOutlet(c.get('ctx')!.organizationId, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

outletsRouter.get('/:id', async (c) => {
  const result = await outletsService.getOutletById(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

outletsRouter.patch('/:id', authorize('owner', 'admin'), async (c) => {
  const body = updateOutletSchema.parse(await c.req.json());
  const result = await outletsService.updateOutlet(c.get('ctx')!.organizationId, c.req.param('id'), body);
  return c.json({ data: result, requestId: c.get('requestId') });
});
