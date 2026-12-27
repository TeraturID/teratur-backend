import { describe, it, expect, vi } from 'vitest';
import worker from '../src/worker.js';
import { MAX_JSON_BODY_BYTES } from '../src/middleware/bodyLimit.js';
import {
  getClientIp,
  isAuthRoute,
  isSeedRoute,
  RATE_LIMIT_RETRY_AFTER_SECONDS,
} from '../src/middleware/rateLimit.js';
import { timingSafeEqualString } from '../src/lib/timingSafe.js';

const JWT_SECRET = 'test_jwt_access_secret_minimum_32_characters_long';

const baseEnv = (overrides: Record<string, unknown> = {}) => ({
  NODE_ENV: 'production',
  APP_TZ: 'Asia/Makassar',
  CORS_ORIGINS: 'https://teratur.co.id',
  MAIL_FROM_NAME: 'Teratur',
  SEED_DEMO: 'false',
  LOG_LEVEL: 'info',
  JWT_ACCESS_SECRET: JWT_SECRET,
  JWT_REFRESH_SECRET: 'test_jwt_refresh_secret_minimum_32_characters_long',
  OTP_PEPPER: 'test_pepper',
  ...overrides,
});

const makeRateLimit = (decide: (key: string) => boolean) => {
  const keys: string[] = [];
  const binding = {
    limit: vi.fn(async ({ key }: { key: string }) => {
      keys.push(key);
      return { success: decide(key) };
    }),
  };
  return { binding, keys };
};

const call = (
  path: string,
  init: RequestInit = {},
  env: Record<string, unknown> = {}
) => worker.request(path, init, baseEnv(env) as any);

const NORMAL_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) TeraturWeb/1.0';

