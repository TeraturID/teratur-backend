import { describe, it, expect, afterEach, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from './helpers/sqlite-d1.js';
import {
  BASE_TS,
  seedBalance,
  seedIngredient,
  seedMovement,
  seedOrganization,
  seedOutlet,
  seedUser,
  seedWarehouse,
} from './helpers/fixtures.js';
import { dbStorage } from '../src/db/client.js';
import { reportsService } from '../src/modules/reports/reports.service.js';
import type { RequestContext } from '../src/types/hono.js';

const openDbs: TestDatabase[] = [];
afterEach(() => {
  while (openDbs.length > 0) openDbs.pop()!.close();
  vi.restoreAllMocks();
});

const ctxFor = (overrides: Partial<RequestContext> = {}): RequestContext => ({
  requestId: 'req-stock-test',
  userId: 'u-a',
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

const PERIOD = { from: '2026-12-01', to: '2026-12-10' };

const setupStock = () => {
  const t = createTestDatabase();
  openDbs.push(t);

  seedOrganization(t, 'org-a');
  seedOrganization(t, 'org-b');
  seedOutlet(t, 'out-a1', 'org-a');
  seedOutlet(t, 'out-a2', 'org-a');
  seedOutlet(t, 'out-b1', 'org-b');
  seedWarehouse(t, 'wh-a1', 'org-a', 'out-a1');
  seedWarehouse(t, 'wh-a1b', 'org-a', 'out-a1');
  seedWarehouse(t, 'wh-a2', 'org-a', 'out-a2');
  seedWarehouse(t, 'wh-b1', 'org-b', 'out-b1');
  seedUser(t, 'u-a', 'Owner A');
  seedUser(t, 'u-b', 'Owner B');

  const ing = (row: Parameters<typeof seedIngredient>[1]) => seedIngredient(t, row);
  const bal = (id: string, itemId: string, qty: number, avgCost: number, outletId = 'out-a1', warehouseId = 'wh-a1', orgId = 'org-a') =>
    seedBalance(t, { id, organizationId: orgId, outletId, warehouseId, itemId, qtyOnHand: qty, avgUnitCost: avgCost });
  const mv = (id: string, itemId: string, qty: number, occurredAt: string, outletId = 'out-a1', warehouseId = 'wh-a1', orgId = 'org-a') =>
    seedMovement(t, {
      id,
      organizationId: orgId,
      outletId,
      warehouseId,
      itemId,
      qty,
      occurredAt: Date.parse(occurredAt),
      actorUserId: orgId === 'org-a' ? 'u-a' : 'u-b',
    });

  // 1. Kritis: saldo 0
  ing({ id: 'i-critical-zero', organizationId: 'org-a', sku: 'SKU-01', name: 'Alpha Kritis', category: 'dairy', supplierName: 'Supplier Kopi Nusantara', minStock: 10, purchasePriceIdr: 1000, lastPurchaseUnitCost: 500, leadTimeDays: 3 });
  bal('bal-01', 'i-critical-zero', 0, 1000);

  // 2. Kritis: tanpa baris saldo sama sekali, fallback biaya ke purchase_price_idr
  ing({ id: 'i-nobalance', organizationId: 'org-a', sku: 'SKU-02', name: 'Beta Tanpa Saldo', category: 'coffee_bean', supplierName: 'supplier kopi bali', minStock: 5, purchasePriceIdr: 2000, lastPurchaseUnitCost: null, leadTimeDays: 3 });

  // 3. Menipis + mutasi masuk/keluar dalam periode
  ing({ id: 'i-low', organizationId: 'org-a', sku: 'SKU-03', name: 'Gamma Menipis', category: 'syrup', supplierName: 'CV Gula Manis', minStock: 20, purchasePriceIdr: 1200, lastPurchaseUnitCost: 900, leadTimeDays: 3 });
  bal('bal-03', 'i-low', 5, 1000);
  mv('mv-03-in', 'i-low', 10, '2026-12-05T10:00:00+08:00');
  mv('mv-03-out', 'i-low', -30, '2026-12-06T10:00:00+08:00');

  // 4. Overstock: avg_unit_cost 0 -> fallback ke last_purchase_unit_cost
  ing({ id: 'i-overstock', organizationId: 'org-a', sku: 'SKU-04', name: 'Delta Menumpuk', category: 'packaging', supplierName: null, minStock: 10, purchasePriceIdr: 800, lastPurchaseUnitCost: 700, leadTimeDays: 3 });
  bal('bal-04', 'i-overstock', 500, 0);

  // 5. Stok besar TAPI pemakaian tinggi (dailyUsage 30) -> bukan overstock, status ok
  ing({ id: 'i-high-usage', organizationId: 'org-a', sku: 'SKU-05', name: 'Epsilon Pemakaian Tinggi', category: 'coffee_bean', supplierName: null, minStock: 10, purchasePriceIdr: 1000, lastPurchaseUnitCost: 600, leadTimeDays: 3 });
  bal('bal-05', 'i-high-usage', 500, 500);
  mv('mv-05-out', 'i-high-usage', -300, '2026-12-06T10:00:00+08:00');

  // 6. Aman
  ing({ id: 'i-ok', organizationId: 'org-a', sku: 'SKU-06', name: 'Zeta Aman', category: 'coffee_bean', supplierName: null, minStock: 10, leadTimeDays: 3 });
  bal('bal-06', 'i-ok', 20, 1000);

  // 7. Batas: onHand == minStock -> low (bukan critical), dan onHand <= rop -> perlu restock
  ing({ id: 'i-boundary-low', organizationId: 'org-a', sku: 'SKU-07', name: 'Eta Batas Low', category: 'coffee_bean', supplierName: null, minStock: 5, leadTimeDays: 3 });
  bal('bal-07', 'i-boundary-low', 5, 1000);

  // 8. Batas: onHand == 4x minStock (40) -> bukan overstock (harus > 40)
  ing({ id: 'i-boundary-over', organizationId: 'org-a', sku: 'SKU-08', name: 'Theta Batas Over', category: 'coffee_bean', supplierName: null, minStock: 10, leadTimeDays: 3 });
  bal('bal-08', 'i-boundary-over', 40, 1000);

  // 9. Dua gudang di outlet sama (3 + 4 = 7) + avg cost diabaikan bila 0; mutasi luar periode/outlet lain diabaikan
  ing({ id: 'i-multiwh', organizationId: 'org-a', sku: 'SKU-09', name: 'Iota Dua Gudang', category: 'flavor_powder', supplierName: 'Supplier Rempah', minStock: 10, leadTimeDays: 3 });
  bal('bal-09-a', 'i-multiwh', 3, 0, 'out-a1', 'wh-a1');
  bal('bal-09-b', 'i-multiwh', 4, 4000, 'out-a1', 'wh-a1b');
  mv('mv-09-in', 'i-multiwh', 10, '2026-12-05T10:00:00+08:00');
  mv('mv-09-out', 'i-multiwh', -30, '2026-12-06T10:00:00+08:00');
  mv('mv-09-out-old', 'i-multiwh', -100, '2026-11-01T10:00:00+08:00');
  mv('mv-09-out-a2', 'i-multiwh', -50, '2026-12-06T10:00:00+08:00', 'out-a2', 'wh-a2');

  // 10. Saldo & mutasi hanya di outlet lain -> 0 untuk outlet aktif; total 100 bila lintas outlet
  ing({ id: 'i-other-outlet', organizationId: 'org-a', sku: 'SKU-10', name: 'Kappa Outlet Lain', category: 'coffee_bean', supplierName: null, minStock: 10, purchasePriceIdr: 1500, lastPurchaseUnitCost: null, leadTimeDays: 3 });
  bal('bal-10', 'i-other-outlet', 100, 1000, 'out-a2', 'wh-a2');
  mv('mv-10-out', 'i-other-outlet', -20, '2026-12-06T10:00:00+08:00', 'out-a2', 'wh-a2');

  // 11. Perlu restock + batas tanggal inklusif (from 00:00:00 s.d. to 23:59:59 WITA)
  ing({ id: 'i-reorder', organizationId: 'org-a', sku: 'SKU-11', name: 'Lambda Perlu Restock', category: 'coffee_bean', supplierName: null, minStock: 10, purchasePriceIdr: 1000, lastPurchaseUnitCost: 1100, leadTimeDays: 2 });
  bal('bal-11', 'i-reorder', 12, 1000);
  mv('mv-11-out-main', 'i-reorder', -30, '2026-12-06T10:00:00+08:00');
  mv('mv-11-out-before-from', 'i-reorder', -9, '2026-11-30T23:59:59+08:00'); // di luar
  mv('mv-11-out-at-from', 'i-reorder', -1, '2026-12-01T00:00:00+08:00'); // masuk
  mv('mv-11-out-at-to', 'i-reorder', -5, '2026-12-10T23:59:30+08:00'); // masuk
  mv('mv-11-out-after-to', 'i-reorder', -7, '2026-12-11T00:00:00+08:00'); // di luar

  // Soft-deleted & org lain -> tidak pernah muncul
  ing({ id: 'i-deleted', organizationId: 'org-a', sku: 'SKU-DEL', name: 'Alpha Dihapus', minStock: 10, deletedAt: BASE_TS });
  bal('bal-del', 'i-deleted', 0, 1000);
  ing({ id: 'i-org-b', organizationId: 'org-b', sku: 'SKU-B', name: 'Alpha Org B', minStock: 10 });
  bal('bal-orgb', 'i-org-b', 0, 1000, 'out-b1', 'wh-b1', 'org-b');

  return t;
};

const report = (t: TestDatabase, ctx: RequestContext, query: Record<string, unknown> = {}) =>
  dbStorage.run(t.db as any, () =>
    reportsService.getStockReport(ctx, { page: 1, limit: 100, ...PERIOD, ...query } as any)
  );

const ALL_NAMES = [
  'Alpha Kritis',
  'Beta Tanpa Saldo',
  'Delta Menumpuk',
  'Epsilon Pemakaian Tinggi',
  'Eta Batas Low',
  'Gamma Menipis',
  'Iota Dua Gudang',
  'Kappa Outlet Lain',
  'Lambda Perlu Restock',
  'Theta Batas Over',
  'Zeta Aman',
];

describe('reportsService.getStockReport: agregasi SQL + status/filter/search SEBELUM limit/offset', () => {
  it('11 item org-a urut deterministik; soft-deleted & org lain tidak ikut; hanya 2 query (rows + count)', async () => {
    const t = setupStock();
    const before = t.prepareLog.length;

    const res = await report(t, ctxFor());

    expect(res.total).toBe(11);
    expect(res.data.map((d) => d.name)).toEqual(ALL_NAMES);
    expect(res.data.some((d) => d.name === 'Alpha Dihapus')).toBe(false);
    expect(res.data.some((d) => d.name === 'Alpha Org B')).toBe(false);
    // 2 statement: halaman + count (tanpa query per baris / N+1)
    expect(t.prepareLog.length - before).toBe(2);
  });

  it('angka per item: status SQL, stokAwal/masuk/keluar, avg cost fallback, ROP, reorderQty, daysToStockout', async () => {
    const t = setupStock();
    const res = await report(t, ctxFor());
    const byName = new Map(res.data.map((d) => [d.name, d]));

    expect(byName.get('Alpha Kritis')).toEqual({
      id: 'i-critical-zero',
      sku: 'SKU-01',
      name: 'Alpha Kritis',
      category: 'dairy',
      uom: 'gram',
      stokAwal: 0,
      masuk: 0,
      keluar: 0,
      stokAkhir: 0,
      minStock: 10,
      biayaPerSatuan: 1000,
      totalNilai: 0,
      status: 'critical',
      leadTimeDays: 3,
      dailyUsage: 0,
      rop: 10,
      daysToStockout: null,
      reorderQty: 20,
      supplierName: 'Supplier Kopi Nusantara',
    });

    // Tanpa saldo -> biaya fallback purchasePriceIdr 2000, tetap critical
    expect(byName.get('Beta Tanpa Saldo')).toMatchObject({
      stokAwal: 0,
      stokAkhir: 0,
      minStock: 5,
      biayaPerSatuan: 2000,
      totalNilai: 0,
      status: 'critical',
      rop: 5,
      reorderQty: 10,
      daysToStockout: null,
      category: 'coffee_bean',
      supplierName: 'supplier kopi bali',
    });

    // Menipis: 5 - 10 + 30 = 25; dailyUsage 30/10 = 3; rop = 20 + 3*3 = 29; reorder = max(40, 30-5) = 40
    expect(byName.get('Gamma Menipis')).toMatchObject({
      stokAwal: 25,
      masuk: 10,
      keluar: 30,
      stokAkhir: 5,
      minStock: 20,
      biayaPerSatuan: 1000,
      totalNilai: 5000,
      status: 'low',
      dailyUsage: 3,
      rop: 29,
      daysToStockout: 1.7,
      reorderQty: 40,
      supplierName: 'CV Gula Manis',
      category: 'syrup',
    });

    // Overstock: avg balance 0 -> fallback lastPurchaseUnitCost 700; 500 > max(40, 30) & dailyUsage 0 < 10/30
    expect(byName.get('Delta Menumpuk')).toMatchObject({
      stokAwal: 500,
      masuk: 0,
      keluar: 0,
      stokAkhir: 500,
      minStock: 10,
      biayaPerSatuan: 700,
      totalNilai: 350000,
      status: 'overstock',
      rop: 10,
      reorderQty: 0,
      daysToStockout: null,
      supplierName: null,
      category: 'packaging',
    });

    // Pemakaian tinggi: dailyUsage 30 -> bukan overstock; rop 100; stokAwal = 500 + 300 = 800
    expect(byName.get('Epsilon Pemakaian Tinggi')).toMatchObject({
      stokAwal: 800,
      keluar: 300,
      stokAkhir: 500,
      biayaPerSatuan: 500,
      totalNilai: 250000,
      status: 'ok',
      dailyUsage: 30,
      rop: 100,
      daysToStockout: 16.7,
      reorderQty: 0,
    });

    // Batas low: onHand == minStock -> low, onHand <= rop -> reorderQty = max(10, 0-5) = 10
    expect(byName.get('Eta Batas Low')).toMatchObject({
      stokAkhir: 5,
      minStock: 5,
      status: 'low',
      rop: 5,
      reorderQty: 10,
    });

    // Dua gudang: 3 + 4 = 7; avg cost 4000 (baris avg 0 diabaikan NULLIF); mutasi Des hanya 10 masuk & 30 keluar
    expect(byName.get('Iota Dua Gudang')).toMatchObject({
      stokAwal: 27,
      masuk: 10,
      keluar: 30,
      stokAkhir: 7,
      minStock: 10,
      biayaPerSatuan: 4000,
      totalNilai: 28000,
      status: 'low',
      dailyUsage: 3,
      rop: 19,
      daysToStockout: 2.3,
      reorderQty: 23,
      supplierName: 'Supplier Rempah',
      category: 'flavor_powder',
    });

    // Saldo hanya di outlet lain: 0 utk outlet aktif, fallback biaya ke purchasePriceIdr 1500
    expect(byName.get('Kappa Outlet Lain')).toMatchObject({
      stokAwal: 0,
      masuk: 0,
      keluar: 0,
      stokAkhir: 0,
      biayaPerSatuan: 1500,
      totalNilai: 0,
      status: 'critical',
      rop: 10,
      reorderQty: 20,
      daysToStockout: null,
    });

    // Batas tanggal: keluar = 30 + 1 (1 Des 00:00) + 5 (10 Des 23:59:30) = 36; 30 Nov & 11 Des diabaikan
    // dailyUsage 3.6; rop = 10 + 3.6*2 = 17.2; reorder = max(20, ceil(3.6*9)-12 = 33-12=21) = 21
    expect(byName.get('Lambda Perlu Restock')).toMatchObject({
      stokAwal: 48,
      masuk: 0,
      keluar: 36,
      stokAkhir: 12,
      minStock: 10,
      biayaPerSatuan: 1000,
      totalNilai: 12000,
      status: 'ok',
      dailyUsage: 3.6,
      rop: 17.2,
      daysToStockout: 3.3,
      reorderQty: 21,
    });

    // Batas overstock: onHand == 4x minStock (40) -> tetap ok
    expect(byName.get('Theta Batas Over')).toMatchObject({
      stokAkhir: 40,
      status: 'ok',
      rop: 10,
      reorderQty: 0,
    });

    expect(byName.get('Zeta Aman')).toMatchObject({
      stokAwal: 20,
      stokAkhir: 20,
      status: 'ok',
      rop: 10,
      reorderQty: 0,
    });
  });

  it('filter status diterapkan di SQL sebelum LIMIT/OFFSET; total konsisten antar halaman', async () => {
    const t = setupStock();
    const ctx = ctxFor();

    const critical = await report(t, ctx, { status: 'critical' });
    expect(critical.total).toBe(3);
    expect(critical.data.map((d) => d.name)).toEqual([
      'Alpha Kritis',
      'Beta Tanpa Saldo',
      'Kappa Outlet Lain',
    ]);

    // Halaman 1 (limit 2) dari 3 hasil critical -> total tetap 3 walau hanya 2 baris
    const critP1 = await report(t, ctx, { status: 'critical', page: 1, limit: 2 });
    expect(critP1.total).toBe(3);
    expect(critP1.data.map((d) => d.name)).toEqual(['Alpha Kritis', 'Beta Tanpa Saldo']);
    // Halaman 2 -> sisa 1 baris, total tetap 3
    const critP2 = await report(t, ctx, { status: 'critical', page: 2, limit: 2 });
    expect(critP2.total).toBe(3);
    expect(critP2.data.map((d) => d.name)).toEqual(['Kappa Outlet Lain']);

    const low = await report(t, ctx, { status: 'low' });
    expect(low.total).toBe(3);
    expect(low.data.map((d) => d.name)).toEqual(['Eta Batas Low', 'Gamma Menipis', 'Iota Dua Gudang']);

    const over = await report(t, ctx, { status: 'overstock' });
    expect(over.total).toBe(1);
    expect(over.data.map((d) => d.name)).toEqual(['Delta Menumpuk']);

    const ok = await report(t, ctx, { status: 'ok' });
    expect(ok.total).toBe(4);
    expect(ok.data.map((d) => d.name)).toEqual([
      'Epsilon Pemakaian Tinggi',
      'Lambda Perlu Restock',
      'Theta Batas Over',
      'Zeta Aman',
    ]);
  });

  it('pagination 11 item (limit 5): halaman 1/2/3/4 konsisten, tanpa duplikat/terlewat, total benar', async () => {
    const t = setupStock();
    const ctx = ctxFor();
    const p1 = await report(t, ctx, { page: 1, limit: 5 });
    const p2 = await report(t, ctx, { page: 2, limit: 5 });
    const p3 = await report(t, ctx, { page: 3, limit: 5 });
    const p4 = await report(t, ctx, { page: 4, limit: 5 });

    expect([p1.total, p2.total, p3.total, p4.total]).toEqual([11, 11, 11, 11]);
    expect([p1.data.length, p2.data.length, p3.data.length, p4.data.length]).toEqual([5, 5, 1, 0]);
    expect([...p1.data, ...p2.data, ...p3.data].map((d) => d.name)).toEqual(ALL_NAMES);
    expect(p4.data).toEqual([]);
  });

  it('filter kategori & search (nama, SKU, supplierName; case-insensitive) digabung status + pagination', async () => {
    const t = setupStock();
    const ctx = ctxFor();

    const dairy = await report(t, ctx, { category: 'dairy' });
    expect(dairy.total).toBe(1);
    expect(dairy.data.map((d) => d.name)).toEqual(['Alpha Kritis']);

    const bean = await report(t, ctx, { category: 'coffee_bean' });
    expect(bean.total).toBe(7);
    expect(bean.data.map((d) => d.name)).toEqual([
      'Beta Tanpa Saldo',
      'Epsilon Pemakaian Tinggi',
      'Eta Batas Low',
      'Kappa Outlet Lain',
      'Lambda Perlu Restock',
      'Theta Batas Over',
      'Zeta Aman',
    ]);
    expect(bean.data.every((d) => d.category === 'coffee_bean')).toBe(true);

    // Search nama
    const byName = await report(t, ctx, { search: 'GAMMA' });
    expect(byName.total).toBe(1);
    expect(byName.data[0]!.name).toBe('Gamma Menipis');

    // Search SKU (case-insensitive)
    const bySku = await report(t, ctx, { search: 'sku-03' });
    expect(bySku.total).toBe(1);
    expect(bySku.data[0]!.name).toBe('Gamma Menipis');

    // Search supplierName (case-insensitive; null supplier tidak bikin error)
    const bySupplier = await report(t, ctx, { search: 'supplier kopi' });
    expect(bySupplier.total).toBe(2);
    expect(bySupplier.data.map((d) => d.name)).toEqual(['Alpha Kritis', 'Beta Tanpa Saldo']);

    const bySupplierRempah = await report(t, ctx, { search: 'supplier rempah' });
    expect(bySupplierRempah.total).toBe(1);
    expect(bySupplierRempah.data[0]!.name).toBe('Iota Dua Gudang');

    // Tidak ketemu
    const none = await report(t, ctx, { search: 'tidak-ada-yang-cocok' });
    expect(none).toEqual({ data: [], total: 0 });

    // Search + status: filter status tetap diterapkan sebelum limit/offset
    const supCritical = await report(t, ctx, { search: 'supplier kopi', status: 'critical' });
    expect(supCritical.total).toBe(2);
    expect(supCritical.data.map((d) => d.name)).toEqual(['Alpha Kritis', 'Beta Tanpa Saldo']);

    const supCriticalP2 = await report(t, ctx, { search: 'supplier kopi', status: 'critical', page: 2, limit: 1 });
    expect(supCriticalP2.total).toBe(2);
    expect(supCriticalP2.data.map((d) => d.name)).toEqual(['Beta Tanpa Saldo']);

    const supLow = await report(t, ctx, { search: 'supplier kopi', status: 'low' });
    expect(supLow).toEqual({ data: [], total: 0 });

    // Search 'sku-' cocok semua 11 item -> pagination limit 5 halaman 2
    const skuPage2 = await report(t, ctx, { search: 'sku-', page: 2, limit: 5 });
    expect(skuPage2.total).toBe(11);
    expect(skuPage2.data.map((d) => d.name)).toEqual(ALL_NAMES.slice(5, 10));
  });

  it('plan Starter: ROP & reorderQty dinonaktifkan (null/0), overstock tidak pernah aktif, item jadi ok', async () => {
    const t = setupStock();
    const ctx = ctxFor({ planCode: 'starter' });

    const all = await report(t, ctx);
    expect(all.total).toBe(11);
    expect(all.data.every((d) => d.rop === null)).toBe(true);
    expect(all.data.every((d) => d.reorderQty === 0)).toBe(true);

    const byName = new Map(all.data.map((d) => [d.name, d]));
    expect(byName.get('Delta Menumpuk')!.status).toBe('ok');
    expect(byName.get('Gamma Menipis')!.status).toBe('low');
    expect(byName.get('Alpha Kritis')!.status).toBe('critical');
    // dailyUsage tetap dihitung di Starter
    expect(byName.get('Gamma Menipis')!.dailyUsage).toBe(3);

    const over = await report(t, ctx, { status: 'overstock' });
    expect(over).toEqual({ data: [], total: 0 });

    const ok = await report(t, ctx, { status: 'ok' });
    expect(ok.total).toBe(5);
    expect(ok.data.map((d) => d.name)).toEqual([
      'Delta Menumpuk',
      'Epsilon Pemakaian Tinggi',
      'Lambda Perlu Restock',
      'Theta Batas Over',
      'Zeta Aman',
    ]);
  });

  it('activeOutletId null: saldo & mutasi dijumlah lintas outlet (Iota keluar 80, Kappa onHand 100)', async () => {
    const t = setupStock();
    const ctx = ctxFor({ activeOutletId: null });

    const res = await report(t, ctx);
    expect(res.total).toBe(11);
    const byName = new Map(res.data.map((d) => [d.name, d]));

    // Kappa: 100 - 0 + 20 = 120 stokAwal? (onHand 100 - masuk 0 + keluar 20 = 120), dailyUsage 2, rop 16, ok
    expect(byName.get('Kappa Outlet Lain')).toMatchObject({
      stokAwal: 120,
      keluar: 20,
      stokAkhir: 100,
      biayaPerSatuan: 1000,
      totalNilai: 100000,
      status: 'ok',
      dailyUsage: 2,
      rop: 16,
      daysToStockout: 50,
      reorderQty: 0,
    });

    // Iota: keluar = 30 (out-a1) + 50 (out-a2) = 80; dailyUsage 8; rop = 10 + 24 = 34
    // reorderQty = max(20, ceil(8*(3+7)) - 7 = 80 - 7 = 73) = 73; stokAwal = 7 - 10 + 80 = 77
    expect(byName.get('Iota Dua Gudang')).toMatchObject({
      stokAwal: 77,
      masuk: 10,
      keluar: 80,
      stokAkhir: 7,
      status: 'low',
      dailyUsage: 8,
      rop: 34,
      daysToStockout: 0.9,
      reorderQty: 73,
    });

    // Total status lintas outlet: critical 2, low 3, overstock 1, ok 5
    const critical = await report(t, ctx, { status: 'critical' });
    expect(critical.data.map((d) => d.name)).toEqual(['Alpha Kritis', 'Beta Tanpa Saldo']);
  });

  it('rentang tanggal pendek (1-5 Des = 5 hari): hanya mutasi dalam rentang & periodDays memengaruhi dailyUsage/ROP', async () => {
    const t = setupStock();
    const res = await report(t, ctxFor(), { from: '2026-12-01', to: '2026-12-05' });
    const byName = new Map(res.data.map((d) => [d.name, d]));

    // Gamma: keluar 30 (6 Des) di luar rentang; masuk 10 (5 Des) masuk -> stokAwal = 5 - 10 + 0 = -5
    expect(byName.get('Gamma Menipis')).toMatchObject({
      masuk: 10,
      keluar: 0,
      stokAwal: -5,
      stokAkhir: 5,
      dailyUsage: 0,
      rop: 20,
      daysToStockout: null,
      reorderQty: 40,
    });

    // Lambda: hanya -1 (1 Des 00:00) yang masuk rentang; periodDays 5 -> dailyUsage 0.2
    // rop = 10 + 0.2*2 = 10.4; onHand 12 > 10.4 -> reorderQty 0; daysToStockout = 12/0.2 = 60
    expect(byName.get('Lambda Perlu Restock')).toMatchObject({
      masuk: 0,
      keluar: 1,
      stokAwal: 13,
      stokAkhir: 12,
      dailyUsage: 0.2,
      rop: 10.4,
      daysToStockout: 60,
      reorderQty: 0,
    });

    // Delta: tanpa mutasi dalam rentang -> dailyUsage 0 -> overstock
    expect(byName.get('Delta Menumpuk')!.status).toBe('overstock');
  });
});
