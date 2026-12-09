import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeStaff } from '../../middleware/authorize.js';
import { requireOutlet } from '../../middleware/requireOutlet.js';
import { expensesService } from './expenses.service.js';
import {
  createExpenseSchema,
  updateExpenseSchema,
  expensesQuerySchema,
} from './expenses.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const expensesRouter = new Hono<AppEnv>();
expensesRouter.use('*', authenticate);

expensesRouter.get('/summary', authorizeStaff(['manager', 'cashier']), async (c) => {
  const ctx = c.get('ctx')!;
  const result = await expensesService.getSummary(ctx.organizationId, ctx.activeOutletId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

expensesRouter.get('/', authorizeStaff(['manager', 'cashier']), async (c) => {
  const query = expensesQuerySchema.parse(c.req.query());
  const ctx = c.get('ctx')!;
  const result = await expensesService.listExpenses(ctx.organizationId, ctx.activeOutletId, query);

  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

expensesRouter.get('/:id', authorizeStaff(['manager', 'cashier']), async (c) => {
  const result = await expensesService.getExpenseById(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

expensesRouter.post('/', requireOutlet, authorizeStaff(['manager']), async (c) => {
  const body = createExpenseSchema.parse(await c.req.json());
  const result = await expensesService.createExpense(c.get('ctx')!, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

expensesRouter.patch('/:id', authorize('owner', 'admin'), async (c) => {
  const body = updateExpenseSchema.parse(await c.req.json());
  const result = await expensesService.updateExpense(c.get('ctx')!.organizationId, c.req.param('id'), body);
  return c.json({ data: result, requestId: c.get('requestId') });
});

expensesRouter.delete('/:id', authorize('owner', 'admin'), async (c) => {
  await expensesService.deleteExpense(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.body(null, 204);
});
