import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import { roundMoney, calculateWac } from '../src/lib/money.js';
import { paginationSchema } from '../src/lib/pagination.js';
import { getWitaDateString, formatWitaDisplay, isSameWitaDay } from '../src/lib/time.js';
import { timingSafeEqualString } from '../src/lib/timingSafe.js';
import { generateProductSku } from '../src/lib/sku.js';
import { generateOtpCode, hashOtpCode, generateOpaqueToken } from '../src/lib/otp.js';
import { hashPassword, verifyPassword } from '../src/lib/password.js';
import { generateAccessToken, verifyAccessToken } from '../src/lib/jwt.js';
import { HttpError } from '../src/middleware/errorHandler.js';
import { botGuard, DEFAULT_BLOCKED_BOT_PATTERNS } from '../src/middleware/botGuard.js';
import { getClientIp, rateLimit, RATE_LIMIT_RETRY_AFTER_SECONDS } from '../src/middleware/rateLimit.js';
import { authorize, authorizeStaff } from '../src/middleware/authorize.js';
import { requirePlan } from '../src/middleware/requirePlan.js';
import { LOCAL_GUIDES } from '../src/modules/ai/ai.fallback.js';
import type { AppEnv, RequestContext } from '../src/types/hono.js';

const makeCtx = (overrides: Partial<RequestContext> = {}): RequestContext => ({
  userId: 'u-1',
  email: 'owner@teratur.test',
  fullName: 'Owner Test',
  sessionId: 's-1',
  organizationId: 'org-1',
  orgRole: 'owner',
  planCode: 'starter',
  subscriptionStatus: 'active',
  outlets: [{ id: 'out-1', name: 'Outlet 1', code: 'OUT1', isMain: true }],
  activeOutletId: 'out-1',
  staffProfile: null,
  ...overrides,
});

