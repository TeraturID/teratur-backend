import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePlan } from '../../middleware/requirePlan.js';
import { requireOutlet } from '../../middleware/requireOutlet.js';
import { wastesService } from './wastes.service.js';
import { createWasteSchema } from './wastes.schemas.js';
import { paginationSchema } from '../../lib/pagination.js';
import type { AppEnv } from '../../types/hono.js';

export const wastesRouter = new Hono<AppEnv>();
wastesRouter.use('*', authenticate);
wastesRouter.use('*', requirePlan('growth'));

wastesRouter.get('/', async (c) => {
  const query = paginationSchema.parse(c.req.query());
  const ctx = c.get('ctx')!;
  const result = await wastesService.listWastes(ctx.organizationId, ctx.activeOutletId, query);
  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

wastesRouter.post(
  '/',
  requireOutlet,
  authorize('owner', 'admin', 'staff'),
  async (c) => {
    const body = createWasteSchema.parse(await c.req.json());
    const result = await wastesService.createWaste(c.get('ctx')!, body);
    return c.json({ data: result, requestId: c.get('requestId') }, 201);
  }
);
