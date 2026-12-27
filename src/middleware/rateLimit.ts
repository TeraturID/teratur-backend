import type { MiddlewareHandler } from 'hono';
import type { AppEnv, Bindings } from '../types/hono.js';

type RateLimitBinding = NonNullable<Bindings['RL_API']>;

/**
 * Cloudflare Rate Limiting binding hanya menerima periode 10 atau 60 detik
 * dan tidak mengembalikan waktu reset. Nilai ini harus sama dengan `period`
 * pada binding di wrangler.jsonc (RL_AUTH / RL_API / RL_SEED).
 */
export const RATE_LIMIT_RETRY_AFTER_SECONDS = 60;

const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (const byte of bytes) hex += byte.toString(16).padStart(2, '0');
  return hex;
};

/**
 * Identitas klien untuk kunci rate limit.
 * `cf-connecting-ip` diisi Cloudflare dan tidak bisa dipalsukan dari luar;
 * fallback hanya untuk pengujian / local dev.
 */
export const getClientIp = (headers: { get(name: string): string | undefined }): string => {
  const cfIp = headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;

  const forwarded = headers.get('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }

  const realIp = headers.get('x-real-ip')?.trim();
  return realIp || 'unknown';
};

export const isAuthRoute = (path: string): boolean =>
  /^\/api(?:\/v1)?\/auth(?:\/|$)/i.test(path);

export const isSeedRoute = (path: string): boolean =>
  /^\/api(?:\/v1)?\/dev\/seed\/?$/i.test(path);

const isExemptRoute = (path: string): boolean =>
  path === '/health' || path === '/healthz' || path === '/robots.txt';

/**
 * Mengambil identitas (email / registrationId / hash refresh token) dari body
 * JSON untuk rate limit per identitas. Hono meng-cache body sehingga aman
 * dipanggil sebelum handler. Content-Type sengaja tidak diperiksa: route auth
 * mem-parse body sebagai JSON apa pun header-nya, sehingga penyerang tidak bisa
 * melewati limit identitas dengan mengirim `Content-Type: text/plain`.
 * Body non-JSON atau rusak diabaikan (limit IP tetap jalan).
 */
export const extractAuthIdentityKey = async (req: {
  method: string;
  header(name: string): string | undefined;
  json(): Promise<unknown>;
}): Promise<string | null> => {
  if (req.method.toUpperCase() !== 'POST') return null;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return null;
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const payload = body as Record<string, unknown>;

  if (typeof payload.email === 'string' && payload.email.trim().length > 0) {
    return `email:${payload.email.trim().toLowerCase()}`;
  }
  if (typeof payload.registrationId === 'string' && payload.registrationId.trim().length > 0) {
    return `reg:${payload.registrationId.trim()}`;
  }
  if (typeof payload.refreshToken === 'string' && payload.refreshToken.length > 0) {
    return `rt:${await sha256Hex(payload.refreshToken)}`;
  }

  return null;
};

const checkLimit = async (
  binding: RateLimitBinding,
  key: string
): Promise<boolean> => {
  try {
    const outcome = await binding.limit({ key });
    return outcome.success;
  } catch (err) {
    // Fail-open: gangguan binding rate limiter tidak boleh menjatuhkan seluruh API.
    console.warn(
      JSON.stringify({
        level: 'warn',
        message: 'Rate limit binding error, request diloloskan',
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return true;
  }
};

const tooManyRequests = (
  c: Parameters<MiddlewareHandler<AppEnv>>[0],
  message: string
) => {
  c.header('Retry-After', String(RATE_LIMIT_RETRY_AFTER_SECONDS));
  // Respons 429 keluar sebelum middleware /api/* (yang biasanya memasang no-store).
  c.header('Cache-Control', 'no-store');
  return c.json(
    {
      error: {
        code: 'RATE_LIMITED',
        message,
      },
      requestId: c.get('requestId') ?? 'unknown',
    },
    429
  );
};

/**
 * Rate limit aplikasi berbasis Cloudflare Rate Limiting binding (tanpa D1/KV).
 * - `/api/*\/auth/*` : RL_AUTH per IP + per identitas (email/registrationId/refresh token)
 * - `/api/*\/dev/seed`: RL_SEED per IP
 * - path lain        : RL_API per IP
 * - `/health`, `/healthz`, `/robots.txt` dikecualikan.
 * Bila binding tidak tersedia (test/local dev) middleware menjadi no-op.
 */
export const rateLimit: MiddlewareHandler<AppEnv> = async (c, next) => {
  const path = c.req.path;
  if (isExemptRoute(path)) {
    await next();
    return;
  }

  const ip = getClientIp({
    get: (name) => c.req.header(name),
  });

  if (isSeedRoute(path)) {
    const binding = c.env.RL_SEED;
    if (!binding) {
      await next();
      return;
    }
    const allowed = await checkLimit(binding, `seed:ip:${ip}`);
    if (!allowed) {
      return tooManyRequests(c, 'Terlalu banyak percobaan seed. Coba lagi nanti.');
    }
    await next();
    return;
  }

  if (isAuthRoute(path)) {
    const binding = c.env.RL_AUTH;
    if (!binding) {
      await next();
      return;
    }

    const ipAllowed = await checkLimit(binding, `auth:ip:${ip}`);
    if (!ipAllowed) {
      return tooManyRequests(c, 'Terlalu banyak percobaan autentikasi. Coba lagi nanti.');
    }

    const identityKey = await extractAuthIdentityKey(c.req);
    if (identityKey) {
      const identityAllowed = await checkLimit(binding, `auth:id:${identityKey}`);
      if (!identityAllowed) {
        return tooManyRequests(c, 'Terlalu banyak percobaan untuk akun ini. Coba lagi nanti.');
      }
    }

    await next();
    return;
  }

  const binding = c.env.RL_API;
  if (!binding) {
    await next();
    return;
  }

  const allowed = await checkLimit(binding, `api:ip:${ip}`);
  if (!allowed) {
    return tooManyRequests(c, 'Terlalu banyak permintaan. Coba lagi nanti.');
  }

  await next();
};
