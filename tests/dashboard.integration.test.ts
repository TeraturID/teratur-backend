import { describe, it, expect, afterEach, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from './helpers/sqlite-d1.js';
import {
  BASE_TS,
  seedBalance,
  seedIngredient,
  seedMovement,
  seedOrganization,
  seedOutlet,
  seedProduct,
  seedSale,
  seedSaleItem,
  seedUser,
  seedWarehouse,
} from './helpers/fixtures.js';
import { dbStorage } from '../src/db/client.js';
import { dashboardRepo, getChartMonthWindow } from '../src/modules/dashboard/dashboard.repo.js';
import { dashboardService } from '../src/modules/dashboard/dashboard.service.js';

const openDbs: TestDatabase[] = [];
afterEach(() => {
  vi.useRealTimers();
  while (openDbs.length > 0) openDbs.pop()!.close();
  vi.restoreAllMocks();
});

const newDb = (): TestDatabase => {
  const t = createTestDatabase();
  openDbs.push(t);
  return t;
};

const seedDailyMetric = (
  t: TestDatabase,
  row: {
    id: string;
    orgId: string;
    outletId: string;
    date: string;
    omsetNet: number;
    omsetGross?: number;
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
    omset_gross_idr: row.omsetGross ?? row.omsetNet,
    cogs_idr: row.cogs ?? 0,
    opex_idr: row.opex ?? 0,
    waste_idr: row.waste ?? 0,
    trx_count: row.trx ?? 1,
    updated_at: BASE_TS,
  });
};

describe('getChartMonthWindow', () => {
  it.each([
    ['2026-12-25', '2026-07-01', '2026-12-25'],
    ['2026-01-15', '2025-08-01', '2026-01-15'],
    ['2026-03-31', '2025-10-01', '2026-03-31'],
    ['2026-06-30', '2026-01-01', '2026-06-30'],
    ['2026-07-01', '2026-02-01', '2026-07-01'],
    ['2026-01-01', '2025-08-01', '2026-01-01'],
  ])('%s -> %s s.d. %s', (todayWita, startDate, endDate) => {
    expect(getChartMonthWindow(todayWita)).toEqual({ startDate, endDate });
  });
});

