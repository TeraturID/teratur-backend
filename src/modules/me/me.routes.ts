import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { meService } from './me.service.js';
import { updateProfileSchema, updateNotificationPrefrencesSchema } from './me.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const meRouter = new Hono<AppEnv>();
meRouter.use('*', authenticate);

meRouter.get('/', async (c) => {
  const result = await meService.getProfile(c.get('ctx')!.userId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

meRouter.patch('/', async (c) => {
  const body = updateProfileSchema.parse(await c.req.json());
  const result = await meService.updateProfile(c.get('ctx')!.userId, body);
  return c.json({ data: result, requestId: c.get('requestId') });
});

meRouter.patch('/notification-preferences', async (c) => {
  const body = updateNotificationPrefrencesSchema.parse(await c.req.json());
  const ctx = c.get('ctx')!;
  const result = await meService.updateNotificationPreferences(
    ctx.userId,
    ctx.organizationId,
    body
  );
  return c.json({ data: result, requestId: c.get('requestId') });
});

meRouter.get('/sessions', async (c) => {
  const result = await meService.listSessions(c.get('ctx')!.userId);
  return c.json({ data: result, requestId: c.get('requestId') });
});

meRouter.delete('/sessions/:id', async (c) => {
  const id = c.req.param('id');
  const result = await meService.revokeSession(c.get('ctx')!.userId, id);
  return c.json({ data: result, requestId: c.get('requestId') });
});

meRouter.post('/disable', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { confirmEmail?: string };
  const result = await meService.disableAccount(c.get('ctx')!.userId, body.confirmEmail);
  return c.json({ data: result, requestId: c.get('requestId') });
});
