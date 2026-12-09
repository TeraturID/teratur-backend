import { Hono } from 'hono';
import { authService } from './auth.service.js';
import {
  registerStartSchema,
  otpVerifySchema,
  registerCompleteSchema,
  loginSchema,
  refreshSchema,
  changePasswordSchema,
  otpResendSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
} from './auth.schemas.js';
import { authenticate } from '../../middleware/authenticate.js';
import type { AppEnv } from '../../types/hono.js';

export const authRouter = new Hono<AppEnv>();

authRouter.post('/register', async (c) => {
  const body = registerStartSchema.parse(await c.req.json());
  const result = await authService.registerStart(body, c.env);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

authRouter.post('/otp/verify', async (c) => {
  const body = otpVerifySchema.parse(await c.req.json());
  const result = await authService.verifyOtp(body, c.env);
  return c.json({ data: result, requestId: c.get('requestId') });
});

authRouter.post('/register/complete', async (c) => {
  const body = registerCompleteSchema.parse(await c.req.json());
  const result = await authService.registrationComplete(body, c.env);
  return c.json({ data: result, requestId: c.get('requestId') }, 201);
});

authRouter.post('/login', async (c) => {
  const body = loginSchema.parse(await c.req.json());
  const result = await authService.login(body, c.env);
  return c.json({ data: result, requestId: c.get('requestId') });
});

authRouter.post('/refresh', async (c) => {
  const body = refreshSchema.parse(await c.req.json());
  const result = await authService.refresh(body.refreshToken, c.env);
  return c.json({ data: result, requestId: c.get('requestId') });
});

authRouter.post('/logout', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { refreshToken?: string };
  await authService.logout(body?.refreshToken);
  return c.body(null, 204);
});

authRouter.post('/change-password', authenticate, async (c) => {
  const body = changePasswordSchema.parse(await c.req.json());
  await authService.changePassword(c.get('ctx')!.userId, body);
  return c.body(null, 204);
});

authRouter.post('/otp/resend', async (c) => {
  const body = otpResendSchema.parse(await c.req.json());
  const result = await authService.resendOtp(body, c.env);
  return c.json({ data: result, requestId: c.get('requestId') }, 202);
});

authRouter.post('/forgot-password', async (c) => {
  const body = forgotPasswordSchema.parse(await c.req.json());
  await authService.forgotPassword(body, c.env);
  // Selalu 202 anti-enumeration
  return c.json(
    { data: { message: 'Jika email terdaftar, tautan reset telah dikirim' }, requestId: c.get('requestId') },
    202
  );
});

authRouter.post('/reset-password', async (c) => {
  const body = resetPasswordSchema.parse(await c.req.json());
  await authService.resetPassword(body);
  return c.body(null, 204);
});