describe('Traffic hardening: bot guard, rate limit, docs & seed gating', () => {
  describe('Header keamanan & robots.txt', () => {
    it('menambahkan X-Request-Id, X-Robots-Tag, Cache-Control no-store pada /api/*', async () => {
      const res = await call('/api/v1/meta', {
        headers: { 'user-agent': NORMAL_UA, 'x-request-id': 'req-abc-123' },
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('x-request-id')).toBe('req-abc-123');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('cache-control')).toBe('no-store');

      const body = (await res.json()) as any;
      expect(body.data.apiVersion).toBe('v1');
      expect(body.requestId).toBe('req-abc-123');
    });

    it('membuat request id baru bila header tidak dikirim', async () => {
      const res = await call('/api/v1/meta', { headers: { 'user-agent': NORMAL_UA } });
      const reqId = res.headers.get('x-request-id');
      expect(reqId).toBeTruthy();
      expect(reqId!.length).toBeGreaterThan(10);
    });

    it('mengganti X-Request-Id klien yang tidak aman dengan UUID', async () => {
      const unsafeValues = ['bad id with spaces', 'x'.repeat(129), '<script>alert(1)</script>'];
      for (const value of unsafeValues) {
        const res = await call('/api/v1/meta', {
          headers: { 'user-agent': NORMAL_UA, 'x-request-id': value },
        });
        expect(res.status).toBe(200);
        const reqId = res.headers.get('x-request-id');
        expect(reqId).not.toBe(value);
        expect(reqId).toMatch(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
        );
      }
    });

    it('GET /robots.txt melarang seluruh crawler', async () => {
      const res = await call('/robots.txt', { headers: { 'user-agent': 'GPTBot/1.0' } });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('max-age=86400');
      const text = await res.text();
      expect(text).toContain('User-agent: *');
      expect(text).toContain('Disallow: /');
    });
  });

  describe('botGuard', () => {
    const blockedAgents = [
      'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot',
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'ClaudeBot/1.0',
      'CCBot/2.0 (https://commoncrawl.org/faq/)',
      'python-requests/2.31.0',
      'Scrapy/2.11.0 (+https://scrapy.org)',
      'Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)',
    ];

    it.each(blockedAgents)('menolak user-agent crawler/scraper: %s', async (ua) => {
      const { binding, keys } = makeRateLimit(() => true);
      const res = await call(
        '/api/v1/meta',
        { headers: { 'user-agent': ua } },
        { RL_API: binding }
      );

      expect(res.status).toBe(403);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      const body = (await res.json()) as any;
      expect(body.error.code).toBe('FORBIDDEN_BOT');
      // Bot ditolak sebelum menyentuh rate limiter (dan D1)
      expect(keys).toHaveLength(0);
    });

    it('mengecualikan /health dan /healthz dari bot guard', async () => {
      for (const path of ['/health', '/healthz']) {
        const res = await call(path, { headers: { 'user-agent': 'GPTBot/1.0' } });
        expect(res.status).toBe(200);
        const body = (await res.json()) as any;
        expect(body.status).toBe('ok');
      }
    });

    it('mendukung daftar tambahan via BLOCKED_BOT_UA (case-insensitive, dipisah koma)', async () => {
      const res = await call(
        '/api/v1/meta',
        { headers: { 'user-agent': 'Mozilla/5.0 Evil-Scraper/9.9' } },
        { BLOCKED_BOT_UA: '  BadBot/1.0 , evil-scraper ' }
      );
      expect(res.status).toBe(403);
      expect(((await res.json()) as any).error.code).toBe('FORBIDDEN_BOT');
    });

    it('mengizinkan user-agent browser/klien biasa', async () => {
      const res = await call('/api/v1/meta', { headers: { 'user-agent': NORMAL_UA } });
      expect(res.status).toBe(200);
    });
  });

  describe('rateLimit', () => {
    it('RL_AUTH: menolak per IP dengan 429 + Retry-After dan kunci cf-connecting-ip', async () => {
      const { binding, keys } = makeRateLimit(() => false);
      const apiLimit = makeRateLimit(() => true);
      const res = await call(
        '/api/v1/auth/login',
        {
          method: 'POST',
          headers: {
            'user-agent': NORMAL_UA,
            'content-type': 'application/json',
            'cf-connecting-ip': '203.0.113.9',
            'x-forwarded-for': '10.0.0.1, 10.0.0.2',
          },
          body: JSON.stringify({ email: 'Victim@Example.com', password: 'rahasia' }),
        },
        { RL_AUTH: binding, RL_API: apiLimit.binding }
      );

      expect(res.status).toBe(429);
      expect(res.headers.get('retry-after')).toBe(String(RATE_LIMIT_RETRY_AFTER_SECONDS));
      expect(res.headers.get('retry-after')).toBe('60');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as any;
      expect(body.error.code).toBe('RATE_LIMITED');
      expect(keys).toEqual(['auth:ip:203.0.113.9']);
      expect(apiLimit.keys).toHaveLength(0);
    });

    it('RL_AUTH: menolak per identitas email (dinormalisasi lowercase) di samping limit IP', async () => {
      const { binding, keys } = makeRateLimit((key) => !key.startsWith('auth:id:'));
      const res = await call(
        '/api/v1/auth/login',
        {
          method: 'POST',
          headers: {
            'user-agent': NORMAL_UA,
            'content-type': 'application/json; charset=utf-8',
            'cf-connecting-ip': '203.0.113.10',
          },
          body: JSON.stringify({ email: '  Victim@Example.com ', password: 'rahasia' }),
        },
        { RL_AUTH: binding }
      );

      expect(res.status).toBe(429);
      expect(res.headers.get('retry-after')).toBe('60');
      const body = (await res.json()) as any;
      expect(body.error.code).toBe('RATE_LIMITED');
      expect(body.error.message).toContain('akun ini');
      expect(keys).toEqual(['auth:ip:203.0.113.10', 'auth:id:email:victim@example.com']);
    });

    it('RL_AUTH: identitas email tetap dibatasi walau Content-Type text/plain atau tanpa header', async () => {
      for (const contentTypeHeaders of [{ 'content-type': 'text/plain' }, {}]) {
        const { binding, keys } = makeRateLimit((key) => !key.startsWith('auth:id:'));
        const res = await call(
          '/api/v1/auth/login',
          {
            method: 'POST',
            headers: {
              'user-agent': NORMAL_UA,
              'cf-connecting-ip': '203.0.113.13',
              ...contentTypeHeaders,
            },
            body: JSON.stringify({ email: '  Victim@Example.com ', password: 'rahasia' }),
          },
          { RL_AUTH: binding }
        );

        expect(res.status).toBe(429);
        expect(keys).toEqual(['auth:ip:203.0.113.13', 'auth:id:email:victim@example.com']);
      }
    });

    it('RL_AUTH: limit identitas untuk registrationId & refreshToken (hash, bukan token mentah)', async () => {
      const { binding, keys } = makeRateLimit((key) => !key.startsWith('auth:id:'));
      const res = await call(
        '/api/auth/refresh',
        {
          method: 'POST',
          headers: {
            'user-agent': NORMAL_UA,
            'content-type': 'application/json',
            'cf-connecting-ip': '203.0.113.11',
          },
          body: JSON.stringify({ refreshToken: 'opaque-refresh-token-abc' }),
        },
        { RL_AUTH: binding }
      );

      expect(res.status).toBe(429);
      expect(keys).toHaveLength(2);
      expect(keys[0]).toBe('auth:ip:203.0.113.11');
      expect(keys[1]).toMatch(/^auth:id:rt:[0-9a-f]{64}$/);
      expect(keys[1]).not.toContain('opaque-refresh-token-abc');
    });

    it('RL_AUTH: tanpa email di body tetap membatasi per IP; mount /api/auth juga terdeteksi', async () => {
      const { binding, keys } = makeRateLimit(() => false);
      const res = await call(
        '/api/auth/otp/resend',
        {
          method: 'POST',
          headers: {
            'user-agent': NORMAL_UA,
            'content-type': 'application/json',
            'cf-connecting-ip': '203.0.113.12',
          },
          body: JSON.stringify({ registrationId: 'reg-123' }),
        },
        { RL_AUTH: binding }
      );

      expect(res.status).toBe(429);
      expect(keys[0]).toBe('auth:ip:203.0.113.12');
    });

    it('RL_API: membatasi endpoint /api/* lain dan fallback ke x-forwarded-for', async () => {
      const { binding, keys } = makeRateLimit(() => false);
      const res = await call(
        '/api/v1/sales',
        {
          headers: {
            'user-agent': NORMAL_UA,
            'x-forwarded-for': '198.51.100.7, 10.0.0.1',
          },
        },
        { RL_API: binding }
      );

      expect(res.status).toBe(429);
      expect(res.headers.get('retry-after')).toBe('60');
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as any;
      expect(body.error.code).toBe('RATE_LIMITED');
      expect(keys).toEqual(['api:ip:198.51.100.7']);
    });

    it('RL_SEED: POST /api/*/dev/seed memakai binding RL_SEED', async () => {
      const { binding, keys } = makeRateLimit(() => false);
      const res = await call(
        '/api/v1/dev/seed',
        {
          method: 'POST',
          headers: {
            'user-agent': NORMAL_UA,
            'cf-connecting-ip': '203.0.113.50',
            'x-seed-secret': 'whatever',
          },
        },
        { RL_SEED: binding, RL_API: makeRateLimit(() => true).binding }
      );

      expect(res.status).toBe(429);
      expect(keys).toEqual(['seed:ip:203.0.113.50']);
    });

    it('mengecualikan /health dan /healthz dari rate limit', async () => {
      const apiLimit = makeRateLimit(() => false);
      for (const path of ['/health', '/healthz']) {
        const res = await call(path, {}, { RL_API: apiLimit.binding, RL_AUTH: apiLimit.binding });
        expect(res.status).toBe(200);
      }
      expect(apiLimit.keys).toHaveLength(0);
    });

    it('tanpa binding rate limit, middleware menjadi no-op', async () => {
      const res = await call('/api/v1/meta', { headers: { 'user-agent': NORMAL_UA } });
      expect(res.status).toBe(200);
    });

    it('fail-open: error pada binding rate limiter tidak menjatuhkan request', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const brokenBinding = {
        limit: vi.fn(async () => {
          throw new Error('rate limiter unavailable');
        }),
      };
      const res = await call(
        '/api/v1/meta',
        { headers: { 'user-agent': NORMAL_UA, 'cf-connecting-ip': '203.0.113.60' } },
        { RL_API: brokenBinding }
      );

      expect(res.status).toBe(200);
      expect(brokenBinding.limit).toHaveBeenCalledTimes(1);
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('preflight CORS OPTIONS tidak menghitung rate limit', async () => {
      const apiLimit = makeRateLimit(() => false);
      const res = await call(
        '/api/v1/sales',
        {
          method: 'OPTIONS',
          headers: {
            origin: 'https://teratur.co.id',
            'access-control-request-method': 'GET',
            'user-agent': NORMAL_UA,
          },
        },
        { RL_API: apiLimit.binding }
      );

      expect(res.status).toBe(204);
      expect(res.headers.get('access-control-allow-origin')).toBe('https://teratur.co.id');
      expect(apiLimit.keys).toHaveLength(0);
    });
  });

  describe('Hardening body & error JSON', () => {
    it('body JSON rusak -> 400 INVALID_JSON tanpa log error server', async () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { binding } = makeRateLimit(() => true);
      const res = await call(
        '/api/v1/auth/login',
        {
          method: 'POST',
          headers: { 'user-agent': NORMAL_UA, 'content-type': 'application/json' },
          body: '{"email":',
        },
        { RL_AUTH: binding }
      );

      expect(res.status).toBe(400);
      expect(res.headers.get('cache-control')).toBe('no-store');
      const body = (await res.json()) as any;
      expect(body.error.code).toBe('INVALID_JSON');
      expect(body.requestId).toBeTruthy();
      expect(JSON.stringify(body)).not.toMatch(/stack|SyntaxError|position/i);
      expect(errorSpy).not.toHaveBeenCalled();
      errorSpy.mockRestore();
    });

    it('body kosong pada endpoint JSON -> 400 INVALID_JSON', async () => {
      const { binding } = makeRateLimit(() => true);
      const res = await call(
        '/api/v1/auth/login',
        {
          method: 'POST',
          headers: { 'user-agent': NORMAL_UA, 'content-type': 'application/json' },
        },
        { RL_AUTH: binding }
      );

      expect(res.status).toBe(400);
      expect(((await res.json()) as any).error.code).toBe('INVALID_JSON');
    });

    it('body > 1 MB (stream tanpa Content-Length) -> 413 sebelum rate limiter', async () => {
      const { binding, keys } = makeRateLimit(() => true);
      const big = JSON.stringify({
        email: 'big@example.invalid',
        password: 'x',
        pad: 'A'.repeat(MAX_JSON_BODY_BYTES),
      });
      expect(big.length).toBeGreaterThan(MAX_JSON_BODY_BYTES);

      const res = await call(
        '/api/v1/auth/login',
        {
          method: 'POST',
          headers: { 'user-agent': NORMAL_UA, 'content-type': 'application/json' },
          body: big,
        },
        { RL_AUTH: binding }
      );

      expect(res.status).toBe(413);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      const body = (await res.json()) as any;
      expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(body.requestId).toBeTruthy();
      expect(keys).toHaveLength(0);
    });

    it('body > 1 MB dengan Content-Length -> 413 sebelum rate limiter', async () => {
      const { binding, keys } = makeRateLimit(() => true);
      const size = MAX_JSON_BODY_BYTES + 1;
      const res = await call(
        '/api/v1/auth/login',
        {
          method: 'POST',
          headers: {
            'user-agent': NORMAL_UA,
            'content-type': 'application/json',
            'content-length': String(size),
          },
          body: 'x'.repeat(size),
        },
        { RL_AUTH: binding }
      );

      expect(res.status).toBe(413);
      expect(((await res.json()) as any).error.code).toBe('PAYLOAD_TOO_LARGE');
      expect(keys).toHaveLength(0);
    });

    it('body <= 1 MB tetap diproses (bukan 413)', async () => {
      const nearLimit = JSON.stringify({
        email: 'under@example.invalid',
        password: 'x',
        pad: 'A'.repeat(MAX_JSON_BODY_BYTES - 256),
      });
      expect(nearLimit.length).toBeLessThanOrEqual(MAX_JSON_BODY_BYTES);

      const res = await call('/api/v1/meta', {
        method: 'POST',
        headers: { 'user-agent': NORMAL_UA, 'content-type': 'application/json' },
        body: nearLimit,
      });

      // /meta hanya GET; 404 membuktikan body lolos bodyLimit (bukan 413).
      expect(res.status).toBe(404);
    });
  });

  describe('Gating API docs', () => {
    it('default (ENABLE_API_DOCS tidak diset) -> /docs dan /openapi.json 404', async () => {
      for (const path of ['/docs', '/openapi.json']) {
        const res = await call(path, { headers: { 'user-agent': NORMAL_UA } });
        expect(res.status).toBe(404);
        const body = (await res.json()) as any;
        expect(body.error.code).toBe('NOT_FOUND');
      }
    });

    it('ENABLE_API_DOCS=false -> 404', async () => {
      const res = await call('/openapi.json', { headers: { 'user-agent': NORMAL_UA } }, {
        ENABLE_API_DOCS: 'false',
      });
      expect(res.status).toBe(404);
    });

    it('ENABLE_API_DOCS=true -> /openapi.json dan /docs tersedia', async () => {
      const env = { ENABLE_API_DOCS: 'true' };
      const specRes = await call('/openapi.json', { headers: { 'user-agent': NORMAL_UA } }, env);
      expect(specRes.status).toBe(200);
      const spec = (await specRes.json()) as any;
      expect(spec.openapi).toMatch(/^3\./);
      expect(spec.paths).toBeTruthy();
      expect(spec.paths['/api/v1/auth/login']).toBeTruthy();

      const docsRes = await call('/docs', { headers: { 'user-agent': NORMAL_UA } }, env);
      expect(docsRes.status).toBe(200);
      const html = await docsRes.text();
      expect(html).toContain('api-reference');
      expect(html).toContain('/openapi.json');
    });
  });

  describe('Gating POST /dev/seed', () => {
    const seedPath = '/api/v1/dev/seed';
    const postSeed = (headers: Record<string, string>, env: Record<string, unknown>) =>
      call(
        seedPath,
        {
          method: 'POST',
          headers: { 'user-agent': NORMAL_UA, ...headers },
        },
        env
      );

    it('404 bila SEED_DEMO bukan "true"', async () => {
      const res = await postSeed({ 'x-seed-secret': 'apa-saja' }, { SEED_DEMO: 'false' });
      expect(res.status).toBe(404);
      expect(((await res.json()) as any).error.code).toBe('NOT_FOUND');
    });

    it('404 bila NODE_ENV=production walau SEED_DEMO=true', async () => {
      const res = await postSeed(
        { 'x-seed-secret': 'seed-secret-123' },
        { NODE_ENV: 'production', SEED_DEMO: 'true', SEED_SECRET: 'seed-secret-123' }
      );
      expect(res.status).toBe(404);
    });

    it('401 bila secret tidak dikirim / salah / memakai JWT_ACCESS_SECRET', async () => {
      const env = { NODE_ENV: 'development', SEED_DEMO: 'true', SEED_SECRET: 'seed-secret-123' };

      const noHeader = await postSeed({}, env);
      expect(noHeader.status).toBe(401);

      const wrong = await postSeed({ 'x-seed-secret': 'salah' }, env);
      expect(wrong.status).toBe(401);

      // JWT_ACCESS_SECRET tidak boleh berlaku sebagai seed secret
      const jwtAsSeed = await postSeed({ 'x-seed-secret': JWT_SECRET }, env);
      expect(jwtAsSeed.status).toBe(401);
      expect(((await jwtAsSeed.json()) as any).error.code).toBe('UNAUTHORIZED');
    });

    it('401 bila SEED_SECRET belum diatur (tidak fallback ke secret lain)', async () => {
      const res = await postSeed(
        { 'x-seed-secret': JWT_SECRET },
        { NODE_ENV: 'development', SEED_DEMO: 'true' }
      );
      expect(res.status).toBe(401);
    });

    it('route /dev/seed dengan trailing slash tetap dikenali sebagai seed route', async () => {
      const { binding, keys } = makeRateLimit(() => false);
      const res = await call(
        '/api/dev/seed/',
        {
          method: 'POST',
          headers: { 'user-agent': NORMAL_UA, 'cf-connecting-ip': '203.0.113.99' },
        },
        { RL_SEED: binding }
      );
      expect(res.status).toBe(429);
      expect(keys).toEqual(['seed:ip:203.0.113.99']);
    });
  });

  describe('Helper', () => {
    it('timingSafeEqualString', () => {
      expect(timingSafeEqualString('abc123', 'abc123')).toBe(true);
      expect(timingSafeEqualString('abc123', 'abc124')).toBe(false);
      expect(timingSafeEqualString('abc123', 'abc12')).toBe(false);
      expect(timingSafeEqualString('', '')).toBe(true);
      expect(timingSafeEqualString('', 'a')).toBe(false);
      expect(timingSafeEqualString('rahasia-panjang', 'rahasia-pendek')).toBe(false);
    });

    it('getClientIp memprioritaskan cf-connecting-ip lalu x-forwarded-for lalu x-real-ip', () => {
      const headers = (values: Record<string, string>) => ({
        get: (name: string) => values[name.toLowerCase()],
      });
      expect(
        getClientIp(headers({ 'cf-connecting-ip': '1.1.1.1', 'x-forwarded-for': '2.2.2.2' }))
      ).toBe('1.1.1.1');
      expect(getClientIp(headers({ 'x-forwarded-for': ' 2.2.2.2 , 3.3.3.3' }))).toBe('2.2.2.2');
      expect(getClientIp(headers({ 'x-real-ip': '4.4.4.4' }))).toBe('4.4.4.4');
      expect(getClientIp(headers({}))).toBe('unknown');
    });

    it('isAuthRoute & isSeedRoute', () => {
      expect(isAuthRoute('/api/v1/auth/login')).toBe(true);
      expect(isAuthRoute('/api/auth/login')).toBe(true);
      expect(isAuthRoute('/api/v1/auth')).toBe(true);
      expect(isAuthRoute('/api/v1/authorize')).toBe(false);
      expect(isAuthRoute('/api/v1/sales')).toBe(false);
      expect(isSeedRoute('/api/v1/dev/seed')).toBe(true);
      expect(isSeedRoute('/api/dev/seed/')).toBe(true);
      expect(isSeedRoute('/api/v1/dev/seed/other')).toBe(false);
    });
  });
});
