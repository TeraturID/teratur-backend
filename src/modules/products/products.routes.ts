import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { productsService } from './products.service.js';
import {
  createProductSchema,
  updateProductSchema,
  previewHppSchema,
} from './products.schemas.js';
import { paginationSchema } from '../../lib/pagination.js';
import type { AppEnv } from '../../types/hono.js';

export const productsRouter = new Hono<AppEnv>();
productsRouter.use('*', authenticate);

productsRouter.get('/', async (c) => {
  const rawQuery = c.req.query();
  const query = paginationSchema.parse(rawQuery);
  const search = rawQuery.search;
  const ctx = c.get('ctx')!;

  const result = await productsService.listProducts(
    ctx.organizationId,
    ctx.activeOutletId,
    { search, page: query.page, limit: query.limit }
  );

  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

productsRouter.post('/preview-hpp', async (c) => {
  const body = previewHppSchema.parse(await c.req.json());
  const ctx = c.get('ctx')!;
  const result = await productsService.calculateHpp(
    ctx.organizationId,
    ctx.activeOutletId,
    body.sellingPriceIdr,
    body.recipe
  );
  return c.json({ data: result, requestId: c.get('requestId') });
});

productsRouter.get('/:id', async (c) => {
  const ctx = c.get('ctx')!;
  const result = await productsService.getProductById(
    ctx.organizationId,
    ctx.activeOutletId,
    c.req.param('id')
  );
  return c.json({ data: result, requestId: c.get('requestId') });
});

productsRouter.post('/', authorize('owner', 'admin'), async (c) => {
  const body = createProductSchema.parse(await c.req.json());
  const result = await productsService.createProduct(c.get('ctx')!.organizationId, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

productsRouter.patch('/:id', authorize('owner', 'admin'), async (c) => {
  const body = updateProductSchema.parse(await c.req.json());
  const result = await productsService.updateProduct(c.get('ctx')!.organizationId, c.req.param('id'), body);
  return c.json({ data: result, requestId: c.get('requestId') });
});

productsRouter.delete('/:id', authorize('owner', 'admin'), async (c) => {
  await productsService.deleteProduct(c.get('ctx')!.organizationId, c.req.param('id'));
  return c.body(null, 204);
});
