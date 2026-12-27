import { describe, it, expect, afterEach, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from './helpers/sqlite-d1.js';
import {
  BASE_TS,
  seedBalance,
  seedIngredient,
  seedOrganization,
  seedOutlet,
  seedProduct,
  seedStaff,
  seedUser,
  seedWarehouse,
} from './helpers/fixtures.js';
import { dbStorage } from '../src/db/client.js';
import { aiRepo } from '../src/modules/ai/ai.repo.js';
import { aiService, resolveCapabilities } from '../src/modules/ai/ai.service.js';
import { aiChatSchema, aiHelpSchema } from '../src/modules/ai/ai.schemas.js';
import { generateAccessToken } from '../src/lib/jwt.js';
import { getWitaDateString } from '../src/lib/time.js';
import worker from '../src/worker.js';
import type { RequestContext } from '../src/types/hono.js';

const openDbs: TestDatabase[] = [];
afterEach(() => {
  while (openDbs.length > 0) openDbs.pop()!.close();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const JWT_SECRET = 'test_jwt_access_secret_minimum_32_characters_long';

const newDb = (): TestDatabase => {
  const t = createTestDatabase();
  openDbs.push(t);
  return t;
};

const insertSubscription = (
  t: TestDatabase,
  row: { id: string; orgId: string; planCode?: string; status?: string }
) => {
  t.insert('subscriptions', {
    id: row.id,
    organization_id: row.orgId,
    plan_code: row.planCode ?? 'growth',
    status: row.status ?? 'active',
    trial_ends_at: null,
    current_period_end: null,
    outlet_limit: 1,
    created_at: BASE_TS,
    updated_at: BASE_TS,
  });
};

const insertMember = (
  t: TestDatabase,
  row: { id: string; orgId: string; userId: string; role: 'owner' | 'admin' | 'staff' }
) => {
  t.insert('organization_members', {
    id: row.id,
    organization_id: row.orgId,
    user_id: row.userId,
    org_role: row.role,
    default_outlet_id: null,
    created_at: BASE_TS,
  });
};

const insertSupplier = (t: TestDatabase, id: string, orgId: string, name: string) => {
  t.insert('suppliers', {
    id,
    organization_id: orgId,
    name,
    phone: '081200000001',
    email: null,
    notes: null,
    is_active: 1,
    deleted_at: null,
    created_at: BASE_TS,
    updated_at: BASE_TS,
  });
};

const insertRecipeLine = (
  t: TestDatabase,
  row: { id: string; orgId: string; productId: string; componentId: string; qty: number }
) => {
  t.insert('recipe_lines', {
    id: row.id,
    organization_id: row.orgId,
    product_id: row.productId,
    component_type: 'ingredient',
    component_id: row.componentId,
    qty: row.qty,
    sort_order: 0,
  });
};

const insertExpense = (
  t: TestDatabase,
  row: {
    id: string;
    orgId: string;
    outletId: string;
    date: string;
    category: string;
    totalIdr: number;
    name?: string;
  }
) => {
  t.insert('expenses', {
    id: row.id,
    organization_id: row.orgId,
    outlet_id: row.outletId,
    date: row.date,
    name: row.name ?? 'Belanja',
    category: row.category,
    qty: 1,
    uom: 'pcs',
    unit_price_idr: row.totalIdr,
    total_idr: row.totalIdr,
    supplier_id: null,
    supplier_name: null,
    payment_method: 'cash',
    pay_status: 'paid',
    notes: null,
    counted_in_cogs: 0,
    input_method: 'MANUAL',
    receipt_image_url: null,
    receipt_confidence: null,
    receipt_number: null,
    created_at: BASE_TS,
    updated_at: BASE_TS,
  });
};

const insertDailyMetric = (
  t: TestDatabase,
  row: {
    id: string;
    orgId: string;
    outletId: string;
    date: string;
    omsetNet: number;
    cogs?: number;
    opex?: number;
    waste?: number;
    trx?: number;
  }
) => {
  t.insert('daily_metrics', {
    id: row.id,
    organization_id: row.orgId,
    outlet_id: row.outletId,
    date: row.date,
    omset_net_idr: row.omsetNet,
    omset_gross_idr: row.omsetNet,
    cogs_idr: row.cogs ?? 0,
    opex_idr: row.opex ?? 0,
    waste_idr: row.waste ?? 0,
    trx_count: row.trx ?? 1,
    updated_at: BASE_TS,
  });
};

const ctxFor = (overrides: Partial<RequestContext> = {}): RequestContext => ({
  requestId: 'req-ai-test',
  userId: 'u-owner',
  organizationId: 'org-a',
  orgRole: 'owner',
  staffRole: null,
  staffId: null,
  outletIds: ['out-a1', 'out-a2'],
  activeOutletId: 'out-a1',
  planCode: 'growth',
  planStatus: 'active',
  ...overrides,
});

const jsonResponse = (body: unknown, status: number = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const stubFetch = (
  handler: (url: string, init: RequestInit | undefined) => Response | Promise<Response>
) => {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fn);
  return fn;
};

const setupOrg = () => {
  const t = newDb();
  seedOrganization(t, 'org-a');
  seedOrganization(t, 'org-b');
  seedOutlet(t, 'out-a1', 'org-a', { name: 'Outlet Pusat' });
  seedOutlet(t, 'out-a2', 'org-a', { name: 'Outlet Cabang' });
  seedOutlet(t, 'out-b1', 'org-b', { name: 'Outlet B' });
  seedWarehouse(t, 'wh-a1', 'org-a', 'out-a1', { name: 'Gudang Utama', is_default: 1 });
  seedWarehouse(t, 'wh-a2', 'org-a', 'out-a2', { name: 'Gudang Cabang', is_default: 1 });
  seedWarehouse(t, 'wh-b1', 'org-b', 'out-b1', { name: 'Gudang B', is_default: 1 });
  seedUser(t, 'u-owner', 'Owner A');
  insertMember(t, { id: 'm-owner', orgId: 'org-a', userId: 'u-owner', role: 'owner' });
  insertSubscription(t, { id: 'sub-a', orgId: 'org-a', planCode: 'growth', status: 'active' });
  return t;
};

const setupCatalog = (t: TestDatabase) => {
  insertSupplier(t, 'sup-1', 'org-a', 'PT Sumber Susu');
  insertSupplier(t, 'sup-b', 'org-b', 'Supplier B');
  seedIngredient(t, {
    id: 'ing-1',
    organizationId: 'org-a',
    sku: 'SUSU-01',
    name: 'Susu Segar',
    uom: 'ml',
    category: 'dairy',
    purchasePriceIdr: 50,
    lastPurchaseUnitCost: 47.5,
    minStock: 1000,
    supplierName: 'PT Sumber Susu',
  });
  seedIngredient(t, {
    id: 'ing-b',
    organizationId: 'org-b',
    sku: 'B-01',
    name: 'Bahan B',
    uom: 'gram',
    purchasePriceIdr: 100,
  });
  seedProduct(t, { id: 'prod-1', organizationId: 'org-a', sku: 'KOPI-01', name: 'Kopi Susu', sellingPriceIdr: 22000 });
  seedProduct(t, { id: 'prod-b', organizationId: 'org-b', sku: 'PB-01', name: 'Produk B', sellingPriceIdr: 15000 });
  insertRecipeLine(t, { id: 'rl-1', orgId: 'org-a', productId: 'prod-1', componentId: 'ing-1', qty: 150 });
  seedStaff(t, {
    id: 'staff-a1',
    organizationId: 'org-a',
    outletId: 'out-a1',
    name: 'Barista Pusat',
    staffRole: 'barista',
  });
  seedStaff(t, {
    id: 'staff-a2',
    organizationId: 'org-a',
    outletId: 'out-a2',
    name: 'Kasir Cabang',
    staffRole: 'cashier',
  });
  seedStaff(t, {
    id: 'staff-b1',
    organizationId: 'org-b',
    outletId: 'out-b1',
    name: 'Staf B',
    staffRole: 'cashier',
  });
};

const workerEnv = (t: TestDatabase, overrides: Record<string, unknown> = {}) => ({
  NODE_ENV: 'production',
  APP_TZ: 'Asia/Makassar',
  CORS_ORIGINS: 'http://localhost:5173',
  MAIL_FROM_NAME: 'Teratur',
  SEED_DEMO: 'false',
  LOG_LEVEL: 'error',
  JWT_ACCESS_SECRET: JWT_SECRET,
  JWT_REFRESH_SECRET: 'test_jwt_refresh_secret_minimum_32_characters_long',
  OTP_PEPPER: 'test_pepper',
  DB: t.d1,
  AI_SERVICE_URL: 'http://ai.local',
  AI_SERVICE_API_KEY: 'svc-key',
  ...overrides,
});

const tokenForOwner = () =>
  generateAccessToken(
    { sub: 'u-owner', org: 'org-a', role: 'owner', sid: 'rt-1' },
    JWT_SECRET
  );

const seedSession = (t: TestDatabase) => {
  t.insert('refresh_tokens', {
    id: 'rt-1',
    user_id: 'u-owner',
    organization_id: 'org-a',
    token_hash: 'hash-1',
    expires_at: BASE_TS + 365 * 24 * 3600 * 1000,
    revoked_at: null,
    user_agent: null,
    ip: null,
    last_used_at: null,
    created_at: BASE_TS,
  });
};

// ---------------------------------------------------------------------------

describe('resolveCapabilities: hak simpan 13 modul sesuai route backend', () => {
  it('owner + outlet aktif + plan growth dapat menyimpan semua 13 modul', () => {
    const caps = resolveCapabilities({
      orgRole: 'owner',
      staffRole: null,
      planCode: 'growth',
      activeOutletId: 'out-a1',
    });
    expect(caps.reasons).toEqual({});
    expect(caps.canSave.sort()).toEqual(
      [
        'expenses',
        'products',
        'ingredients',
        'suppliers',
        'warehouses',
        'stock_adjustment',
        'waste',
        'opname',
        'transfer',
        'staff',
        'payroll',
        'shift_open',
        'shift_close',
      ].sort()
    );
  });

  it('tanpa outlet aktif: modul requireOutlet ditolak, modul master tetap boleh', () => {
    const caps = resolveCapabilities({
      orgRole: 'owner',
      staffRole: null,
      planCode: 'growth',
      activeOutletId: null,
    });
    expect(caps.canSave.sort()).toEqual(
      ['products', 'ingredients', 'suppliers', 'staff', 'payroll'].sort()
    );
    for (const mod of ['expenses', 'warehouses', 'stock_adjustment', 'waste', 'opname', 'transfer', 'shift_open', 'shift_close']) {
      expect(caps.reasons[mod]).toMatch(/outlet/i);
    }
  });

  it('plan starter: fitur growth (suppliers, waste, opname, transfer) ditolak', () => {
    const caps = resolveCapabilities({
      orgRole: 'owner',
      staffRole: null,
      planCode: 'starter',
      activeOutletId: 'out-a1',
    });
    expect(caps.canSave).toContain('expenses');
    expect(caps.canSave).toContain('products');
    for (const mod of ['suppliers', 'waste', 'opname', 'transfer']) {
      expect(caps.canSave).not.toContain(mod);
      expect(caps.reasons[mod]).toMatch(/growth/i);
    }
  });

  it('admin diperlakukan sama seperti owner', () => {
    const caps = resolveCapabilities({
      orgRole: 'admin',
      staffRole: null,
      planCode: 'growth',
      activeOutletId: 'out-a1',
    });
    expect(caps.canSave).toHaveLength(13);
  });

  it('staff cashier: hanya waste dan shift open/close', () => {
    const caps = resolveCapabilities({
      orgRole: 'staff',
      staffRole: 'cashier',
      planCode: 'growth',
      activeOutletId: 'out-a1',
    });
    expect(caps.canSave.sort()).toEqual(['shift_close', 'shift_open', 'waste'].sort());
    expect(caps.reasons.expenses).toMatch(/pengeluaran/i);
    expect(caps.reasons.products).toMatch(/Owner atau Admin/i);
  });

  it('staff barista: hanya waste dan opname (alias authorizeStaff saat ini)', () => {
    const caps = resolveCapabilities({
      orgRole: 'staff',
      staffRole: 'barista',
      planCode: 'growth',
      activeOutletId: 'out-a1',
    });
    expect(caps.canSave.sort()).toEqual(['opname', 'waste'].sort());
  });

  it('staff store_manager: hanya waste yang diizinkan (route waste menerima semua staf)', () => {
    const caps = resolveCapabilities({
      orgRole: 'staff',
      staffRole: 'store_manager',
      planCode: 'growth',
      activeOutletId: 'out-a1',
    });
    expect(caps.canSave).toEqual(['waste']);
    expect(caps.reasons.expenses).toMatch(/Store Manager/i);
  });
});

describe('aiRepo: konteks bisnis & katalog', () => {
  it('getBusinessContext menghitung expensesByCategory berlabel, filter outlet & periode, dan wasteLossIdr dari wasteIdr', async () => {
    const t = setupOrg();
    seedOutlet(t, 'out-a1-wh', 'org-a');
    insertDailyMetric(t, {
      id: 'dm-1',
      orgId: 'org-a',
      outletId: 'out-a1',
      date: '2026-12-05',
      omsetNet: 1_000_000,
      cogs: 400_000,
      opex: 150_000,
      waste: 25_000,
      trx: 17,
    });
    insertDailyMetric(t, {
      id: 'dm-2',
      orgId: 'org-a',
      outletId: 'out-a2',
      date: '2026-12-05',
      omsetNet: 500_000,
      cogs: 200_000,
      opex: 50_000,
      waste: 10_000,
      trx: 9,
    });
    insertDailyMetric(t, {
      id: 'dm-other-month',
      orgId: 'org-a',
      outletId: 'out-a1',
      date: '2026-11-01',
      omsetNet: 9_999_999,
      cogs: 1_000_000,
      waste: 999_000,
      trx: 99,
    });
    insertDailyMetric(t, {
      id: 'dm-org-b',
      orgId: 'org-b',
      outletId: 'out-b1',
      date: '2026-12-05',
      omsetNet: 7_777_777,
      waste: 888_000,
      trx: 88,
    });
    insertExpense(t, { id: 'exp-1', orgId: 'org-a', outletId: 'out-a1', date: '2026-12-05', category: 'raw_material', totalIdr: 120_000 });
    insertExpense(t, { id: 'exp-2', orgId: 'org-a', outletId: 'out-a1', date: '2026-12-06', category: 'raw_material', totalIdr: 80_000 });
    insertExpense(t, { id: 'exp-3', orgId: 'org-a', outletId: 'out-a1', date: '2026-12-06', category: 'utilities', totalIdr: 300_000 });
    insertExpense(t, { id: 'exp-4', orgId: 'org-a', outletId: 'out-a1', date: '2026-12-06', category: 'salary', totalIdr: 250_000 });
    insertExpense(t, { id: 'exp-5', orgId: 'org-a', outletId: 'out-a1', date: '2026-12-06', category: 'transport', totalIdr: 50_000 });
    insertExpense(t, { id: 'exp-a2', orgId: 'org-a', outletId: 'out-a2', date: '2026-12-06', category: 'packaging', totalIdr: 10_000 });
    insertExpense(t, { id: 'exp-old', orgId: 'org-a', outletId: 'out-a1', date: '2026-11-20', category: 'equipment', totalIdr: 999_000 });
    insertExpense(t, { id: 'exp-b', orgId: 'org-b', outletId: 'out-b1', date: '2026-12-06', category: 'raw_material', totalIdr: 777_000 });

    const result = await dbStorage.run(t.db, () =>
      aiRepo.getBusinessContext('org-a', 'out-a1', '2026-12-01', '2026-12-07', 'growth')
    );

    expect(result.period).toEqual({ from: '2026-12-01', to: '2026-12-07' });
    expect(result.financials.omsetNetIdr).toBe(1_000_000);
    expect(result.financials.cogsIdr).toBe(400_000);
    expect(result.financials.grossProfitIdr).toBe(600_000);
    expect(result.financials.opexIdr).toBe(150_000);
    expect(result.financials.nettProfitIdr).toBe(450_000);
    // Bug lama: wasteLossIdr berisi total transaksi. Wajib dari daily_metrics.waste_idr.
    expect(result.financials.wasteLossIdr).toBe(25_000);
    expect(result.financials.totalTransactions).toBe(17);
    expect(result.expensesByCategory).toEqual([
      { category: 'utilities', label: 'Utilitas (Listrik/Air/Gas)', totalIdr: 300_000 },
      { category: 'salary', label: 'Gaji & Upah', totalIdr: 250_000 },
      { category: 'raw_material', label: 'Bahan Baku', totalIdr: 200_000 },
      { category: 'transport', label: 'Transportasi & Logistik', totalIdr: 50_000 },
    ]);
    expect(result.topExpenseCategories).toHaveLength(3);
    expect(result.topExpenseCategories[0]!.label).toBe('Utilitas (Listrik/Air/Gas)');
  });

  it('getBusinessContext plan starter menyembunyikan opexIdr', async () => {
    const t = setupOrg();
    insertDailyMetric(t, {
      id: 'dm-1',
      orgId: 'org-a',
      outletId: 'out-a1',
      date: '2026-12-05',
      omsetNet: 100_000,
      cogs: 40_000,
      opex: 30_000,
    });
    const result = await dbStorage.run(t.db, () =>
      aiRepo.getBusinessContext('org-a', 'out-a1', '2026-12-01', '2026-12-07', 'starter')
    );
    expect(result.financials.opexIdr).toBe(0);
    expect(result.financials.grossProfitIdr).toBe(60_000);
  });

  it('getBusinessContext mendeteksi stok kritis terfilter outlet', async () => {
    const t = setupOrg();
    setupCatalog(t);
    seedBalance(t, {
      id: 'bal-1',
      organizationId: 'org-a',
      outletId: 'out-a1',
      warehouseId: 'wh-a1',
      itemId: 'ing-1',
      qtyOnHand: 500,
    });
    seedBalance(t, {
      id: 'bal-2',
      organizationId: 'org-a',
      outletId: 'out-a2',
      warehouseId: 'wh-a2',
      itemId: 'ing-1',
      qtyOnHand: 5000,
    });

    const ctx = await dbStorage.run(t.db, () =>
      aiRepo.getBusinessContext('org-a', 'out-a1', '2026-12-01', '2026-12-07', 'growth')
    );
    expect(ctx.lowStockItems).toHaveLength(1);
    expect(ctx.lowStockItems[0]).toMatchObject({
      id: 'ing-1',
      name: 'Susu Segar',
      qtyOnHand: 500,
      minStock: 1000,
      uom: 'ml',
    });

    const ctxCabang = await dbStorage.run(t.db, () =>
      aiRepo.getBusinessContext('org-a', 'out-a2', '2026-12-01', '2026-12-07', 'growth')
    );
    expect(ctxCabang.lowStockItems).toHaveLength(0);
  });

  it('getCatalog mengikuti outlet aktif untuk gudang & staf, memuat biaya bahan + resep produk', async () => {
    const t = setupOrg();
    setupCatalog(t);

    const catalog = await dbStorage.run(t.db, () => aiRepo.getCatalog('org-a', 'out-a1'));

    expect(catalog.ingredients).toHaveLength(1);
    expect(catalog.ingredients[0]).toMatchObject({
      id: 'ing-1',
      sku: 'SUSU-01',
      name: 'Susu Segar',
      uom: 'ml',
      purchasePriceIdr: 50,
      purchaseUnitCost: 47.5,
      minStock: 1000,
      supplierName: 'PT Sumber Susu',
    });
    expect(catalog.suppliers.map((s: any) => s.name)).toEqual(['PT Sumber Susu']);
    expect(catalog.warehouses.map((w: any) => w.id)).toEqual(['wh-a1']);
    expect(catalog.warehouses[0]).toMatchObject({ name: 'Gudang Utama', isDefault: true });
    expect(catalog.products).toHaveLength(1);
    expect(catalog.products[0]).toMatchObject({
      id: 'prod-1',
      name: 'Kopi Susu',
      sku: 'KOPI-01',
      sellingPriceIdr: 22000,
    });
    expect(catalog.products[0].recipe).toHaveLength(1);
    expect(catalog.products[0].recipe[0]).toMatchObject({
      componentId: 'ing-1',
      componentType: 'ingredient',
      qty: 150,
      name: 'Susu Segar',
      sku: 'SUSU-01',
      uom: 'ml',
      cost: 47.5,
    });
    expect(catalog.staff.map((s: any) => s.id)).toEqual(['staff-a1']);
    expect(catalog.staff[0]).toMatchObject({
      name: 'Barista Pusat',
      role: 'barista',
      monthlySalaryIdr: 0,
    });
    expect(catalog.outlets.map((o: any) => o.id).sort()).toEqual(['out-a1', 'out-a2']);
  });
});

describe('aiService.chat: proxy FastAPI + fallback lokal + persistensi', () => {
  it('mengirim konteks bisnis, katalog, kapabilitas, lampiran ter-normalisasi ke /v1/chat lalu menyimpan draf', async () => {
    const t = setupOrg();
    setupCatalog(t);
    seedBalance(t, {
      id: 'bal-1',
      organizationId: 'org-a',
      outletId: 'out-a1',
      warehouseId: 'wh-a1',
      itemId: 'ing-1',
      qtyOnHand: 200,
    });
    seedSession(t);

    const draft = {
      id: 'draft-1',
      module: 'expenses',
      moduleLabel: 'Pengeluaran',
      title: 'Beli Susu Segar 2 liter',
      data: {
        tanggal: '2026-12-26',
        kategori: 'Bahan Baku',
        namaBarang: 'Susu Segar',
        jumlah: 2,
        satuan: 'liter',
        hargaSatuan: 18000,
        pemasok: 'PT Sumber Susu',
        metodeBayar: 'QRIS',
        statusBayar: 'Lunas',
        catatan: '',
      },
      computed: { total: 36000 },
      missingFields: [],
      missingLabels: [],
      warnings: [],
      confidence: 0.92,
      requiresConfirmation: false,
      autoSaveEligible: true,
      source: 'text',
      receipt: null,
    };
    const fetchMock = stubFetch((url, init) => {
      if (url === 'http://ai.local/v1/chat') {
        const body = JSON.parse(String(init?.body));
        // Pastikan kontrak request yang dikirim sesuai FastAPI.
        expect(body.mode).toBe('auto');
        expect(body.history).toEqual([]);
        expect(body.attachments).toHaveLength(1);
        expect(body.attachments[0]).toMatchObject({ type: 'image', mimeType: 'image/png' });
        expect(body.attachments[0].dataBase64).toBe('A'.repeat(32));
        expect(body.context.organizationId).toBe('org-a');
        expect(body.context.outletId).toBe('out-a1');
        expect(body.context.outletName).toBe('Outlet Pusat');
        expect(body.context.userName).toBe('Owner A');
        expect(body.context.capabilities.canSave).toContain('expenses');
        expect(body.context.business.lowStockItems[0].name).toBe('Susu Segar');
        expect(body.context.catalog.ingredients[0].purchasePriceIdr).toBe(50);
        expect(body.context.catalog.products[0].recipe[0].qty).toBe(150);
        return jsonResponse({
          reply: 'Siap, ini draf pengeluaran pembelian Susu Segar 2 liter @Rp18.000 via QRIS.',
          intent: 'record',
          module: 'expenses',
          drafts: [draft],
          sources: [],
          suggestions: ['Simpan Pengeluaran', 'Ubah jumlah'],
          meta: { mode: 'llm', visionUsed: true, model: 'gpt-4o-mini', latencyMs: 812, degraded: false },
        });
      }
      return jsonResponse({ detail: 'not found' }, 404);
    });

    const ctx = ctxFor();
    const result = await dbStorage.run(t.db, () =>
      aiService.chat(
        ctx,
        {
          message: 'Saya beli susu 2 liter harga per liter 18 ribu bayar QRIS',
          attachments: [
            {
              type: 'image',
              mimeType: 'image/png',
              dataBase64: `data:image/png;base64,${'A'.repeat(32)}`,
            },
          ],
          mode: 'auto',
          clientMessageId: 'client-msg-1',
        },
        { url: 'http://ai.local/', apiKey: 'svc-key' }
      )
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(calledUrl).toBe('http://ai.local/v1/chat');
    expect((calledInit.headers as Record<string, string>).authorization).toBe('Bearer svc-key');

    expect(result.conversationId).toBeTruthy();
    expect(result.message).toMatchObject({
      role: 'assistant',
      intent: 'record',
      module: 'expenses',
      suggestions: ['Simpan Pengeluaran', 'Ubah jumlah'],
    });
    expect(result.message.drafts).toHaveLength(1);
    expect(result.message.drafts[0]).toMatchObject({ id: 'draft-1', module: 'expenses' });
    expect(result.message.meta).toMatchObject({
      mode: 'llm',
      visionUsed: true,
      model: 'gpt-4o-mini',
      degraded: false,
    });

    // Persistensi: 1 pesan user + 1 pesan assistant membawa drafts/sources/meta.
    const rows = t.all<Record<string, any>>(
      'SELECT role, text, intent, module, drafts, meta, suggestions, client_message_id FROM ai_messages ORDER BY role'
    );
    const assistantRow = rows.find((r) => r.role === 'assistant')!;
    const userRow = rows.find((r) => r.role === 'user')!;
    expect(userRow.text).toContain('Saya beli susu');
    expect(userRow.client_message_id).toBe('client-msg-1');
    expect(assistantRow.intent).toBe('record');
    expect(assistantRow.module).toBe('expenses');
    expect(JSON.parse(assistantRow.drafts)[0].module).toBe('expenses');
    expect(JSON.parse(assistantRow.meta).model).toBe('gpt-4o-mini');
    expect(JSON.parse(assistantRow.suggestions)).toEqual(['Simpan Pengeluaran', 'Ubah jumlah']);

    // Riwayat percakapan mengembalikan metadata draf.
    const conv = await dbStorage.run(t.db, () =>
      aiService.getConversation(ctx, result.conversationId)
    );
    expect(conv.messages).toHaveLength(2);
    const assistantConv = conv.messages.find((m: any) => m.role === 'assistant') as any;
    expect(assistantConv.drafts[0].data.namaBarang).toBe('Susu Segar');
    expect(assistantConv.intent).toBe('record');
  });

  it('menyaring draf modul yang tidak boleh disimpan oleh peran staf + menambahkan alasan', async () => {
    const t = setupOrg();
    setupCatalog(t);
    stubFetch(() =>
      jsonResponse({
        reply: 'Berikut dua draf.',
        intent: 'record',
        module: 'expenses',
        drafts: [
          {
            id: 'd-exp',
            module: 'expenses',
            moduleLabel: 'Pengeluaran',
            title: 'Pengeluaran',
            data: {},
            computed: {},
            missingFields: [],
            missingLabels: [],
            warnings: [],
            confidence: 0.9,
            requiresConfirmation: false,
            autoSaveEligible: true,
            source: 'text',
          },
          {
            id: 'd-shift',
            module: 'shift_open',
            moduleLabel: 'Buka Shift',
            title: 'Buka Shift',
            data: { kasAwal: 500000 },
            computed: {},
            missingFields: [],
            missingLabels: [],
            warnings: [],
            confidence: 0.9,
            requiresConfirmation: false,
            autoSaveEligible: true,
            source: 'text',
          },
        ],
        sources: [],
        suggestions: [],
        meta: { mode: 'llm', visionUsed: false, model: 'gpt-4o-mini', latencyMs: 10, degraded: false },
      })
    );

    const ctx = ctxFor({ orgRole: 'staff', staffRole: 'cashier', staffId: 'staff-a1', outletIds: ['out-a1'] });
    const result = await dbStorage.run(t.db, () =>
      aiService.chat(ctx, { message: 'catat pengeluaran dan buka shift' }, { url: 'http://ai.local' })
    );

    expect(result.message.drafts.map((d: any) => d.module)).toEqual(['shift_open']);
    expect(result.message.module).toBe('shift_open');
    expect(result.message.text).toContain('belum memiliki akses');
    expect(result.message.text).toContain('mencatat pengeluaran');
  });

  it('FastAPI gagal (500) → fallback analisis dari konteks bisnis nyata (mode fallback, degraded)', async () => {
    const t = setupOrg();
    setupCatalog(t);
    const today = getWitaDateString();
    insertDailyMetric(t, {
      id: 'dm-today',
      orgId: 'org-a',
      outletId: 'out-a1',
      date: today,
      omsetNet: 1_250_000,
      cogs: 500_000,
      opex: 200_000,
      waste: 33_000,
      trx: 21,
    });
    insertExpense(t, {
      id: 'exp-today',
      orgId: 'org-a',
      outletId: 'out-a1',
      date: today,
      category: 'utilities',
      totalIdr: 175_000,
    });
    stubFetch(() => jsonResponse({ detail: 'boom' }, 500));

    const ctx = ctxFor();
    const result = await dbStorage.run(t.db, () =>
      aiService.chat(ctx, { message: 'Berapa omset dan pengeluaran listrik bulan ini?' }, { url: 'http://ai.local' })
    );

    expect(result.message.intent).toBe('analysis');
    expect(result.message.drafts).toEqual([]);
    expect(result.message.meta).toMatchObject({ mode: 'fallback', degraded: true, model: null });
    expect(result.message.text).toContain('Ringkasan penjualan');
    expect(result.message.text).toContain('Omset bersih: Rp 1.250.000');
    expect(result.message.text).toContain('Kerugian waste: Rp 33.000');
    expect(result.message.text).toContain('Utilitas (Listrik/Air/Gas): Rp 175.000');
    expect(result.message.suggestions.length).toBeGreaterThan(0);
  });

  it('FastAPI tidak dapat dihubungi → perintah catat dibalas jujur tanpa draf', async () => {
    const t = setupOrg();
    stubFetch(() => {
      throw new Error('ECONNREFUSED');
    });
    const ctx = ctxFor();
    const result = await dbStorage.run(t.db, () =>
      aiService.chat(
        ctx,
        { message: 'Catat pengeluaran beli susu 2 liter 18000' },
        { url: 'http://ai.local' }
      )
    );
    expect(result.message.intent).toBe('clarify');
    expect(result.message.drafts).toEqual([]);
    expect(result.message.text).toMatch(/belum bisa mengubah perintah pencatatan/i);
  });

  it('lampiran gambar tanpa layanan AI → jawab jujur foto belum dapat dibaca, tanpa draf', async () => {
    const t = setupOrg();
    stubFetch(() => {
      throw new Error('ECONNREFUSED');
    });
    const ctx = ctxFor();
    const result = await dbStorage.run(t.db, () =>
      aiService.chat(
        ctx,
        {
          message: '',
          attachments: [
            { type: 'image', mimeType: 'image/jpeg', dataBase64: `data:image/jpeg;base64,${'B'.repeat(24)}` },
          ],
        },
        { url: 'http://ai.local' }
      )
    );
    expect(result.message.intent).toBe('clarify');
    expect(result.message.drafts).toEqual([]);
    expect(result.message.text).toMatch(/foto belum dapat saya baca/i);
  });

  it('mode help / pertanyaan cara → jawaban panduan lokal dengan sumber', async () => {
    const t = setupOrg();
    stubFetch(() => jsonResponse({ detail: 'down' }, 503));
    const ctx = ctxFor();
    const result = await dbStorage.run(t.db, () =>
      aiService.chat(ctx, { message: 'Cara menambah pengeluaran?' }, { url: 'http://ai.local' })
    );
    expect(result.message.intent).toBe('help');
    expect(result.message.drafts).toEqual([]);
    expect(result.message.sources.length).toBeGreaterThan(0);
    expect(result.message.sources[0]).toMatchObject({ id: 'guide-pengeluaran' });
    expect(result.message.text).toContain('Simpan Pengeluaran');
  });

  it('mode record memaksa intent pencatatan (bukan analisis)', async () => {
    const t = setupOrg();
    stubFetch(() => jsonResponse({ detail: 'down' }, 503));
    const ctx = ctxFor();
    const result = await dbStorage.run(t.db, () =>
      aiService.chat(ctx, { message: 'stok kritis apa saja', mode: 'record' }, { url: 'http://ai.local' })
    );
    expect(result.message.intent).toBe('clarify');
    expect(result.message.text).toMatch(/belum bisa mengubah perintah pencatatan/i);
  });

  it('multi-turn: riwayat DB dikirim sebagai history ke FastAPI dan conversationId dipakai ulang', async () => {
    const t = setupOrg();
    const seen: any[] = [];
    stubFetch((_url, init) => {
      seen.push(JSON.parse(String(init?.body)));
      return jsonResponse({
        reply: `Balasan ke-${seen.length}`,
        intent: 'record',
        module: null,
        drafts: [],
        sources: [],
        suggestions: [],
        meta: { mode: 'llm', visionUsed: false, model: 'gpt-4o-mini', latencyMs: 5, degraded: false },
      });
    });
    const ctx = ctxFor();
    const first = await dbStorage.run(t.db, () =>
      aiService.chat(ctx, { message: 'Buat menu Kopi Susu' }, { url: 'http://ai.local' })
    );
    const second = await dbStorage.run(t.db, () =>
      aiService.chat(
        ctx,
        { conversationId: first.conversationId, message: 'Harganya 22000' },
        { url: 'http://ai.local' }
      )
    );

    expect(second.conversationId).toBe(first.conversationId);
    expect(seen[0].history).toEqual([]);
    expect(seen[1].history).toEqual([
      { role: 'user', text: 'Buat menu Kopi Susu' },
      { role: 'assistant', text: 'Balasan ke-1' },
    ]);
  });

  it('menolak conversationId milik organisasi lain / tidak ada (404)', async () => {
    const t = setupOrg();
    seedSession(t);
    const ctx = ctxFor();
    await expect(
      dbStorage.run(t.db, () =>
        aiService.chat(
          ctx,
          { conversationId: '00000000-0000-4000-8000-000000000000', message: 'halo' },
          { url: 'http://ai.local' }
        )
      )
    ).rejects.toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });

  it('kuota harian tercapai → HttpError 403 AI_LIMIT_EXCEEDED tanpa memanggil FastAPI', async () => {
    const t = setupOrg();
    const ctx = ctxFor({ planCode: 'starter' });
    // Batas plan starter = 20 pesan/hari. Isi 20 pesan user hari ini untuk org-a.
    t.insert('ai_conversations', {
      id: 'conv-quota',
      organization_id: 'org-a',
      user_id: 'u-owner',
      created_at: BASE_TS,
      deleted_at: null,
    });
    const now = Date.now();
    for (let i = 0; i < 20; i += 1) {
      t.insert('ai_messages', {
        id: `msg-quota-${i}`,
        organization_id: 'org-a',
        conversation_id: 'conv-quota',
        role: 'user',
        text: `pesan ${i}`,
        created_at: now,
      });
    }
    // subscriptions memiliki unique index organization_id; perbarui baris yang ada ke starter.
    t.sqlite.prepare("UPDATE subscriptions SET plan_code = 'starter' WHERE organization_id = 'org-a'").run();

    const fetchMock = stubFetch(() => jsonResponse({}, 200));
    await expect(
      dbStorage.run(t.db, () =>
        aiService.chat(ctx, { message: 'halo' }, { url: 'http://ai.local' })
      )
    ).rejects.toMatchObject({ statusCode: 403, code: 'AI_LIMIT_EXCEEDED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('aiService.help: RAG Pusat Bantuan + fallback', () => {
  it('meneruskan pertanyaan ke FastAPI /v1/help beserta konteks outlet & mengembalikan sitasi', async () => {
    const t = setupOrg();
    const fetchMock = stubFetch((url, init) => {
      expect(url).toBe('http://ai.local/v1/help');
      const body = JSON.parse(String(init?.body));
      expect(body.question).toBe('Bagaimana cara menghitung HPP menu?');
      expect(body.context.outletId).toBe('out-a1');
      expect(body.context.outletName).toBe('Outlet Pusat');
      return jsonResponse({
        answer: 'HPP = total Qty x biaya bahan pada resep menu.',
        sources: [
          { id: 'guide-hpp', title: 'Cara Menghitung HPP dan Margin Menu', category: 'Panduan', snippet: 'HPP...', score: 0.9 },
        ],
        suggestions: ['Cara membuat menu dan resep'],
        meta: { mode: 'llm', visionUsed: false, model: 'gpt-4o-mini', latencyMs: 120, degraded: false },
      });
    });

    const result = await dbStorage.run(t.db, () =>
      aiService.help(ctxFor(), { question: 'Bagaimana cara menghitung HPP menu?' }, { url: 'http://ai.local' })
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.answer).toContain('HPP = total Qty');
    expect(result.sources[0]).toMatchObject({ id: 'guide-hpp' });
    expect(result.meta).toMatchObject({ mode: 'llm', latencyMs: 120 });
  });

  it('FastAPI down → jawaban panduan lokal dengan sumber guide-pengeluaran', async () => {
    const t = setupOrg();
    stubFetch(() => {
      throw new Error('ECONNREFUSED');
    });
    const result = await dbStorage.run(t.db, () =>
      aiService.help(ctxFor(), { question: 'cara tambah pengeluaran' }, { url: 'http://ai.local' })
    );
    expect(result.answer).toContain('Simpan Pengeluaran');
    expect(result.sources.some((s) => s.id === 'guide-pengeluaran')).toBe(true);
    expect(result.meta).toMatchObject({ mode: 'fallback', degraded: true });
  });
});

describe('ai.schemas: validasi request chat/help', () => {
  it('menolak pesan kosong tanpa lampiran', () => {
    expect(aiChatSchema.safeParse({ message: '   ' }).success).toBe(false);
    expect(aiChatSchema.safeParse({}).success).toBe(false);
  });

  it('menerima pesan kosong bila ada lampiran gambar', () => {
    const parsed = aiChatSchema.safeParse({
      message: '',
      attachments: [{ type: 'image', mimeType: 'image/jpeg', dataBase64: 'A'.repeat(32) }],
    });
    expect(parsed.success).toBe(true);
  });

  it('menolak lampiran terlalu banyak / data terlalu pendek / mode tidak dikenal', () => {
    const img = { type: 'image', mimeType: 'image/png', dataBase64: 'A'.repeat(32) };
    expect(aiChatSchema.safeParse({ message: 'x', attachments: [img, img, img, img, img] }).success).toBe(false);
    expect(
      aiChatSchema.safeParse({ message: 'x', attachments: [{ ...img, dataBase64: 'abc' }] }).success
    ).toBe(false);
    expect(aiChatSchema.safeParse({ message: 'x', mode: 'unknown' }).success).toBe(false);
  });

  it('menolak pesan > 6000 karakter dan help kosong', () => {
    expect(aiChatSchema.safeParse({ message: 'a'.repeat(6001) }).success).toBe(false);
    expect(aiHelpSchema.safeParse({ question: '  ' }).success).toBe(false);
    expect(aiHelpSchema.safeParse({ question: 'a'.repeat(1501) }).success).toBe(false);
  });
});

describe('HTTP /api/v1/ai: auth, outlet header, proxy, riwayat, help', () => {
  it('owner chat → FastAPI menerima konteks outlet dari header X-Outlet-Id, tersimpan, lalu bisa dibuka riwayatnya', async () => {
    const t = setupOrg();
    setupCatalog(t);
    seedSession(t);
    seedBalance(t, {
      id: 'bal-1',
      organizationId: 'org-a',
      outletId: 'out-a2',
      warehouseId: 'wh-a2',
      itemId: 'ing-1',
      qtyOnHand: 50,
    });

    const seenBodies: any[] = [];
    stubFetch((url, init) => {
      if (url === 'http://ai.local/v1/chat') {
        seenBodies.push(JSON.parse(String(init?.body)));
        return jsonResponse({
          reply: 'Draf pengeluaran siap diperiksa.',
          intent: 'record',
          module: 'expenses',
          drafts: [
            {
              id: 'draft-http',
              module: 'expenses',
              moduleLabel: 'Pengeluaran',
              title: 'Beli Susu Segar',
              data: { tanggal: '2026-12-26', kategori: 'Bahan Baku', namaBarang: 'Susu Segar', jumlah: 2, satuan: 'liter', hargaSatuan: 18000, pemasok: '', metodeBayar: 'QRIS', statusBayar: 'Lunas', catatan: '' },
              computed: { total: 36000 },
              missingFields: [],
              missingLabels: [],
              warnings: [],
              confidence: 0.9,
              requiresConfirmation: false,
              autoSaveEligible: true,
              source: 'text',
            },
          ],
          sources: [],
          suggestions: ['Simpan Pengeluaran'],
          meta: { mode: 'llm', visionUsed: false, model: 'gpt-4o-mini', latencyMs: 50, degraded: false },
        });
      }
      return jsonResponse({ detail: 'not found' }, 404);
    });

    const token = await tokenForOwner();
    const env = workerEnv(t);
    const headers = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      'user-agent': 'Mozilla/5.0 TeraturWeb/1.0',
      'x-outlet-id': 'out-a2',
    };

    const res = await worker.request(
      '/api/v1/ai/chat',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          message: 'Saya beli susu 2 liter, harga per liter 18 ribu, bayar pakai QRIS',
        }),
      },
      env as any
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.conversationId).toBeTruthy();
    expect(body.data.message.drafts).toHaveLength(1);
    expect(body.data.message.drafts[0].id).toBe('draft-http');
    expect(body.data.message.suggestions).toEqual(['Simpan Pengeluaran']);

    expect(seenBodies).toHaveLength(1);
    expect(seenBodies[0].context.outletId).toBe('out-a2');
    expect(seenBodies[0].context.outletName).toBe('Outlet Cabang');
    expect(seenBodies[0].context.catalog.warehouses.map((w: any) => w.id)).toEqual(['wh-a2']);
    expect(seenBodies[0].context.catalog.staff.map((s: any) => s.id)).toEqual(['staff-a2']);
    expect(seenBodies[0].context.outletId).toBe('out-a2');

    // Riwayat percakapan via HTTP.
    const convRes = await worker.request(
      `/api/v1/ai/conversations/${body.data.conversationId}`,
      { headers: { authorization: `Bearer ${token}`, 'user-agent': 'Mozilla/5.0 TeraturWeb/1.0' } },
      env as any
    );
    expect(convRes.status).toBe(200);
    const convBody = (await convRes.json()) as any;
    expect(convBody.data.messages).toHaveLength(2);
    const assistant = convBody.data.messages.find((m: any) => m.role === 'assistant');
    expect(assistant.drafts[0].module).toBe('expenses');
    expect(assistant.meta.mode).toBe('llm');
  });

  it('pesan kosong tanpa lampiran → 400 VALIDATION_ERROR', async () => {
    const t = setupOrg();
    seedSession(t);
    const token = await tokenForOwner();
    const res = await worker.request(
      '/api/v1/ai/chat',
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'user-agent': 'Mozilla/5.0 TeraturWeb/1.0',
        },
        body: JSON.stringify({ message: '   ' }),
      },
      workerEnv(t) as any
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as any;
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('tanpa token → 401 UNAUTHORIZED', async () => {
    const t = setupOrg();
    const res = await worker.request(
      '/api/v1/ai/chat',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': 'Mozilla/5.0 TeraturWeb/1.0' },
        body: JSON.stringify({ message: 'halo' }),
      },
      workerEnv(t) as any
    );
    expect(res.status).toBe(401);
  });

  it('staf non-manager tetap ditolak route AI oleh authorizeStaff (403)', async () => {
    const t = setupOrg();
    seedUser(t, 'u-cashier', 'Kasir A');
    seedStaff(t, {
      id: 'staff-u-cashier',
      organizationId: 'org-a',
      outletId: 'out-a1',
      userId: 'u-cashier',
      name: 'Kasir A',
      staffRole: 'cashier',
    });
    insertMember(t, { id: 'm-cashier', orgId: 'org-a', userId: 'u-cashier', role: 'staff' });
    t.insert('refresh_tokens', {
      id: 'rt-cashier',
      user_id: 'u-cashier',
      organization_id: 'org-a',
      token_hash: 'hash-cashier',
      expires_at: BASE_TS + 365 * 24 * 3600 * 1000,
      revoked_at: null,
      user_agent: null,
      ip: null,
      last_used_at: null,
      created_at: BASE_TS,
    });
    const token = await generateAccessToken(
      { sub: 'u-cashier', org: 'org-a', role: 'staff', sid: 'rt-cashier' },
      JWT_SECRET
    );
    const res = await worker.request(
      '/api/v1/ai/chat',
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'user-agent': 'Mozilla/5.0 TeraturWeb/1.0',
        },
        body: JSON.stringify({ message: 'halo' }),
      },
      workerEnv(t) as any
    );
    expect(res.status).toBe(403);
  });

  it('POST /api/v1/ai/help mengembalikan jawaban + sumber lewat proxy FastAPI', async () => {
    const t = setupOrg();
    seedSession(t);
    stubFetch((url, init) => {
      if (url === 'http://ai.local/v1/help') {
        const body = JSON.parse(String(init?.body));
        expect(body.question).toBe('cara stok opname');
        return jsonResponse({
          answer: 'Buka menu Persediaan lalu tab Stock Opname.',
          sources: [
            { id: 'guide-opname', title: 'Panduan Stock Opname', category: 'Panduan', snippet: 'Buka menu Persediaan...', score: 1.2 },
          ],
          suggestions: ['Cara mencatat waste'],
          meta: { mode: 'llm', visionUsed: false, model: 'gpt-4o-mini', latencyMs: 44, degraded: false },
        });
      }
      return jsonResponse({ detail: 'not found' }, 404);
    });
    const token = await tokenForOwner();
    const res = await worker.request(
      '/api/v1/ai/help',
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'user-agent': 'Mozilla/5.0 TeraturWeb/1.0',
        },
        body: JSON.stringify({ question: 'cara stok opname' }),
      },
      workerEnv(t) as any
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.answer).toContain('Stock Opname');
    expect(body.data.sources[0].id).toBe('guide-opname');
  });

  it('AI_SERVICE_URL kosong → fallback lokal untuk chat analisis (tanpa fetch keluar)', async () => {
    const t = setupOrg();
    seedSession(t);
    const today = getWitaDateString();
    insertDailyMetric(t, {
      id: 'dm-today',
      orgId: 'org-a',
      outletId: 'out-a1',
      date: today,
      omsetNet: 750_000,
      cogs: 300_000,
    });
    const fetchMock = stubFetch(() => {
      throw new Error('tidak boleh dipanggil');
    });
    const token = await tokenForOwner();
    const res = await worker.request(
      '/api/v1/ai/chat',
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'content-type': 'application/json',
          'user-agent': 'Mozilla/5.0 TeraturWeb/1.0',
        },
        body: JSON.stringify({ message: 'Stok kritis apa saja?' }),
      },
      workerEnv(t, { AI_SERVICE_URL: '' }) as any
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.data.message.intent).toBe('analysis');
    expect(body.data.message.meta.mode).toBe('fallback');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
