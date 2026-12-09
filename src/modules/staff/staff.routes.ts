import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { staffService } from './staff.service.js';
import { createStaffSchema, updateStaffSchema } from './staff.schemas.js';
import { paginationSchema } from '../../lib/pagination.js';
import { HttpError } from '../../middleware/errorHandler.js';
import type { AppEnv } from '../../types/hono.js';
import type { Context } from 'hono';

export const staffRouter = new Hono<AppEnv>();
staffRouter.use('*', authenticate);

staffRouter.get('/', async (c) => {
  const ctx = c.get('ctx')!;
  if (ctx.orgRole === 'staff' && ctx.staffRole !== 'store_manager') {
    throw new HttpError(403, 'FORBIDDEN', 'Hanya Owner, Admin, atau Store Manager yang dapat mengakses daftar staf');
  }
  const query = paginationSchema.parse(c.req.query());
  const result = await staffService.listStaff(ctx.organizationId, ctx.activeOutletId, query);
  const data =
    ctx.orgRole === 'staff'
      ? result.data.map(({ baseSalaryIdr, allowanceIdr, ...rest }: any) => rest)
      : result.data;
  return c.json({
    data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

const notImplemented = (c: Context<AppEnv>) => {
  return c.json(
    {
      error: {
        code: 'NOT_IMPLEMENTED',
        message: 'Roster/performance/payroll masuk Phase 2. Estimasi payroll = Σ baseSalaryIdr + allowanceIdr dari GET /staff.',
      },
      requestId: c.get('requestId'),
    },
    501
  );
};
staffRouter.get('/roster', notImplemented);
staffRouter.get('/performance', notImplemented);
staffRouter.get('/payroll', notImplemented);

staffRouter.get('/:id', async (c) => {
  const ctx = c.get('ctx')!;
  if (ctx.orgRole === 'staff' && ctx.staffRole !== 'store_manager') {
    throw new HttpError(403, 'FORBIDDEN', 'Hanya Owner, Admin, atau Store Manager yang dapat mengakses data staf');
  }
  const result: any = await staffService.getStaffById(ctx.organizationId, c.req.param('id'));
  const data =
    ctx.orgRole === 'staff'
      ? (({ baseSalaryIdr, allowanceIdr, ...rest }: any) => rest)(result)
      : result;
  return c.json({ data, requestId: c.get('requestId') });
});

staffRouter.post('/', authorize('owner', 'admin'), async (c) => {
  const body = createStaffSchema.parse(await c.req.json());
  const result = await staffService.createStaff(c.get('ctx')!, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

staffRouter.patch('/:id', authorize('owner', 'admin'), async (c) => {
  const body = updateStaffSchema.parse(await c.req.json());
  const result = await staffService.updateStaff(c.get('ctx')!.organizationId, c.req.param('id'), body);
  return c.json({ data: result, requestId: c.get('requestId') });
});

staffRouter.delete('/:id', authorize('owner', 'admin'), async (c) => {
  await staffService.deleteStaff(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.body(null, 204);
});
