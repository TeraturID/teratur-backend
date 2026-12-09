import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { payrollService } from './payroll.service.js';
import { createPayrollStubSchema } from './payroll.schemas.js';
import { paginationSchema } from '../../lib/pagination.js';
import type { AppEnv } from '../../types/hono.js';

export const payrollRouter = new Hono<AppEnv>();
payrollRouter.use('*', authenticate);

payrollRouter.get('/', authorize('owner', 'admin'), async (c) => {
  const query = paginationSchema.parse(c.req.query());
  const ctx = c.get('ctx')!;
  const result = await payrollService.listStubs(ctx.organizationId, ctx.activeOutletId, query);
  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

payrollRouter.post('/', authorize('owner', 'admin'), async (c) => {
  const body = createPayrollStubSchema.parse(await c.req.json());
  const result = await payrollService.createStub(c.get('ctx')!, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});
