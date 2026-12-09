import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeStaff } from '../../middleware/authorize.js';
import { requirePlan } from '../../middleware/requirePlan.js';
import { requireOutlet } from '../../middleware/requireOutlet.js';
import { opnamesService } from './opnames.service.js';
import { createOpnameSchema } from './opnames.schemas.js';
import { paginationSchema } from '../../lib/pagination.js';
import type { AppEnv } from '../../types/hono.js';

export const opnamesRouter = new Hono<AppEnv>();
opnamesRouter.use('*', authenticate);
opnamesRouter.use('*', requirePlan('growth'));

opnamesRouter.get('/', async (c) => {
  const query = paginationSchema.parse(c.req.query());
  const ctx = c.get('ctx')!;
  const result = await opnamesService.listOpnames(ctx.organizationId, ctx.activeOutletId, query);
  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

opnamesRouter.post(
  '/',
  requireOutlet,
  authorizeStaff(['manager', 'barista', 'kitchen']),
  async (c) => {
    const body = createOpnameSchema.parse(await c.req.json());
    const result = await opnamesService.createOpname(c.get('ctx')!, body);
    return c.json({ data: result, requestId: c.get('requestId') }, 201);
  }
);

opnamesRouter.post('/:id/approve', authorize('owner', 'admin'), async (c) => {
  const result = await opnamesService.approveOpname(c.get('ctx')!, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

opnamesRouter.post('/:id/reject', authorize('owner', 'admin'), async (c) => {
  const result = await opnamesService.rejectOpname(c.get('ctx')!, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});
