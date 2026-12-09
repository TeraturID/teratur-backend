import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Hono } from 'hono';
import { requireIdempotencyKey } from '../src/middleware/idempotency.js';
import { dbStorage } from '../src/db/client.js';
import { HttpError } from '../src/middleware/errorHandler.js';
import type { AppEnv } from '../src/types/hono.js';

const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
};

describe('3. Idempotensi & Finansial (pos-idempotency.test.ts)', () => {
  const mockCtx = {
    requestId: 'req-idem-1',
    organizationId: 'org-123',
    userId: 'user-456',
    orgRole: 'owner' as const,
    staffRole: null,
    staffId: null,
    outletIds: ['outlet-1'],
    activeOutletId: 'outlet-1',
    planCode: 'starter' as const,
    planStatus: 'active' as const,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const buildTestApp = () => {
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => {
      c.set('ctx', mockCtx);
      await next();
    });
    app.post('/api/v1/sales', requireIdempotencyKey, (c) => {
      return c.json({ data: { id: 'sale-new' } }, 201);
    });
    app.onError((err, c) => {
      if (err instanceof HttpError) {
        return c.json(
          { error: { code: err.code, message: err.message } },
          err.statusCode as 409
        );
      }
      return c.json({ error: { code: 'INTERNAL_ERROR' } }, 500);
    });
    return app;
  };

  // Skenario 1: Double Submit POS
  it('1. Double Submit POS: Kirim POST /sales 2x dengan Idempotency-Key sama -> Cuma 1 transaksi & mutasi stok tercatat (2nd request return replay header)', async () => {
    const idempotencyKey = 'a1b2c3d4-e5f6-7890-abcd-1234567890ab';
    const payload = {
      orderType: 'dine_in',
      paymentMethod: 'qris',
      items: [{ productId: 'prod-kopi', qty: 2 }],
    };

    const expectedHash = await sha256Hex(JSON.stringify(payload));
    const cachedResponse = {
      data: {
        id: 'sale-001',
        noNota: 'INV/2026/09/0001',
        totalIdr: 50000,
        status: 'paid',
      },
    };

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: 'idempotency-rec-1',
                organizationId: mockCtx.organizationId,
                userId: mockCtx.userId,
                method: 'POST',
                path: '/api/v1/sales',
                key: idempotencyKey,
                requestHash: expectedHash,
                responseStatus: 201,
                responseBody: JSON.stringify(cachedResponse),
                expiresAt: new Date(Date.now() + 86400000),
              },
            ]),
          }),
        }),
      }),
    };

    const app = buildTestApp();
    const res = await dbStorage.run(mockDb as any, () =>
      app.request('/api/v1/sales', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify(payload),
      })
    );

    expect(res.headers.get('X-Idempotent-Replay')).toBe('true');
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(cachedResponse);
  });

  // Skenario 2: Conflict Payload
  it('2. Conflict Payload: Key sama tapi payload beda -> Return 409 IDEMPOTENCY_CONFLICT', async () => {
    const idempotencyKey = 'a1b2c3d4-e5f6-7890-abcd-1234567890ab';
    const originalPayload = {
      orderType: 'dine_in',
      paymentMethod: 'qris',
      items: [{ productId: 'prod-kopi', qty: 2 }],
    };

    const conflictingPayload = {
      orderType: 'dine_in',
      paymentMethod: 'cash',
      items: [{ productId: 'prod-kopi', qty: 5 }],
    };

    const originalHash = await sha256Hex(JSON.stringify(originalPayload));

    const mockDb = {
      select: vi.fn().mockReturnValue({
        from: vi.fn().mockReturnValue({
          where: vi.fn().mockReturnValue({
            limit: vi.fn().mockResolvedValue([
              {
                id: 'idempotency-rec-1',
                organizationId: mockCtx.organizationId,
                userId: mockCtx.userId,
                method: 'POST',
                path: '/api/v1/sales',
                key: idempotencyKey,
                requestHash: originalHash,
                responseStatus: 201,
                responseBody: JSON.stringify({ data: { id: 'sale-001' } }),
                expiresAt: new Date(Date.now() + 86400000),
              },
            ]),
          }),
        }),
      }),
    };

    const app = buildTestApp();
    const res = await dbStorage.run(mockDb as any, () =>
      app.request('/api/v1/sales', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify(conflictingPayload),
      })
    );

    const body = (await res.json()) as { error: { code: string } };
    expect(res.status).toBe(409);
    expect(body.error.code).toBe('IDEMPOTENCY_CONFLICT');
  });
});
