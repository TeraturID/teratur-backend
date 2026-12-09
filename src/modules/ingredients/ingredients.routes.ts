import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { ingredientsService } from './ingredients.service.js';
import { createIngredientSchema, updateIngredientSchema } from './ingredients.schemas.js';
import { paginationSchema } from '../../lib/pagination.js';
import type { AppEnv } from '../../types/hono.js';

export const ingredientsRouter = new Hono<AppEnv>();
ingredientsRouter.use('*', authenticate);

ingredientsRouter.get('/', async (c) => {
  const rawQuery = c.req.query();
  const query = paginationSchema.parse(rawQuery);
  const search = rawQuery.search;
  const category = rawQuery.category;
  const ctx = c.get('ctx')!;

  const result = await ingredientsService.listIngredients(
    ctx.organizationId,
    ctx.activeOutletId,
    { search, category, page: query.page, limit: query.limit }
  );

  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

ingredientsRouter.get('/:id', async (c) => {
  const result = await ingredientsService.getIngredientById(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

ingredientsRouter.post('/', authorize('owner', 'admin'), async (c) => {
  const body = createIngredientSchema.parse(await c.req.json());
  const result = await ingredientsService.createIngredient(c.get('ctx')!.organizationId, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

ingredientsRouter.patch('/:id', authorize('owner', 'admin'), async (c) => {
  const body = updateIngredientSchema.parse(await c.req.json());
  const result = await ingredientsService.updateIngredient(c.get('ctx')!.organizationId, c.req.param('id'), body);
  return c.json({ data: result, requestId: c.get('requestId') });
});

ingredientsRouter.delete('/:id', authorize('owner', 'admin'), async (c) => {
  await ingredientsService.deleteIngredient(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.body(null, 204);
});
