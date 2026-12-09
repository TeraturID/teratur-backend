import type { MiddlewareHandler } from 'hono';
import { db } from '../db/client.js';
import { idempotencyKeys } from '../db/schema/ops.js';
import { HttpError } from './errorHandler.js';
import { eq, and, gt } from 'drizzle-orm';
import type { AppEnv } from '../types/hono.js';

const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};

export const requireIdempotencyKey: MiddlewareHandler<AppEnv> = async (c, next) => {
  const key = c.req.header('idempotency-key');

  if (!key) {
    throw new HttpError(
      400,
      'IDEMPOTENCY_KEY_REQUIRED',
      'Header Idempotency-Key wajib diisi'
    );
  }

  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(key)) {
    throw new HttpError(
      400,
      'INVALID_IDEMPOTENCY_KEY',
      'Header Idempotency-Key harus berupa UUID yang valid'
    );
  }

  const ctx = c.get('ctx');
  if (!ctx) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Pengguna belum terautentikasi');
  }

  const rawBody = await c.req.raw.clone().text().catch(() => '');
  let canonicalBody = '{}';
  if (rawBody) {
    try {
      canonicalBody = JSON.stringify(JSON.parse(rawBody));
    } catch {
      canonicalBody = rawBody;
    }
  }
  const requestHash = await sha256Hex(canonicalBody);
  const url = new URL(c.req.url);
  const path = `${url.pathname}${url.search}`;
  const method = c.req.method.toUpperCase();

  const existing = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.organizationId, ctx.organizationId),
        eq(idempotencyKeys.userId, ctx.userId),
        eq(idempotencyKeys.method, method),
        eq(idempotencyKeys.path, path),
        eq(idempotencyKeys.key, key),
        gt(idempotencyKeys.expiresAt, new Date())
      )
    )
    .limit(1);

  if (existing.length > 0) {
    const record = existing[0]!;
    if (record.responseStatus === 0) {
      throw new HttpError(
        409,
        'REQUEST_IN_PROGRESS',
        'Permintaan dengan Idempotency-Key yang sama sedang diproses'
      );
    }
    if (record.requestHash === requestHash) {
      c.header('X-Idempotent-Replay', 'true');
      return c.json(JSON.parse(record.responseBody), record.responseStatus as 200);
    }
    throw new HttpError(
      409,
      'IDEMPOTENCY_CONFLICT',
      'Idempotency-Key sudah digunakan dengan payload berbeda'
    );
  }

  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
  let reserved = false;
  try {
    await db.insert(idempotencyKeys).values({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      method,
      path,
      key,
      requestHash,
      responseStatus: 0,
      responseBody: '',
      expiresAt,
    });
    reserved = true;
  } catch {
    const retryExisting = await db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.organizationId, ctx.organizationId),
          eq(idempotencyKeys.userId, ctx.userId),
          eq(idempotencyKeys.method, method),
          eq(idempotencyKeys.path, path),
          eq(idempotencyKeys.key, key),
          gt(idempotencyKeys.expiresAt, new Date())
        )
      )
      .limit(1);

    if (retryExisting.length > 0) {
      const record = retryExisting[0]!;
      if (record.responseStatus === 0) {
        throw new HttpError(
          409,
          'REQUEST_IN_PROGRESS',
          'Permintaan dengan Idempotency-Key yang sama sedang diproses'
        );
      }
      if (record.requestHash === requestHash) {
        c.header('X-Idempotent-Replay', 'true');
        return c.json(JSON.parse(record.responseBody), record.responseStatus as 200);
      }
      throw new HttpError(
        409,
        'IDEMPOTENCY_CONFLICT',
        'Idempotency-Key sudah digunakan dengan payload berbeda'
      );
    }
  }

  await next();

  const statusCode = c.res.status;
  if (statusCode >= 200 && statusCode < 300) {
    const responseText = await c.res.clone().text();
    const savePromise = reserved
      ? db
          .update(idempotencyKeys)
          .set({
            responseStatus: statusCode,
            responseBody: responseText,
          })
          .where(
            and(
              eq(idempotencyKeys.organizationId, ctx.organizationId),
              eq(idempotencyKeys.userId, ctx.userId),
              eq(idempotencyKeys.method, method),
              eq(idempotencyKeys.path, path),
              eq(idempotencyKeys.key, key)
            )
          )
      : db.insert(idempotencyKeys).values({
          organizationId: ctx.organizationId,
          userId: ctx.userId,
          method,
          path,
          key,
          requestHash,
          responseStatus: statusCode,
          responseBody: responseText,
          expiresAt,
        });

    try {
      c.executionCtx.waitUntil(savePromise.catch(() => {}));
    } catch {
      await savePromise.catch(() => {});
    }
  } else if (reserved) {
    const cleanupPromise = db
      .delete(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.organizationId, ctx.organizationId),
          eq(idempotencyKeys.userId, ctx.userId),
          eq(idempotencyKeys.method, method),
          eq(idempotencyKeys.path, path),
          eq(idempotencyKeys.key, key),
          eq(idempotencyKeys.responseStatus, 0)
        )
      );

    try {
      c.executionCtx.waitUntil(cleanupPromise.catch(() => {}));
    } catch {
      await cleanupPromise.catch(() => {});
    }
  }
};