describe('dashboardRepo: grafik 6 bulan WITA, menu performance, low stock', () => {
  const setupDashboard = () => {
    const t = newDb();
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
    seedProduct(t, { id: 'prod-1', organizationId: 'org-a', sku: 'P1', name: 'Menu' });
    seedProduct(t, { id: 'prod-b', organizationId: 'org-b', sku: 'PB', name: 'Menu B' });

    const dm = (id: string, orgId: string, outletId: string, date: string, omsetNet: number, cogs: number, opex: number, extra: Record<string, unknown> = {}) =>
      seedDailyMetric(t, {
        id,
        orgId,
        outletId,
        date,
        omsetNet,
        omsetGross: omsetNet + 50,
        cogs,
        opex,
        waste: 1,
        trx: 1,
        ...extra,
      });

    // out-a1: Juni 2026 (di luar window 6 bulan utk today 2026-12-25)
    dm('dm-jun', 'org-a', 'out-a1', '2026-06-30', 999, 100, 50);
    // Juli: 2 hari (termasuk tanggal 1) -> 300/90/30
    dm('dm-jul-1', 'org-a', 'out-a1', '2026-07-01', 100, 30, 10);
    dm('dm-jul-2', 'org-a', 'out-a1', '2026-07-15', 200, 60, 20);
    dm('dm-aug', 'org-a', 'out-a1', '2026-08-10', 400, 100, 40);
    dm('dm-sep', 'org-a', 'out-a1', '2026-09-05', 500, 150, 50);
    dm('dm-oct', 'org-a', 'out-a1', '2026-10-10', 600, 200, 60);
    dm('dm-nov', 'org-a', 'out-a1', '2026-11-11', 700, 250, 70);
    // Desember: 2 hari (termasuk hari ini 2026-12-25), + 1 hari setelah today & 1 tahun lalu yg harus diabaikan
    dm('dm-dec-1', 'org-a', 'out-a1', '2026-12-01', 800, 300, 80);
    dm('dm-dec-2', 'org-a', 'out-a1', '2026-12-25', 1000, 350, 90);
    dm('dm-dec-future', 'org-a', 'out-a1', '2026-12-26', 5000, 0, 0);
    dm('dm-last-year', 'org-a', 'out-a1', '2025-12-31', 777, 0, 0);
    // outlet & organisasi lain
    dm('dm-a2', 'org-a', 'out-a2', '2026-12-10', 50000, 1000, 500);
    dm('dm-b1', 'org-b', 'out-b1', '2026-12-10', 90000, 0, 0);

    // ===== Menu performance =====
    const sale = (
      id: string,
      soldAt: string,
      opts: {
        orgId?: string;
        outletId?: string;
        warehouseId?: string;
        cashierUserId?: string;
        status?: string;
      } = {}
    ) =>
      seedSale(t, {
        id,
        organizationId: opts.orgId ?? 'org-a',
        outletId: opts.outletId ?? 'out-a1',
        warehouseId: opts.warehouseId ?? 'wh-a1',
        noNota: `INV-${id}`,
        soldAt: Date.parse(soldAt),
        cashierUserId: opts.cashierUserId ?? 'u-a',
        status: opts.status ?? 'paid',
      });
    const item = (id: string, saleId: string, orgId: string, name: string, qty: number, price: number, cogs: number) =>
      seedSaleItem(t, {
        id,
        organizationId: orgId,
        saleId,
        productId: orgId === 'org-b' ? 'prod-b' : 'prod-1',
        nameSnapshot: name,
        qty,
        unitPriceIdr: price,
        unitCogsIdr: cogs,
        lineTotalIdr: qty * price,
        lineCogsIdr: qty * cogs,
      });

    // Batas WITA: 1 Des 2026 00:00 WITA = 30 Nov 2026 16:00 UTC (masuk)
    sale('s1', '2026-12-01T00:00:00+08:00');
    item('si-matcha', 's1', 'org-a', 'Matcha', 20, 25000, 10000);
    item('si-kopi-1', 's1', 'org-a', 'Kopi Susu', 10, 20000, 8000);
    // 31 Des 2026 23:59:59 WITA (masuk)
    sale('s2', '2026-12-31T23:59:59+08:00');
    item('si-kopi-2', 's2', 'org-a', 'Kopi Susu', 5, 22000, 9000);
    item('si-roti', 's2', 'org-a', 'Roti Bakar', 12, 15000, 5000);
    item('si-teh', 's2', 'org-a', 'Es Teh', 8, 8000, 2000);
    item('si-croissant', 's2', 'org-a', 'Croissant', 6, 18000, 6000);
    item('si-brownies', 's2', 'org-a', 'Brownies', 1, 10000, 4000);
    // Di luar periode (30 Nov 23:59:59 WITA & 1 Jan 2027 00:00 WITA)
    sale('s0', '2026-11-30T23:59:59+08:00');
    item('si-nov', 's0', 'org-a', 'November', 50, 10000, 1000);
    sale('s3', '2027-01-01T00:00:00+08:00');
    item('si-jan', 's3', 'org-a', 'Januari', 50, 10000, 1000);
    // Status bukan paid
    sale('s4', '2026-12-15T12:00:00+08:00', { status: 'cancelled' });
    item('si-batal', 's4', 'org-a', 'Batal', 1000, 10000, 1000);
    sale('s5', '2026-12-15T12:00:00+08:00', { status: 'pending' });
    item('si-pending', 's5', 'org-a', 'Pending', 1000, 10000, 1000);
    // Outlet lain (org sama) & organisasi lain
    sale('s6', '2026-12-15T12:00:00+08:00', { outletId: 'out-a2', warehouseId: 'wh-a2' });
    item('si-outlet2', 's6', 'org-a', 'Outlet Dua', 99, 10000, 1000);
    sale('s7', '2026-12-15T12:00:00+08:00', {
      orgId: 'org-b',
      outletId: 'out-b1',
      warehouseId: 'wh-b1',
      cashierUserId: 'u-b',
    });
    item('si-orgb', 's7', 'org-b', 'Org B', 500, 10000, 1000);

    // ===== Low stock items =====
    let ingSeq = 0;
    const ing = (id: string, name: string, minStock: number, extra: Record<string, unknown> = {}) =>
      seedIngredient(t, {
        id,
        organizationId: 'org-a',
        sku: `SKU-${++ingSeq}`,
        name,
        minStock,
        supplierName: `Supplier ${name}`,
        uom: 'gram',
        ...extra,
      });
    const bal = (id: string, itemId: string, outletId: string, warehouseId: string, qty: number, extra: Record<string, unknown> = {}) =>
      seedBalance(t, {
        id,
        organizationId: 'org-a',
        outletId,
        warehouseId,
        itemId,
        qtyOnHand: qty,
        ...extra,
      });

    ing('ls-zero-nobalance', 'A Tanpa Saldo', 10);
    // saldo produk (item_type product) untuk itemId sama harus diabaikan
    bal('bal-prod', 'ls-zero-nobalance', 'out-a1', 'wh-a1', 999, { itemType: 'product' });
    ing('ls-zero-other-outlet', 'B Nol Outlet Lain', 10);
    bal('bal-b-a2', 'ls-zero-other-outlet', 'out-a2', 'wh-a2', 100);
    ing('ls-low-multiwh', 'C Menipis Dua Gudang', 10);
    bal('bal-c-1', 'ls-low-multiwh', 'out-a1', 'wh-a1', 2);
    bal('bal-c-2', 'ls-low-multiwh', 'out-a1', 'wh-a1b', 3);
    ing('ls-critical-sum-zero', 'D Kritis Nol', 5);
    bal('bal-d-1', 'ls-critical-sum-zero', 'out-a1', 'wh-a1', 10);
    bal('bal-d-2', 'ls-critical-sum-zero', 'out-a1', 'wh-a1b', -10);
    ing('ls-safe', 'E Aman', 10);
    bal('bal-e', 'ls-safe', 'out-a1', 'wh-a1', 25);
    ing('ls-boundary-4x', 'F Batas 4x', 10);
    bal('bal-f', 'ls-boundary-4x', 'out-a1', 'wh-a1', 40);
    ing('ls-overstock', 'G Overstock Kandidat', 10);
    bal('bal-g', 'ls-overstock', 'out-a1', 'wh-a1', 41);
    ing('ls-overstock-multi', 'H Overstock Multi', 10);
    bal('bal-h-1', 'ls-overstock-multi', 'out-a1', 'wh-a1', 20);
    bal('bal-h-2', 'ls-overstock-multi', 'out-a2', 'wh-a2', 30);
    ing('ls-deleted', 'Deletados', 10, { deletedAt: BASE_TS });
    bal('bal-del', 'ls-deleted', 'out-a1', 'wh-a1', 0);
    seedIngredient(t, { id: 'ls-org-b', organizationId: 'org-b', sku: 'B-1', name: 'Org B Item', minStock: 10 });
    t.insert('inventory_balances', {
      id: 'bal-orgb',
      organization_id: 'org-b',
      outlet_id: 'out-b1',
      warehouse_id: 'wh-b1',
      item_type: 'ingredient',
      item_id: 'ls-org-b',
      qty_on_hand: 0,
      qty_reserved: 0,
      avg_unit_cost: 0,
      updated_at: BASE_TS,
    });

    return t;
  };

  describe('getMonthlyChartData', () => {
    it('hanya 6 bulan kalender WITA terakhir, urut naik, batas tanggal inklusif, exclude outlet/org lain', async () => {
      const t = setupDashboard();
      const chart = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getMonthlyChartData('org-a', 'out-a1', true, '2026-12-25')
      );

      expect(chart).toEqual([
        { month: '2026-07', omsetIdr: 300, cogsIdr: 90, profitIdr: 180 },
        { month: '2026-08', omsetIdr: 400, cogsIdr: 100, profitIdr: 260 },
        { month: '2026-09', omsetIdr: 500, cogsIdr: 150, profitIdr: 300 },
        { month: '2026-10', omsetIdr: 600, cogsIdr: 200, profitIdr: 340 },
        { month: '2026-11', omsetIdr: 700, cogsIdr: 250, profitIdr: 380 },
        { month: '2026-12', omsetIdr: 1800, cogsIdr: 650, profitIdr: 980 },
      ]);
    });

    it('includeOpex=false (Starter) menghitung profit tanpa opex', async () => {
      const t = setupDashboard();
      const chart = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getMonthlyChartData('org-a', 'out-a1', false, '2026-12-25')
      );
      expect(chart.map((c) => c.profitIdr)).toEqual([210, 300, 350, 400, 450, 1150]);
    });

    it('outletId null menggabungkan seluruh outlet org (out-a2 ikut), org lain tetap terisolasi', async () => {
      const t = setupDashboard();
      const chart = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getMonthlyChartData('org-a', null, true, '2026-12-25')
      );
      expect(chart).toHaveLength(6);
      expect(chart[5]).toEqual({ month: '2026-12', omsetIdr: 51800, cogsIdr: 1650, profitIdr: 49480 });
      expect(chart.some((c) => c.omsetIdr >= 90000)).toBe(false);
    });

    it('window mengikuti todayWita: 2026-06-30 -> hanya Juni 2026 (Jan-Jun), data Juli+ tidak ikut', async () => {
      const t = setupDashboard();
      const chart = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getMonthlyChartData('org-a', 'out-a1', true, '2026-06-30')
      );
      expect(chart).toEqual([{ month: '2026-06', omsetIdr: 999, cogsIdr: 100, profitIdr: 849 }]);
    });
  });

  describe('getMenuPerformance', () => {
    it('batas hari WITA (00:00 s.d. 23:59:59), hanya paid, org & outlet aktif, top 5 by qty, agregasi per nama', async () => {
      const t = setupDashboard();
      const rows = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getMenuPerformance('org-a', 'out-a1', '2026-12-01', '2026-12-31')
      );

      expect(rows.map((r) => r.name)).toEqual(['Matcha', 'Kopi Susu', 'Roti Bakar', 'Es Teh', 'Croissant']);
      expect(rows[0]).toEqual({
        name: 'Matcha',
        soldCount: 20,
        sellingPriceIdr: 25000,
        cogsIdr: 10000,
        grossProfitIdr: 300000,
      });
      // Kopi Susu: 2 transaksi (10 @20000/8000 + 5 @22000/9000)
      expect(rows[1]).toEqual({
        name: 'Kopi Susu',
        soldCount: 15,
        sellingPriceIdr: 22000,
        cogsIdr: 9000,
        grossProfitIdr: 185000,
      });
      expect(rows.map((r) => r.name)).not.toContain('Brownies');
      expect(rows.map((r) => r.name)).not.toContain('November');
      expect(rows.map((r) => r.name)).not.toContain('Januari');
      expect(rows.map((r) => r.name)).not.toContain('Batal');
      expect(rows.map((r) => r.name)).not.toContain('Pending');
      expect(rows.map((r) => r.name)).not.toContain('Outlet Dua');

      // outletId null -> Outlet Dua (99) ikut dan menduduki peringkat 1
      const allOutlets = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getMenuPerformance('org-a', null, '2026-12-01', '2026-12-31')
      );
      expect(allOutlets.map((r) => r.name)).toEqual(['Outlet Dua', 'Matcha', 'Kopi Susu', 'Roti Bakar', 'Es Teh']);
      expect(allOutlets.map((r) => r.name)).not.toContain('Org B');
    });

    it('satu hari (from == to): hanya transaksi di hari WITA itu', async () => {
      const t = setupDashboard();
      const des1 = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getMenuPerformance('org-a', 'out-a1', '2026-12-01', '2026-12-01')
      );
      expect(des1.map((r) => [r.name, r.soldCount])).toEqual([
        ['Matcha', 20],
        ['Kopi Susu', 10],
      ]);

      // 15 Des out-a1 hanya punya sale cancelled & pending -> kosong
      const des15 = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getMenuPerformance('org-a', 'out-a1', '2026-12-15', '2026-12-15')
      );
      expect(des15).toEqual([]);
    });
  });

  describe('getLowStockItems', () => {
    it('agregasi saldo per item (lintas gudang), LEFT JOIN item tanpa saldo, filter item_type, exclude deleted/org lain', async () => {
      const t = setupDashboard();
      const rows = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getLowStockItems('org-a', 'out-a1')
      );

      // qty 0 dulu (nama asc), lalu qty 5, lalu kandidat overstock (> 4x min)
      expect(rows.map((r) => r.id)).toEqual([
        'ls-zero-nobalance',
        'ls-zero-other-outlet',
        'ls-critical-sum-zero',
        'ls-low-multiwh',
        'ls-overstock',
      ]);

      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get('ls-zero-nobalance')).toMatchObject({
        name: 'A Tanpa Saldo',
        currentQty: 0,
        minStock: 10,
        uom: 'gram',
        supplierName: 'Supplier A Tanpa Saldo',
      });
      // saldo hanya di outlet lain -> 0 untuk outlet aktif; saldo produk diabaikan
      expect(byId.get('ls-zero-other-outlet')!.currentQty).toBe(0);
      // 2 + 3 = 5 (satu baris, tidak duplikat)
      expect(byId.get('ls-low-multiwh')!.currentQty).toBe(5);
      // 10 + (-10) = 0
      expect(byId.get('ls-critical-sum-zero')!.currentQty).toBe(0);
      expect(byId.get('ls-overstock')!.currentQty).toBe(41);
      // item aman / tepat 4x min / deleted / org lain tidak ikut
      expect(rows.some((r) => r.id === 'ls-safe')).toBe(false);
      expect(rows.some((r) => r.id === 'ls-boundary-4x')).toBe(false);
      expect(rows.some((r) => r.id === 'ls-deleted')).toBe(false);
      expect(rows.some((r) => r.id === 'ls-org-b')).toBe(false);
    });

    it('outletId null: saldo dijumlah lintas outlet (tanpa duplikasi baris) dan urutan tetap deterministik', async () => {
      const t = setupDashboard();
      const rows = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getLowStockItems('org-a', null)
      );

      expect(rows.map((r) => r.id)).toEqual([
        'ls-zero-nobalance',
        'ls-critical-sum-zero',
        'ls-low-multiwh',
        'ls-overstock',
        'ls-overstock-multi',
        'ls-zero-other-outlet',
      ]);
      const byId = new Map(rows.map((r) => [r.id, r]));
      expect(byId.get('ls-overstock-multi')!.currentQty).toBe(50); // 20 (out-a1) + 30 (out-a2), 1 baris
      expect(byId.get('ls-zero-other-outlet')!.currentQty).toBe(100);
    });

    it('limit 10 + urutan deterministik di antara kandidat kritis/menipis', async () => {
      const t = newDb();
      seedOrganization(t, 'org-limit');
      seedOutlet(t, 'out-l', 'org-limit');
      seedWarehouse(t, 'wh-l', 'org-limit', 'out-l');

      // 12 item kritis (qty 0, min 10) dengan nama acak + 1 item menipis (qty 5)
      const names = [
        'Item 09', 'Item 03', 'Item 11', 'Item 01', 'Item 07', 'Item 05',
        'Item 12', 'Item 02', 'Item 10', 'Item 04', 'Item 08', 'Item 06',
      ];
      names.forEach((name, i) => {
        seedIngredient(t, { id: `lim-${String(i).padStart(2, '0')}`, organizationId: 'org-limit', sku: `L-${i}`, name, minStock: 10 });
      });
      seedIngredient(t, { id: 'lim-low', organizationId: 'org-limit', sku: 'L-LOW', name: 'Item 00 Menipis', minStock: 10 });
      seedBalance(t, { id: 'bal-lim-low', organizationId: 'org-limit', outletId: 'out-l', warehouseId: 'wh-l', itemId: 'lim-low', qtyOnHand: 5 });

      const first = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getLowStockItems('org-limit', 'out-l')
      );
      const second = await dbStorage.run(t.db as any, () =>
        dashboardRepo.getLowStockItems('org-limit', 'out-l')
      );

      expect(first).toHaveLength(10);
      expect(first.map((r) => r.name)).toEqual([
        'Item 01', 'Item 02', 'Item 03', 'Item 04', 'Item 05',
        'Item 06', 'Item 07', 'Item 08', 'Item 09', 'Item 10',
      ]);
      // qty 5 (Item 00 Menipis), Item 11, Item 12 terpotong limit 10
      expect(first.some((r) => r.name === 'Item 00 Menipis')).toBe(false);
      expect(second.map((r) => r.id)).toEqual(first.map((r) => r.id));
    });
  });

  describe('dashboardService.getDashboardData: paralel 7 query + pemetaan KPI/status/margin', () => {
    const setupService = () => {
      // DB terisolasi agar data fixture test repo lain tidak memengaruhi agregasi
      const t = newDb();
      seedOrganization(t, 'org-a');
      seedOrganization(t, 'org-b');
      seedOutlet(t, 'out-a1', 'org-a');
      seedOutlet(t, 'out-b1', 'org-b');
      seedWarehouse(t, 'wh-a1', 'org-a', 'out-a1');
      seedWarehouse(t, 'wh-b1', 'org-b', 'out-b1');
      seedUser(t, 'u-a', 'Owner A');
      seedProduct(t, { id: 'prod-1', organizationId: 'org-a', sku: 'P1', name: 'Menu' });
      seedProduct(t, { id: 'prod-b', organizationId: 'org-b', sku: 'PB', name: 'Menu B' });

      // low stock: kritis (stok 0), kritis tanpa saldo, menipis dgn burnRate, overstock, aman (tidak muncul)
      seedIngredient(t, { id: 'sv-air', organizationId: 'org-a', sku: 'SV-1', name: 'Air Mineral', minStock: 5 });
      seedIngredient(t, { id: 'sv-susu', organizationId: 'org-a', sku: 'SV-2', name: 'Susu Segar', minStock: 10 });
      seedBalance(t, { id: 'b-sv-susu', organizationId: 'org-a', outletId: 'out-a1', warehouseId: 'wh-a1', itemId: 'sv-susu', qtyOnHand: 0 });
      seedIngredient(t, { id: 'sv-kopi', organizationId: 'org-a', sku: 'SV-3', name: 'Kopi Bubuk', minStock: 10 });
      seedBalance(t, { id: 'b-sv-kopi', organizationId: 'org-a', outletId: 'out-a1', warehouseId: 'wh-a1', itemId: 'sv-kopi', qtyOnHand: 5 });
      seedIngredient(t, { id: 'sv-gula', organizationId: 'org-a', sku: 'SV-4', name: 'Gula Pasir', minStock: 10 });
      seedBalance(t, { id: 'b-sv-gula', organizationId: 'org-a', outletId: 'out-a1', warehouseId: 'wh-a1', itemId: 'sv-gula', qtyOnHand: 100 });
      seedIngredient(t, { id: 'sv-teh', organizationId: 'org-a', sku: 'SV-5', name: 'Teh Tubruk', minStock: 10 });
      seedBalance(t, { id: 'b-sv-teh', organizationId: 'org-a', outletId: 'out-a1', warehouseId: 'wh-a1', itemId: 'sv-teh', qtyOnHand: 25 });
      // item org lain dengan saldo 0 tidak boleh masuk
      seedIngredient(t, { id: 'sv-orgb', organizationId: 'org-b', sku: 'SV-B', name: 'Org B', minStock: 10 });
      t.insert('inventory_balances', {
        id: 'b-sv-orgb',
        organization_id: 'org-b',
        outlet_id: 'out-b1',
        warehouse_id: 'wh-b1',
        item_type: 'ingredient',
        item_id: 'sv-orgb',
        qty_on_hand: 0,
        qty_reserved: 0,
        avg_unit_cost: 0,
        updated_at: BASE_TS,
      });

      // mutasi keluar 7 hari terakhir (now = 2026-12-25T05:00Z): Kopi -14 -> burnRate 2/hari; Gula -28 di luar 7 hari -> diabaikan
      seedMovement(t, { id: 'mv-kopi-1', organizationId: 'org-a', outletId: 'out-a1', warehouseId: 'wh-a1', itemId: 'sv-kopi', qty: -10, occurredAt: Date.parse('2026-12-20T10:00:00+08:00'), actorUserId: 'u-a' });
      seedMovement(t, { id: 'mv-kopi-2', organizationId: 'org-a', outletId: 'out-a1', warehouseId: 'wh-a1', itemId: 'sv-kopi', qty: -4, occurredAt: Date.parse('2026-12-24T10:00:00+08:00'), actorUserId: 'u-a' });
      seedMovement(t, { id: 'mv-gula-old', organizationId: 'org-a', outletId: 'out-a1', warehouseId: 'wh-a1', itemId: 'sv-gula', qty: -28, occurredAt: Date.parse('2026-12-10T10:00:00+08:00'), actorUserId: 'u-a' });

      // daily metrics untuk hari ini (2026-12-25), kemarin, dan bulan-bulan grafik
      dmSvc(t, 'sv-dm-today', '2026-12-25', 1_000_000, 1_100_000, 400_000, 100_000, 10_000, 20);
      dmSvc(t, 'sv-dm-yest', '2026-12-24', 800_000, 880_000, 300_000, 50_000, 5_000, 15);
      dmSvc(t, 'sv-dm-jul', '2026-07-01', 100, 100, 10, 5, 0, 1);
      dmSvc(t, 'sv-dm-nov', '2026-11-15', 500, 500, 100, 50, 0, 1);
      dmSvc(t, 'sv-dm-jun', '2026-06-30', 9999, 9999, 0, 0, 0, 1);

      // penjualan untuk menuPerformance & recentSales
      const mkSale = (id: string, soldAt: string, status = 'paid') =>
        seedSale(t, {
          id,
          organizationId: 'org-a',
          outletId: 'out-a1',
          warehouseId: 'wh-a1',
          noNota: `INV-${id}`,
          soldAt: Date.parse(soldAt),
          cashierUserId: 'u-a',
          status,
          totalIdr: 100_000,
        });
      mkSale('sv-s-today-1', '2026-12-25T00:30:00+08:00'); // = 24 Des 16:30 UTC, tetap 25 Des WITA
      mkSale('sv-s-today-2', '2026-12-25T10:00:00+08:00');
      mkSale('sv-s-cancelled', '2026-12-25T11:00:00+08:00', 'cancelled');
      mkSale('sv-s-yest', '2026-12-24T23:59:59+08:00');
      mkSale('sv-s-prev', '2026-12-24T12:00:00+08:00');

      const mkItem = (id: string, saleId: string, name: string, qty: number, price: number, cogs: number) =>
        seedSaleItem(t, {
          id,
          organizationId: 'org-a',
          saleId,
          productId: 'prod-1',
          nameSnapshot: name,
          qty,
          unitPriceIdr: price,
          unitCogsIdr: cogs,
          lineTotalIdr: qty * price,
          lineCogsIdr: qty * cogs,
        });
      mkItem('sv-i-1', 'sv-s-today-1', 'Kopi Susu', 2, 20000, 8000);
      mkItem('sv-i-2', 'sv-s-today-1', 'Roti Bakar', 1, 15000, 5000);
      mkItem('sv-i-3', 'sv-s-today-2', 'Kopi Susu', 3, 22000, 9000);
      mkItem('sv-i-4', 'sv-s-yest', 'Menu Kemarin', 100, 10000, 2000);
      mkItem('sv-i-5', 'sv-s-cancelled', 'Batal', 50, 10000, 2000);

      return t;
    };

    const dmSvc = (
      t: TestDatabase,
      id: string,
      date: string,
      omsetNet: number,
      omsetGross: number,
      cogs: number,
      opex: number,
      waste: number,
      trx: number
    ) =>
      seedDailyMetric(t, {
        id,
        orgId: 'org-a',
        outletId: 'out-a1',
        date,
        omsetNet,
        omsetGross,
        cogs,
        opex,
        waste,
        trx,
      });

    it('growth: 7 query dimulai serentak dgn argumen tanggal WITA benar, KPI/grafik/lowStock/menu terpetakan', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-25T05:00:00.000Z')); // 13:00 WITA, 25 Des 2026

      const t = setupService();
      const callOrder: string[] = [];
      const argLog: Record<string, unknown[][]> = {};
      const repo = dashboardRepo as unknown as Record<string, (...args: unknown[]) => unknown>;
      for (const name of [
        'getMetricsAggregation',
        'getMonthlyChartData',
        'getLowStockItems',
        'getOutQtyLast7Days',
        'getMenuPerformance',
        'getRecentSales',
      ]) {
        const original = repo[name]!.bind(dashboardRepo);
        vi.spyOn(dashboardRepo as any, name).mockImplementation((...args: unknown[]) => {
          callOrder.push(name);
          (argLog[name] ??= []).push(args);
          return original(...args);
        });
      }

      const data = await dbStorage.run(t.db as any, () =>
        dashboardService.getDashboardData('org-a', 'out-a1', { range: 'today' }, 'growth')
      );

      // Semua 7 query dimulai sebelum ada yang di-await -> bukti paralel via Promise.all
      expect(callOrder).toEqual([
        'getMetricsAggregation',
        'getMetricsAggregation',
        'getMonthlyChartData',
        'getLowStockItems',
        'getOutQtyLast7Days',
        'getMenuPerformance',
        'getRecentSales',
      ]);
      expect(argLog.getMetricsAggregation).toEqual([
        ['org-a', 'out-a1', '2026-12-25', '2026-12-25'],
        ['org-a', 'out-a1', '2026-12-24', '2026-12-24'],
      ]);
      expect(argLog.getMonthlyChartData).toEqual([['org-a', 'out-a1', true]]);
      expect(argLog.getMenuPerformance).toEqual([['org-a', 'out-a1', '2026-12-25', '2026-12-25']]);

      expect(data.kpis).toEqual({
        omsetNetIdr: 1_000_000,
        omsetGrossIdr: 1_100_000,
        trxCount: 20,
        cogsIdr: 400_000,
        cogsRatioPct: 40,
        nettProfitIdr: 500_000,
        nettMarginPct: 50,
        criticalSkuCount: 2,
        wasteIdr: 10_000,
        wastePct: 1,
        trends: { omsetPct: 25, cogsPct: 33.3, profitPct: 11.1 },
      });

      // Grafik: window 2026-07-01..2026-12-25 (Jun & data di luar window tidak ikut).
      // Desember = hari ini (1.000.000) + kemarin 24 Des (800.000) -> 1.800.000; profit 1.800.000-700.000-150.000 = 950.000.
      expect(data.chart).toEqual([
        { month: '2026-07', omsetIdr: 100, cogsIdr: 10, profitIdr: 85 },
        { month: '2026-11', omsetIdr: 500, cogsIdr: 100, profitIdr: 350 },
        { month: '2026-12', omsetIdr: 1_800_000, cogsIdr: 700_000, profitIdr: 950_000 },
      ]);

      // Low stock: urut kritis/menipis dulu, burnRate 7 hari, status overstock sesuai aturan service
      expect(data.lowStock.map((r: any) => [r.id, r.currentQty, r.burnRatePerDay, r.status])).toEqual([
        ['sv-air', 0, 0, 'critical'],
        ['sv-susu', 0, 0, 'critical'],
        ['sv-kopi', 5, 2, 'low'],
        ['sv-gula', 100, 0, 'overstock'],
      ]);
      expect(data.lowStock.some((r: any) => r.id === 'sv-teh')).toBe(false);

      // Menu performance hari ini (WITA): 25 Des 00:30 WITA ikut, 24 Des 23:59:59 tidak
      expect(data.menuPerformance).toEqual([
        { name: 'Kopi Susu', soldCount: 5, sellingPriceIdr: 22000, cogsIdr: 9000, grossProfitIdr: 63000, marginPct: 59.1 },
        { name: 'Roti Bakar', soldCount: 1, sellingPriceIdr: 15000, cogsIdr: 5000, grossProfitIdr: 10000, marginPct: 66.7 },
      ]);

      expect(data.recentSales.map((s: any) => s.id)).toEqual([
        'sv-s-today-2',
        'sv-s-today-1',
        'sv-s-yest',
        'sv-s-prev',
      ]);
    });

    it('starter: opex & waste 0, profit tanpa opex, margin menu null, lowStock/grafik tetap konsisten', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-25T05:00:00.000Z'));

      const t = setupService();
      const data = await dbStorage.run(t.db as any, () =>
        dashboardService.getDashboardData('org-a', 'out-a1', { range: 'today' }, 'starter')
      );

      expect(data.kpis).toEqual({
        omsetNetIdr: 1_000_000,
        omsetGrossIdr: 1_100_000,
        trxCount: 20,
        cogsIdr: 400_000,
        cogsRatioPct: 40,
        nettProfitIdr: 600_000,
        nettMarginPct: 60,
        criticalSkuCount: 2,
        wasteIdr: 0,
        wastePct: 0,
        trends: { omsetPct: 25, cogsPct: 33.3, profitPct: 20 },
      });
      // Starter: profit tanpa opex -> Des 1.800.000 - 700.000 = 1.100.000
      expect(data.chart.map((c: any) => c.profitIdr)).toEqual([90, 400, 1_100_000]);
      expect(data.menuPerformance.map((m: any) => m.marginPct)).toEqual([null, null]);
      // lowStock tidak tergantung plan
      expect(data.lowStock.map((r: any) => r.status)).toEqual(['critical', 'critical', 'low', 'overstock']);
    });
  });
});
