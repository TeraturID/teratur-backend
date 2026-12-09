import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { billingService } from './billing.service.js';
import type { AppEnv } from '../../types/hono.js';

export const billingRouter = new Hono<AppEnv>();
billingRouter.use('*', authenticate);

billingRouter.get('/subscription', async (c) => {
  const result = await billingService.getSubscriptionDetails(c.get('ctx')!.organizationId);
  return c.json({ data: result, requestId: c.get('requestId') });
});
