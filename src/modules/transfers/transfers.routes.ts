import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeStaff } from '../../middleware/authorize.js';
import { requirePlan } from '../../middleware/requirePlan.js';
import { requireIdempotencyKey } from '../../middleware/idempotency.js';
import { transfersService } from './transfers.service.js';
import { createTransferSchema, transfersQuerySchema } from './transfers.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const transfersRouter = new Hono<AppEnv>();
transfersRouter.use('*', authenticate);
transfersRouter.use('*', requirePlan('growth'));

transfersRouter.get('/', async (c) => {
  const query = transfersQuerySchema.parse(c.req.query());
  const result = await transfersService.listTransfers(c.get('ctx')!.organizationId, query);
  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

transfersRouter.get('/:id', async (c) => {
  const result = await transfersService.getTransferById(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

transfersRouter.post('/', requireIdempotencyKey, authorizeStaff(['manager']), async (c) => {
  const body = createTransferSchema.parse(await c.req.json());
  const result = await transfersService.createTransfer(c.get('ctx')!, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

transfersRouter.post('/:id/receive', authorizeStaff(['manager']), async (c) => {
  const result = await transfersService.receiveTransfer(c.get('ctx')!, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

transfersRouter.post('/:id/cancel', authorize('owner', 'admin'), async (c) => {
  const result = await transfersService.cancelTransfer(c.get('ctx')!, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});
