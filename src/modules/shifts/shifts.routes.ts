import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeStaff } from '../../middleware/authorize.js';
import { requireOutlet } from '../../middleware/requireOutlet.js';
import { shiftsService } from './shifts.service.js';
import { openShiftSchema, closeShiftSchema } from './shifts.schemas.js';
import { paginationSchema } from '../../lib/pagination.js';
import type { AppEnv } from '../../types/hono.js';

export const shiftsRouter = new Hono<AppEnv>();
shiftsRouter.use('*', authenticate);

shiftsRouter.get('/active', async (c) => {
  const ctx = c.get('ctx')!;
  const result = await shiftsService.getActiveShift(ctx.organizationId, ctx.activeOutletId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

shiftsRouter.get('/', async (c) => {
  const query = paginationSchema.parse(c.req.query());
  const ctx = c.get('ctx')!;
  const result = await shiftsService.listShifts(ctx.organizationId, ctx.activeOutletId, query);
  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

shiftsRouter.post('/open', requireOutlet, authorizeStaff(['manager', 'cashier']), async (c) => {
  const body = openShiftSchema.parse(await c.req.json());
  const result = await shiftsService.openShift(c.get('ctx')!, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

shiftsRouter.post('/close', requireOutlet, authorizeStaff(['manager', 'cashier']), async (c) => {
  const body = closeShiftSchema.parse(await c.req.json());
  const result = await shiftsService.closeShift(c.get('ctx')!, body);
  return c.json({ data: result, requestId: c.get('requestId') });
});

shiftsRouter.post('/:id/close', requireOutlet, authorizeStaff(['manager', 'cashier']), async (c) => {
  const body = closeShiftSchema.parse(await c.req.json());
  const result = await shiftsService.closeShift(c.get('ctx')!, body, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});