describe('Unit: src/lib utilities', () => {
  it('money: roundMoney & calculateWac menghitung rata-rata tertimbang dengan presisi 4 desimal', () => {
    expect(roundMoney(1234.56)).toBe(1235);
    expect(roundMoney(1234.49)).toBe(1234);

    // Stok awal 0 -> langsung pakai harga masuk
    expect(calculateWac(0, 100, 50, 200)).toBe(200);
    // Stok awal 100 @ 1000 + masuk 100 @ 2000 = 1500
    expect(calculateWac(100, 1000, 100, 2000)).toBe(1500);
    // Stok total <= 0 -> 0
    expect(calculateWac(10, 100, -10, 200)).toBe(0);
    // Presisi 4 desimal
    expect(calculateWac(3, 10, 1, 11)).toBe(10.25);
  });

  it('paginationSchema: default page=1 limit=20 dan memvalidasi batas', () => {
    expect(paginationSchema.parse({})).toEqual({ page: 1, limit: 20 });
    expect(paginationSchema.parse({ page: '3', limit: '50' })).toEqual({ page: 3, limit: 50 });
    expect(() => paginationSchema.parse({ page: 0 })).toThrow();
    expect(() => paginationSchema.parse({ limit: 101 })).toThrow();
  });

  it('time: getWitaDateString, formatWitaDisplay, dan isSameWitaDay konsisten di Asia/Makassar', () => {
    // 2026-09-04T16:30:00Z = 2026-09-05 00:30 WITA (+8)
    const utcLateNight = new Date('2026-09-04T16:30:00.000Z');
    const witaNextMorning = new Date('2026-09-05T02:00:00.000Z');
    expect(getWitaDateString(utcLateNight)).toBe('2026-09-05');
    expect(isSameWitaDay(utcLateNight, witaNextMorning)).toBe(true);
    expect(formatWitaDisplay(utcLateNight)).toContain('WITA');
  });

  it('timingSafeEqualString: constant-time comparison akurat untuk panjang sama & beda', () => {
    expect(timingSafeEqualString('secret-123', 'secret-123')).toBe(true);
    expect(timingSafeEqualString('secret-123', 'secret-124')).toBe(false);
    expect(timingSafeEqualString('secret-123', 'secret-1234')).toBe(false);
    expect(timingSafeEqualString('', '')).toBe(true);
  });

  it('sku: generateProductSku menghasilkan format p-<INITIALS><2-digit>', () => {
    const sku = generateProductSku('Es Kopi Susu Gula Aren');
    expect(sku).toMatch(/^p-[A-Z0-9]{1,5}\d{2}$/);
    expect(generateProductSku('---')).toMatch(/^p-PROD\d{2}$/);
  });

  it('otp: generateOtpCode 6 digit, hashOtpCode deterministik per email & pepper, opaque token unik', async () => {
    const code = generateOtpCode();
    expect(code).toMatch(/^\d{6}$/);

    const h1 = await hashOtpCode('User@Example.com', '123456', 'pepper-a');
    const h2 = await hashOtpCode('user@example.com', '123456', 'pepper-a');
    const h3 = await hashOtpCode('user@example.com', '123456', 'pepper-b');
    expect(h1).toBe(h2);
    expect(h1).not.toBe(h3);

    const t1 = generateOpaqueToken();
    const t2 = generateOpaqueToken();
    expect(t1.length).toBeGreaterThan(20);
    expect(t1).not.toBe(t2);
  });

  it('password: hashPassword & verifyPassword memakai PBKDF2 SHA-256', async () => {
    const hashed = await hashPassword('RahasiaKu123!');
    expect(hashed.startsWith('pbkdf2_sha256$')).toBe(true);
    expect(await verifyPassword(hashed, 'RahasiaKu123!')).toBe(true);
    expect(await verifyPassword(hashed, 'SalahPassword')).toBe(false);
    expect(await verifyPassword('invalid-hash-format', 'RahasiaKu123!')).toBe(false);
  });

  it('jwt: generateAccessToken & verifyAccessToken menolak secret salah atau payload rusak', async () => {
    const secret = 'super-secret-jwt-key-minimum-32-chars';
    const token = await generateAccessToken(
      { sub: 'u-1', org: 'org-1', role: 'owner', sid: 'sid-1' },
      secret
    );
    const verified = await verifyAccessToken(token, secret);
    expect(verified).toMatchObject({ sub: 'u-1', org: 'org-1', role: 'owner', sid: 'sid-1', typ: 'access' });

    expect(await verifyAccessToken(token, 'wrong-secret-key-minimum-32-chars')).toBeNull();
    expect(await verifyAccessToken('not.a.jwt', secret)).toBeNull();
  });

  it('HttpError: menyimpan statusCode, code, message, dan details', () => {
    const err = new HttpError(422, 'CUSTOM_ERR', 'Gagal validasi', { field: 'qty' });
    expect(err.statusCode).toBe(422);
    expect(err.code).toBe('CUSTOM_ERR');
    expect(err.message).toBe('Gagal validasi');
    expect(err.details).toEqual({ field: 'qty' });
  });
});

