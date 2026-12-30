import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import {
  createTestDatabase,
  createTestBindings,
  requestApp,
  seedTenant,
  type TestDbContext,
} from './helpers/test-env.js';
import type { Bindings } from '../src/types/hono.js';

describe('Integration: HTTP Worker + In-Memory D1 SQLite', () => {
  let tdb: TestDbContext;
  let env: Bindings;

  beforeEach(() => {
    tdb = createTestDatabase();
    env = createTestBindings(tdb.d1);
  });

  afterEach(() => {
    tdb.close();
  });

  it('Health, security headers, robots.txt, docs/seed gating, dan body limit > 1MB', async () => {
    const healthRes = await requestApp(env, '/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(healthRes.headers.get('x-request-id')).toBeTruthy();

    const robotsRes = await requestApp(env, '/robots.txt');
    expect(robotsRes.status).toBe(200);
    expect(await robotsRes.text()).toContain('Disallow: /');

    // Docs & /dev/seed nonaktif by default
    expect((await requestApp(env, '/docs')).status).toBe(404);
    expect((await requestApp(env, '/openapi.json')).status).toBe(404);
    expect((await requestApp(env, '/api/v1/dev/seed', { method: 'POST' })).status).toBe(404);

    // Docs aktif jika ENABLE_API_DOCS === 'true'
    const docsEnv = createTestBindings(tdb.d1, { ENABLE_API_DOCS: 'true' });
    expect((await requestApp(docsEnv, '/openapi.json')).status).toBe(200);

    // Body JSON rusak -> 400 INVALID_JSON
    const badJsonRes = await requestApp(env, '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    expect(badJsonRes.status).toBe(400);
    expect((await badJsonRes.json() as any).error.code).toBe('INVALID_JSON');

    // Body > 1 MB -> 413
    const hugeBody = JSON.stringify({ data: 'x'.repeat(1024 * 1024 + 64) });
    const hugeRes = await requestApp(env, '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: hugeBody,
    });
    expect(hugeRes.status).toBe(413);
  });

  it('Auth flow: login berhasil, /me mengembalikan konteks tenant, password salah ditolak 401', async () => {
    const tenant = await seedTenant(tdb, { suffix: 'a' });

    // Login valid
    const loginRes = await requestApp(env, '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner-a@teratur.test',
        password: 'password123',
      }),
    });
    expect(loginRes.status).toBe(200);
    const loginBody = (await loginRes.json()) as any;
    expect(loginBody.data.accessToken).toBeTruthy();
    expect(loginBody.data.refreshToken).toBeTruthy();

    // GET /me memakai token hasil login
    const meRes = await requestApp(env, '/api/v1/me', {
      headers: { Authorization: `Bearer ${loginBody.data.accessToken}` },
    });
    expect(meRes.status).toBe(200);
    const meBody = (await meRes.json()) as any;
    expect(meBody.data.id).toBe(tenant.userId);
    expect(meBody.data.email).toBe('owner-a@teratur.test');

    // Password salah -> 401
    const badLogin = await requestApp(env, '/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: 'owner-a@teratur.test',
        password: 'wrong-password',
      }),
    });
    expect(badLogin.status).toBe(401);

    // Refresh token -> accessToken baru
    const refreshRes = await requestApp(env, '/api/v1/auth/refresh', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken: loginBody.data.refreshToken }),
    });
    expect(refreshRes.status).toBe(200);
    const refreshBody = (await refreshRes.json()) as any;
    expect(refreshBody.data.accessToken).toBeTruthy();
  });

  it('Tenant isolation: Org B tidak bisa mengakses bahan baku atau penjualan milik Org A', async () => {
    const tenantA = await seedTenant(tdb, { suffix: 'a' });
    const tenantB = await seedTenant(tdb, { suffix: 'b' });

    // Org A buat bahan baku
    const ingRes = await requestApp(env, '/api/v1/ingredients', {
      method: 'POST',
      headers: tenantA.headers,
      body: JSON.stringify({
        sku: 'ING-KOPI-01',
        name: 'Biji Kopi Arabika',
        category: 'coffee_bean',
        uom: 'gram',
        purchaseUnitCost: 150,
        minStock: 500,
      }),
    });
    expect(ingRes.status).toBe(201);
    const ingId = ((await ingRes.json()) as any).data.id;

    // Org B list ingredients -> kosong
    const listB = await requestApp(env, '/api/v1/ingredients', {
      headers: tenantB.headers,
    });
    expect(listB.status).toBe(200);
    expect(((await listB.json()) as any).data).toHaveLength(0);

    // Org B coba update ingredient milik Org A -> 404
    const patchB = await requestApp(env, `/api/v1/ingredients/${ingId}`, {
      method: 'PATCH',
      headers: tenantB.headers,
      body: JSON.stringify({ name: 'Dibajak Org B' }),
    });
    expect(patchB.status).toBe(404);
  });

  it('End-to-End Inventory, Shift, POS Sale (Idempotency), Cancel Sale, Report & Dashboard', async () => {
    const tenant = await seedTenant(tdb, { suffix: 'a', plan: 'pro' });

    // 1. Buat bahan baku
    const ingRes = await requestApp(env, '/api/v1/ingredients', {
      method: 'POST',
      headers: tenant.headers,
      body: JSON.stringify({
        sku: 'ING-SUSU-01',
        name: 'Susu Fresh Milk',
        category: 'dairy',
        uom: 'ml',
        purchaseUnitCost: 20,
        minStock: 500,
      }),
    });
    expect(ingRes.status).toBe(201);
    const ingId = ((await ingRes.json()) as any).data.id as string;

    // 2. Tambah stok masuk 2000 ml @ Rp 20
    const adjRes = await requestApp(env, '/api/v1/inventory/adjustments', {
      method: 'POST',
      headers: tenant.headers,
      body: JSON.stringify({
        itemType: 'ingredient',
        itemId: ingId,
        warehouseId: tenant.warehouseId,
        direction: 'in',
        qty: 2000,
        unitCost: 20,
        notes: 'Stok awal test',
      }),
    });
    expect(adjRes.status).toBe(201);

    // 3. Buat produk dengan resep 200 ml susu (HPP = 200 * 20 = 4000)
    const prodRes = await requestApp(env, '/api/v1/products', {
      method: 'POST',
      headers: tenant.headers,
      body: JSON.stringify({
        sku: 'PRD-KOPI-01',
        name: 'Kopi Susu Test',
        category: 'Coffee',
        sellingPriceIdr: 22000,
        kind: 'made_to_order',
        recipe: [{ componentType: 'ingredient', componentId: ingId, qty: 200 }],
      }),
    });
    expect(prodRes.status).toBe(201);
    const prodId = ((await prodRes.json()) as any).data.id as string;

    // 4. Buka shift kasir
    const shiftRes = await requestApp(env, '/api/v1/shifts/open', {
      method: 'POST',
      headers: tenant.headers,
      body: JSON.stringify({ startingCashIdr: 500000, shiftName: 'morning' }),
    });
    expect(shiftRes.status).toBe(201);

    // 5. Buat penjualan dengan Idempotency-Key (beli 2 cup -> potong stok 400 ml -> sisa 1600 ml)
    const idempKey = crypto.randomUUID();
    const salePayload = JSON.stringify({
      orderType: 'dine_in',
      paymentMethod: 'qris',
      items: [{ productId: prodId, qty: 2 }],
    });

    const saleRes1 = await requestApp(env, '/api/v1/sales', {
      method: 'POST',
      headers: { ...tenant.headers, 'Idempotency-Key': idempKey },
      body: salePayload,
    });
    expect(saleRes1.status).toBe(201);
    const sale1 = ((await saleRes1.json()) as any).data;
    expect(sale1.totalIdr).toBe(44000);

    // Replay dengan Idempotency-Key yang sama -> mengembalikan hasil sama tanpa potong stok ulang
    const saleRes2 = await requestApp(env, '/api/v1/sales', {
      method: 'POST',
      headers: { ...tenant.headers, 'Idempotency-Key': idempKey },
      body: salePayload,
    });
    expect([200, 201]).toContain(saleRes2.status);
    const sale2 = ((await saleRes2.json()) as any).data;
    expect(sale2.id).toBe(sale1.id);

    // Verifikasi stok tersisa 1600 ml di laporan stok
    const stockRep1 = await requestApp(env, '/api/v1/reports/stock', {
      headers: tenant.headers,
    });
    expect(stockRep1.status).toBe(200);
    const stockRows1 = ((await stockRep1.json()) as any).data;
    const susuRow1 = stockRows1.find((r: any) => r.id === ingId);
    expect(Number(susuRow1.stokAkhir)).toBe(1600);

    // 6. List sales
    const listSalesRes = await requestApp(env, '/api/v1/sales', {
      headers: tenant.headers,
    });
    expect(listSalesRes.status).toBe(200);
    expect(((await listSalesRes.json()) as any).data).toHaveLength(1);

    // 7. Cancel sale -> stok kembali menjadi 2000 ml
    const cancelRes = await requestApp(env, `/api/v1/sales/${sale1.id}/cancel`, {
      method: 'POST',
      headers: tenant.headers,
    });
    expect(cancelRes.status).toBe(200);

    const stockRep2 = await requestApp(env, '/api/v1/reports/stock', {
      headers: tenant.headers,
    });
    const stockRows2 = ((await stockRep2.json()) as any).data;
    const susuRow2 = stockRows2.find((r: any) => r.id === ingId);
    expect(Number(susuRow2.stokAkhir)).toBe(2000);

    // 8. Dashboard endpoint
    const dashRes = await requestApp(env, '/api/v1/dashboard', {
      headers: tenant.headers,
    });
    expect(dashRes.status).toBe(200);
    const dashBody = ((await dashRes.json()) as any).data;
    expect(dashBody.kpis).toBeDefined();
  });

  it('AI Agents: /api/v1/ai/chat dan /api/v1/ai/help memakai fallback lokal saat RAG_SERVICE_URL kosong', async () => {
    const tenant = await seedTenant(tdb, { suffix: 'a', plan: 'pro' });

    const helpRes = await requestApp(env, '/api/v1/ai/help', {
      method: 'POST',
      headers: tenant.headers,
      body: JSON.stringify({ question: 'Bagaimana cara menambah pengeluaran?' }),
    });
    expect(helpRes.status).toBe(200);
    const helpBody = ((await helpRes.json()) as any).data;
    expect(helpBody.answer).toBeTruthy();

    const chatRes = await requestApp(env, '/api/v1/ai/chat', {
      method: 'POST',
      headers: tenant.headers,
      body: JSON.stringify({ message: 'Ringkas kondisi bisnis saya hari ini' }),
    });
    expect(chatRes.status).toBe(200);
    const chatBody = ((await chatRes.json()) as any).data;
    expect(chatBody.conversationId).toBeTruthy();
    expect(chatBody.reply ?? chatBody.answer ?? chatBody.message).toBeTruthy();
  });
});
