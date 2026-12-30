import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { generateOpenApiDocument } from '../src/docs/openapi.js';
import {
  createTestDatabase,
  createTestBindings,
  requestApp,
  seedTenant,
  type TestDbContext,
} from './helpers/test-env.js';
import type { Bindings } from '../src/types/hono.js';

describe('Conformance: OpenAPI 3.1 Specification & Runtime Contract', () => {
  let tdb: TestDbContext;
  let env: Bindings;

  beforeEach(() => {
    tdb = createTestDatabase();
    env = createTestBindings(tdb.d1, { ENABLE_API_DOCS: 'true' });
  });

  afterEach(() => {
    tdb.close();
  });

  it('Dokumen OpenAPI 3.1 valid dan /openapi.json mengembalikan spesifikasi yang identik', async () => {
    const doc = generateOpenApiDocument();
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.title).toBe('Teratur Backend API');
    expect(doc.components?.securitySchemes?.bearerAuth).toBeDefined();
    expect(doc.components?.schemas?.ErrorResponse).toBeDefined();
    expect(doc.components?.schemas?.SuccessEnvelope).toBeDefined();
    expect(doc.components?.schemas?.HealthResponse).toBeDefined();

    const res = await requestApp(env, '/openapi.json');
    expect(res.status).toBe(200);
    const liveDoc = (await res.json()) as any;
    expect(liveDoc.openapi).toBe('3.1.0');
    expect(Object.keys(liveDoc.paths ?? {})).toEqual(Object.keys(doc.paths ?? {}));
  });

  it('Seluruh modul utama tercantum di OpenAPI paths dan route terproteksi memiliki bearerAuth', () => {
    const doc = generateOpenApiDocument();
    const paths = Object.keys(doc.paths ?? {});

    const expectedPaths = [
      '/healthz',
      '/api/v1/auth/login',
      '/api/v1/auth/register',
      '/api/v1/me',
      '/api/v1/organizations/current',
      '/api/v1/outlets',
      '/api/v1/ingredients',
      '/api/v1/products',
      '/api/v1/inventory',
      '/api/v1/sales',
      '/api/v1/pos/menu',
      '/api/v1/shifts',
      '/api/v1/expenses',
      '/api/v1/dashboard',
      '/api/v1/reports/stock',
      '/api/v1/ai/chat',
      '/api/v1/ai/help',
    ];

    for (const p of expectedPaths) {
      expect(paths).toContain(p);
    }

    // Pastikan setiap operasi di /api/v1/* selain /api/v1/auth/* dan /api/v1/meta memiliki security
    for (const [pathKey, pathItem] of Object.entries(doc.paths ?? {})) {
      if (!pathKey.startsWith('/api/v1/')) continue;
      if (pathKey.startsWith('/api/v1/auth/') && pathKey !== '/api/v1/auth/change-password') {
        continue;
      }
      if (pathKey === '/api/v1/meta') continue;

      for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
        const op = (pathItem as Record<string, any>)[method];
        if (!op) continue;
        expect(op.security, `${method.toUpperCase()} ${pathKey} harus punya security`).toBeDefined();
      }
    }
  });

  it('Kontrak ErrorResponse (401, 400 VALIDATION_ERROR, 400 INVALID_JSON, 404 NOT_FOUND) sesuai schema OpenAPI', async () => {
    const tenant = await seedTenant(tdb, { suffix: 'a' });

    // 401 Unauthorized pada route terproteksi
    const r401 = await requestApp(env, '/api/v1/me');
    expect(r401.status).toBe(401);
    const b401 = (await r401.json()) as any;
    expect(b401).toMatchObject({
      error: { code: expect.any(String), message: expect.any(String) },
      requestId: expect.any(String),
    });

    // 400 VALIDATION_ERROR (Zod)
    const r400 = await requestApp(env, '/api/v1/ingredients', {
      method: 'POST',
      headers: tenant.headers,
      body: JSON.stringify({ name: '' }),
    });
    expect(r400.status).toBe(400);
    const b400 = (await r400.json()) as any;
    expect(b400.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(b400.error.details)).toBe(true);
    expect(typeof b400.requestId).toBe('string');

    // 400 INVALID_JSON
    const rJson = await requestApp(env, '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{bad',
    });
    expect(rJson.status).toBe(400);
    expect(((await rJson.json()) as any).error.code).toBe('INVALID_JSON');

    // 404 NOT_FOUND
    const r404 = await requestApp(env, '/api/v1/tidak-ada');
    expect(r404.status).toBe(404);
    const b404 = (await r404.json()) as any;
    expect(b404.error.code).toBe('NOT_FOUND');
    expect(typeof b404.requestId).toBe('string');
  });

  it('Kontrak SuccessEnvelope & Idempotency-Key pada endpoint mutasi POS/Sales', async () => {
    const tenant = await seedTenant(tdb, { suffix: 'a' });

    // SuccessEnvelope pada /api/v1/meta
    const metaRes = await requestApp(env, '/api/v1/meta');
    expect(metaRes.status).toBe(200);
    const metaBody = (await metaRes.json()) as any;
    expect(metaBody.data).toMatchObject({ timezone: 'Asia/Makassar', currency: 'IDR', apiVersion: 'v1' });
    expect(typeof metaBody.requestId).toBe('string');

    // POST /api/v1/sales tanpa Idempotency-Key harus ditolak 400 IDEMPOTENCY_KEY_REQUIRED
    const noIdemRes = await requestApp(env, '/api/v1/sales', {
      method: 'POST',
      headers: tenant.headers,
      body: JSON.stringify({
        orderType: 'dine_in',
        paymentMethod: 'cash',
        items: [{ productId: crypto.randomUUID(), qty: 1 }],
      }),
    });
    expect(noIdemRes.status).toBe(400);
    expect(((await noIdemRes.json()) as any).error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });
});