describe('Unit: Middleware', () => {
  it('botGuard: memblokir crawler AI/scraper dan mengizinkan browser/app normal', async () => {
    expect(DEFAULT_BLOCKED_BOT_PATTERNS).toContain('gptbot');

    const testApp = new Hono<AppEnv>();
    testApp.use('*', botGuard);
    testApp.get('/ping', (c) => c.json({ ok: true }));

    const blockedRes = await testApp.fetch(
      new Request('http://localhost/ping', { headers: { 'user-agent': 'Mozilla/5.0 (compatible; GPTBot/1.0)' } }),
      {} as any
    );
    expect(blockedRes.status).toBe(403);

    const allowedRes = await testApp.fetch(
      new Request('http://localhost/ping', { headers: { 'user-agent': 'Mozilla/5.0 Chrome/125.0' } }),
      {} as any
    );
    expect(allowedRes.status).toBe(200);
  });

  it('rateLimit: memanggil binding RL_API/RL_AUTH sesuai path dan mengembalikan 429 saat limit tercapai', async () => {
    expect(RATE_LIMIT_RETRY_AFTER_SECONDS).toBe(60);

    const headers = new Headers({ 'cf-connecting-ip': '203.0.113.10' });
    expect(getClientIp(headers)).toBe('203.0.113.10');

    const rlApiLimit = vi.fn().mockResolvedValue({ success: false });
    const rlAuthLimit = vi.fn().mockResolvedValue({ success: true });

    const testApp = new Hono<AppEnv>();
    testApp.use('*', rateLimit);
    testApp.get('/api/v1/products', (c) => c.json({ ok: true }));
    testApp.post('/api/v1/auth/login', (c) => c.json({ ok: true }));

    const apiRes = await testApp.fetch(
      new Request('http://localhost/api/v1/products', {
        headers: { 'cf-connecting-ip': '203.0.113.10' },
      }),
      { RL_API: { limit: rlApiLimit }, RL_AUTH: { limit: rlAuthLimit } } as any
    );
    expect(apiRes.status).toBe(429);
    expect(apiRes.headers.get('retry-after')).toBe('60');
    expect(rlApiLimit).toHaveBeenCalledTimes(1);

    const authRes = await testApp.fetch(
      new Request('http://localhost/api/v1/auth/login', {
        method: 'POST',
        headers: { 'cf-connecting-ip': '203.0.113.10' },
      }),
      { RL_API: { limit: rlApiLimit }, RL_AUTH: { limit: rlAuthLimit } } as any
    );
    expect(authRes.status).toBe(200);
    expect(rlAuthLimit).toHaveBeenCalledTimes(1);
  });

  it('authorize & authorizeStaff: membatasi role organisasi dan role staff', async () => {
    const testApp = new Hono<AppEnv>();
    testApp.onError((err, c) =>
      err instanceof HttpError
        ? c.json({ code: err.code }, err.statusCode as 403)
        : c.json({ code: 'ERR' }, 500)
    );

    testApp.use('/owner-only', async (c, next) => {
      c.set('ctx', makeCtx({ orgRole: 'staff' }));
      await next();
    }, authorize('owner', 'admin'), (c) => c.json({ ok: true }));

    testApp.use('/cashier-only', async (c, next) => {
      c.set('ctx', makeCtx({
        orgRole: 'staff',
        staffProfile: { id: 'st-1', outletId: 'out-1', role: 'kitchen', fullName: 'Chef' },
      }));
      await next();
    }, authorizeStaff(['cashier']), (c) => c.json({ ok: true }));

    const r1 = await testApp.fetch(new Request('http://localhost/owner-only'));
    expect(r1.status).toBe(403);

    const r2 = await testApp.fetch(new Request('http://localhost/cashier-only'));
    expect(r2.status).toBe(403);
  });

  it('requirePlan: menolak paket di bawah minimum dan mengizinkan paket setara/lebih tinggi', async () => {
    const testApp = new Hono<AppEnv>();
    testApp.onError((err, c) =>
      err instanceof HttpError
        ? c.json({ code: err.code }, err.statusCode as 403)
        : c.json({ code: 'ERR' }, 500)
    );

    testApp.get(
      '/pro-feature',
      async (c, next) => {
        const plan = (c.req.header('x-test-plan') ?? 'starter') as RequestContext['planCode'];
        c.set('ctx', makeCtx({ planCode: plan }));
        await next();
      },
      requirePlan('pro'),
      (c) => c.json({ ok: true })
    );

    const denied = await testApp.fetch(
      new Request('http://localhost/pro-feature', { headers: { 'x-test-plan': 'growth' } })
    );
    expect(denied.status).toBe(403);

    const allowed = await testApp.fetch(
      new Request('http://localhost/pro-feature', { headers: { 'x-test-plan': 'business' } })
    );
    expect(allowed.status).toBe(200);
  });
});

describe('Unit: AI Fallback Guides', () => {
  it('LOCAL_GUIDES berisi panduan terstruktur dengan id, title, keywords, dan content', () => {
    expect(LOCAL_GUIDES.length).toBeGreaterThan(0);
    for (const guide of LOCAL_GUIDES) {
      expect(guide.id).toBeTruthy();
      expect(guide.title).toBeTruthy();
      expect(guide.keywords.length).toBeGreaterThan(0);
      expect(guide.content.length).toBeGreaterThan(20);
    }
  });
});
