import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeStaff } from '../../middleware/authorize.js';
import { requireOutlet } from '../../middleware/requireOutlet.js';
import { reportsService } from './reports.service.js';
import {
  salesReportQuerySchema,
  exportSalesSchema,
  stockReportQuerySchema,
} from './reports.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const reportsRouter = new Hono<AppEnv>();
reportsRouter.use('*', authenticate);
reportsRouter.use('*', authorizeStaff(['manager', 'cashier']));

reportsRouter.get('/sales', requireOutlet, async (c) => {
  const query = salesReportQuerySchema.parse(c.req.query());
  const result = await reportsService.getSalesReport(c.get('ctx')!, query);
  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});

reportsRouter.post('/sales/export', requireOutlet, async (c) => {
  const body = exportSalesSchema.parse(await c.req.json());
  const result = await reportsService.exportSales(c.get('ctx')!, body);
  return c.json({ data: result, requestId: c.get('requestId') }, 202);
});

reportsRouter.get('/jobs/:jobId', async (c) => {
  const result = await reportsService.getJob(c.get('ctx')!, c.req.param('jobId'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

reportsRouter.get('/stock', async (c) => {
  const query = stockReportQuerySchema.parse(c.req.query());
  const result = await reportsService.getStockReport(c.get('ctx')!, query);
  return c.json({
    data: result.data,
    meta: { page: query.page, limit: query.limit, total: result.total },
    requestId: c.get('requestId'),
  });
});
