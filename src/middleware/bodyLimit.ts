import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppEnv } from '../types/hono.js';

/**
 * Batas ukuran body JSON API (1 MB): cukup longgar untuk payload wajar, tetapi
 * mencegah body raksasa diparse rate limiter, handler, maupun dikirim ke D1.
 */
export const MAX_JSON_BODY_BYTES = 1024 * 1024;

/**
 * Menolak body `/api/*` yang melebihi 1 MB dengan 413 JSON sebelum rate limiter
 * membaca body (untuk rate limit identitas) dan sebelum handler/D1.
 * Request dengan `Content-Length` besar ditolak tanpa membaca body; body chunked
 * dihitung streaming dan dihentikan begitu melewati batas.
 */
export const apiBodyLimit: MiddlewareHandler<AppEnv> = bodyLimit({
  maxSize: MAX_JSON_BODY_BYTES,
  onError: (c) => {
    const reqId = c.get('requestId') ?? 'unknown';
    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Ukuran body request melebihi batas 1 MB',
        },
        requestId: reqId,
      },
      413
    );
  },
});
