import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { organizationsService } from './organizations.service.js';
import { updateOrganizationSchema } from './organizations.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const organizationsRouter = new Hono<AppEnv>();
organizationsRouter.use('*', authenticate);

organizationsRouter.get('/current', async (c) => {
  const result = await organizationsService.getCurrentOrg(c.get('ctx')!.organizationId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

organizationsRouter.patch('/current', authorize('owner'), async (c) => {
  const body = updateOrganizationSchema.parse(await c.req.json());
  const result = await organizationsService.updateCurrentOrg(c.get('ctx')!.organizationId, body);
  return c.json({ data: result, requestId: c.get('requestId') });
});
