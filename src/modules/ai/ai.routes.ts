import { Hono } from 'hono';
import { authenticate } from '../../middleware/authenticate.js';
import { authorizeStaff } from '../../middleware/authorize.js';
import { aiService } from './ai.service.js';
import { askAdvisorSchema, aiChatSchema, aiHelpSchema } from './ai.schemas.js';
import type { AppEnv } from '../../types/hono.js';

export const aiRouter = new Hono<AppEnv>();
aiRouter.use('*', authenticate);
aiRouter.use('*', authorizeStaff(['manager']));

aiRouter.post('/chat', async (c) => {
  const body = aiChatSchema.parse(await c.req.json());
  const result = await aiService.chat(c.get('ctx')!, body, {
    url: c.env.AI_SERVICE_URL,
    apiKey: c.env.AI_SERVICE_API_KEY,
  });
  return c.json({ data: result, requestId: c.get('requestId') });
});

aiRouter.post('/help', async (c) => {
  const body = aiHelpSchema.parse(await c.req.json());
  const result = await aiService.help(c.get('ctx')!, body, {
    url: c.env.AI_SERVICE_URL,
    apiKey: c.env.AI_SERVICE_API_KEY,
  });
  return c.json({ data: result, requestId: c.get('requestId') });
});

aiRouter.get('/conversations/:id', async (c) => {
  const result = await aiService.getConversation(c.get('ctx')!, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

aiRouter.post('/conversations/:id/reset', async (c) => {
  const result = await aiService.resetConversation(c.get('ctx')!, c.req.param('id'));
  return c.json({ data: result, requestId: c.get('requestId') });
});

aiRouter.post('/advisor', async (c) => {
  const body = askAdvisorSchema.parse(await c.req.json());
  const result = await aiService.forwardToRagService(c.get('ctx')!, body.prompt, body.range, {
    url: c.env.RAG_SERVICE_URL,
    apiKey: c.env.RAG_SERVICE_API_KEY,
    aiUrl: c.env.AI_SERVICE_URL,
    aiApiKey: c.env.AI_SERVICE_API_KEY,
  });
  return c.json({ data: result, requestId: c.get('requestId') });
});

aiRouter.get('/context', async (c) => {
  const range = (c.req.query('range') as 'today' | 'yesterday' | 'week' | 'month' | undefined) || 'week';
  const ctx = c.get('ctx')!;
  const result = await aiService.getAggregatedContext(
    ctx.organizationId,
    ctx.activeOutletId,
    range,
    ctx.planCode
  );
  return c.json({ data: result, requestId: c.get('requestId') });
});
