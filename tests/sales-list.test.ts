import { describe, it, expect, afterEach, vi } from 'vitest';
import { createTestDatabase, type TestDatabase } from './helpers/sqlite-d1.js';
import {
  BASE_TS,
  seedOrganization,
  seedOutlet,
  seedProduct,
  seedSale,
  seedSaleItem,
  seedStaff,
  seedUser,
  seedWarehouse,
} from './helpers/fixtures.js';
import { dbStorage } from '../src/db/client.js';
import { salesService } from '../src/modules/sales/sales.service.js';
import { salesRepo } from '../src/modules/sales/sales.repo.js';
import { HttpError } from '../src/middleware/errorHandler.js';
import type { RequestContext } from '../src/types/hono.js';

const openDbs: TestDatabase[] = [];
afterEach(() => {
  while (openDbs.length > 0) openDbs.pop()!.close();
  vi.restoreAllMocks();
});

const ctxFor = (overrides: Partial<RequestContext> = {}): RequestContext => ({
  requestId: 'req-sales-test',
  userId: 'u-owner',
  organizationId: 'org-a',
  orgRole: 'owner',
  staffRole: null,
  staffId: null,
  outletIds: ['out-a1', 'out-a2'],
  activeOutletId: 'out-a1',
  planCode: 'starter',
  planStatus: 'active',
  ...overrides,
});

const setupSales = () => {
  const t = createTestDatabase();
  openDbs.push(t);

  seedOrganization(t, 'org-a');
  seedOrganization(t, 'org-b');
  seedOutlet(t, 'out-a1', 'org-a');
  seedOutlet(t, 'out-a2', 'org-a');
  seedOutlet(t, 'out-b1', 'org-b');
  seedWarehouse(t, 'wh-a1', 'org-a', 'out-a1');
  seedWarehouse(t, 'wh-a2', 'org-a', 'out-a2');
  seedWarehouse(t, 'wh-b1', 'org-b', 'out-b1');

  seedUser(t, 'u-owner', 'Owner A');
  seedUser(t, 'u-cashier', 'Kasir User');
  seedUser(t, 'u-fallback', 'Fallback User');
  seedUser(t, 'u-b', 'Owner B');

  seedStaff(t, {
    id: 'staff-1',
    organizationId: 'org-a',
    outletId: 'out-a1',
    userId: 'u-cashier',
    name: 'Budi Staff',
    staffRole: 'cashier',
  });

  seedProduct(t, { id: 'prod-1', organizationId: 'org-a', sku: 'P1', name: 'Kopi Susu' });
  seedProduct(t, { id: 'prod-2', organizationId: 'org-a', sku: 'P2', name: 'Roti Bakar' });
  seedProduct(t, { id: 'prod-3', organizationId: 'org-a', sku: 'P3', name: 'Es Teh' });

  const sale = (overrides: any) =>
    seedSale(t, {
      organizationId: 'org-a',
      outletId: 'out-a1',
      warehouseId: 'wh-a1',
      cashierUserId: 'u-owner',
      ...overrides,
    });

  // 5 transaksi di out-a1 dengan sold_at berurutan naik s1..s5
  sale({ id: 's1', noNota: 'INV/2026/12/0001', soldAt: Date.parse('2026-12-05T03:00:00Z'), cashierUserId: 'u-cashier', cashierStaffId: 'staff-1', orderType: 'dine_in', paymentMethod: 'cash', customerName: 'Andi', status: 'paid' });
  sale({ id: 's2', noNota: 'INV/2026/12/0002', soldAt: Date.parse('2026-12-06T03:00:00Z'), cashierUserId: 'u-fallback', cashierStaffId: null, orderType: 'takeaway', paymentMethod: 'qris', customerName: 'Budi', status: 'paid' });
  sale({ id: 's3', noNota: 'INV/2026/12/0003', soldAt: Date.parse('2026-12-07T03:00:00Z'), cashierUserId: 'u-cashier', cashierStaffId: 'staff-1', orderType: 'dine_in', paymentMethod: 'qris', customerName: 'Citra', status: 'pending' });
  sale({ id: 's4', noNota: 'INV/2026/12/0004', soldAt: Date.parse('2026-12-08T03:00:00Z'), cashierUserId: 'u-cashier', cashierStaffId: null, orderType: 'delivery', paymentMethod: 'cash', customerName: 'Dewi', status: 'paid' });
  sale({ id: 's5', noNota: 'INV/2026/12/0005', soldAt: Date.parse('2026-12-09T03:00:00Z'), cashierUserId: 'u-cashier', cashierStaffId: 'staff-1', orderType: 'takeaway', paymentMethod: 'cash', customerName: 'Eka', status: 'cancelled' });

  // Outlet lain (org sama) & org lain -> tidak boleh bocor
  sale({ id: 's-a2', outletId: 'out-a2', warehouseId: 'wh-a2', noNota: 'INV/2026/12/9001', soldAt: Date.parse('2026-12-10T03:00:00Z'), customerName: 'Outlet Lain' });
  seedSale(t, {
    id: 's-b1',
    organizationId: 'org-b',
    outletId: 'out-b1',
    warehouseId: 'wh-b1',
    noNota: 'INV/2026/12/9002',
    soldAt: Date.parse('2026-12-10T03:00:00Z'),
    cashierUserId: 'u-b',
    cashierStaffId: null,
    customerName: 'Org Lain',
  });

  seedSaleItem(t, { id: 'si-1', organizationId: 'org-a', saleId: 's1', productId: 'prod-1', nameSnapshot: 'Kopi Susu', qty: 2, unitPriceIdr: 20000, lineTotalIdr: 40000, unitCogsIdr: 8000, lineCogsIdr: 16000 });
  seedSaleItem(t, { id: 'si-2', organizationId: 'org-a', saleId: 's1', productId: 'prod-2', nameSnapshot: 'Roti Bakar', qty: 1, unitPriceIdr: 15000, lineTotalIdr: 15000, unitCogsIdr: 5000, lineCogsIdr: 5000 });
  seedSaleItem(t, { id: 'si-3', organizationId: 'org-a', saleId: 's2', productId: 'prod-3', nameSnapshot: 'Es Teh', qty: 3, unitPriceIdr: 8000, lineTotalIdr: 24000, unitCogsIdr: 2000, lineCogsIdr: 6000 });
  seedSaleItem(t, { id: 'si-4', organizationId: 'org-a', saleId: 's3', productId: 'prod-1', nameSnapshot: 'Kopi Susu', qty: 1, unitPriceIdr: 20000, lineTotalIdr: 20000 });
  seedSaleItem(t, { id: 'si-5', organizationId: 'org-a', saleId: 's4', productId: 'prod-3', nameSnapshot: 'Es Teh', qty: 2, unitPriceIdr: 8000, lineTotalIdr: 16000 });
  seedSaleItem(t, { id: 'si-6', organizationId: 'org-a', saleId: 's5', productId: 'prod-2', nameSnapshot: 'Roti Bakar', qty: 4, unitPriceIdr: 15000, lineTotalIdr: 60000 });
  seedSaleItem(t, { id: 'si-7', organizationId: 'org-a', saleId: 's-a2', productId: 'prod-1', nameSnapshot: 'Kopi Susu', qty: 9, unitPriceIdr: 20000, lineTotalIdr: 180000 });
  seedSaleItem(t, { id: 'si-8', organizationId: 'org-b', saleId: 's-b1', productId: 'prod-1', nameSnapshot: 'Kopi Susu', qty: 8, unitPriceIdr: 20000, lineTotalIdr: 160000 });

  return { t };
};

const listSales = (t: TestDatabase, ctx: RequestContext, query: Record<string, unknown>) =>
  dbStorage.run(t.db as any, () => salesService.listSales(ctx, query as any));

describe('salesService.listSales: 1 query halaman (JOIN kasir + window count), tanpa N+1', () => {
  it('halaman 1: urut soldAt desc, total benar, kasir staf & fallback user dipetakan, item ikut', async () => {
    const { t } = setupSales();
    const cashierSpy = vi.spyOn(salesRepo, 'getCashierDetails');
    const before = t.prepareLog.length;

    const res = await listSales(t, ctxFor(), { page: 1, limit: 2 });

    expect(res.total).toBe(5);
    expect(res.data.map((s: any) => s.id)).toEqual(['s5', 's4']);

    // Staf: nama & staffId dari tabel staff
    expect(res.data[0].cashier).toEqual({ staffId: 'staff-1', name: 'Budi Staff' });
    expect(res.data[0].items).toEqual([
      { productId: 'prod-2', name: 'Roti Bakar', qty: 4, unitPriceIdr: 15000, lineTotalIdr: 60000 },
    ]);

    // Tanpa staffId: fallback ke users.full_name
    expect(res.data[1].cashier).toEqual({ staffId: null, name: 'Kasir User' });
    expect(res.data[1].items).toEqual([
      { productId: 'prod-3', name: 'Es Teh', qty: 2, unitPriceIdr: 8000, lineTotalIdr: 16000 },
    ]);

    // Hanya 2 query: halaman (join + window count) + item; tidak ada getCashierDetails
    expect(t.prepareLog.length - before).toBe(2);
    expect(cashierSpy).not.toHaveBeenCalled();

    // Field tidak bocor dari kolom bantu join
    expect(res.data[0]).not.toHaveProperty('cashierStaffName');
    expect(res.data[0]).not.toHaveProperty('cashierStaffIdMatched');
    expect(res.data[0]).not.toHaveProperty('cashierUserName');
    expect(res.data[0]).not.toHaveProperty('totalCount');
  });

  it('halaman 2 & 3: offset benar, total konsisten, item tiap sale lengkap', async () => {
    const { t } = setupSales();

    const page2 = await listSales(t, ctxFor(), { page: 2, limit: 2 });
    expect(page2.data.map((s: any) => s.id)).toEqual(['s3', 's2']);
    expect(page2.total).toBe(5);
    expect(page2.data[0].cashier).toEqual({ staffId: 'staff-1', name: 'Budi Staff' });
    expect(page2.data[1].cashier).toEqual({ staffId: null, name: 'Fallback User' });

    const page3 = await listSales(t, ctxFor(), { page: 3, limit: 2 });
    expect(page3.data.map((s: any) => s.id)).toEqual(['s1']);
    expect(page3.total).toBe(5);
    expect(page3.data[0].items.map((i: any) => i.name).sort()).toEqual(['Kopi Susu', 'Roti Bakar']);
    expect(page3.data[0].cashier).toEqual({ staffId: 'staff-1', name: 'Budi Staff' });
  });

  it('offset melewati halaman terakhir: data kosong tapi total tetap dari query fallback', async () => {
    const { t } = setupSales();
    const before = t.prepareLog.length;

    const res = await listSales(t, ctxFor(), { page: 4, limit: 2 });

    expect(res).toEqual({ data: [], total: 5 });
    expect(t.prepareLog.length - before).toBe(2); // query halaman + count fallback
    expect(t.prepareLog[before + 1]!.toLowerCase()).toContain('count(*)');
  });

  it('hasil kosong di halaman 1 (offset 0): total 0 tanpa query count tambahan', async () => {
    const { t } = setupSales();
    const before = t.prepareLog.length;

    const res = await listSales(t, ctxFor(), { page: 1, limit: 10, search: 'tidak-ada-yang-cocok' });

    expect(res).toEqual({ data: [], total: 0 });
    expect(t.prepareLog.length - before).toBe(1);
  });

  it('isolasi tenant & outlet: org/outlet lain tidak pernah ikut', async () => {
    const { t } = setupSales();

    const outA2 = await listSales(t, ctxFor({ activeOutletId: 'out-a2' }), { page: 1, limit: 10 });
    expect(outA2.total).toBe(1);
    expect(outA2.data.map((s: any) => s.id)).toEqual(['s-a2']);

    const orgB = await listSales(
      t,
      ctxFor({ organizationId: 'org-b', outletIds: ['out-b1'], activeOutletId: 'out-b1', userId: 'u-b' }),
      { page: 1, limit: 10 }
    );
    expect(orgB.total).toBe(1);
    expect(orgB.data.map((s: any) => s.id)).toEqual(['s-b1']);
    expect(orgB.data[0].cashier).toEqual({ staffId: null, name: 'Owner B' });
  });

  it('filter status/paymentMethod/orderType/search/from-to tetap benar dan total mengikuti filter', async () => {
    const { t } = setupSales();
    const ctx = ctxFor();

    const paid = await listSales(t, ctx, { page: 1, limit: 10, status: 'paid' });
    expect(paid.total).toBe(3);
    expect(paid.data.map((s: any) => s.id)).toEqual(['s4', 's2', 's1']);

    const qris = await listSales(t, ctx, { page: 1, limit: 10, paymentMethod: 'qris' });
    expect(qris.total).toBe(2);
    expect(qris.data.map((s: any) => s.id)).toEqual(['s3', 's2']);

    const takeaway = await listSales(t, ctx, { page: 1, limit: 10, orderType: 'takeaway' });
    expect(takeaway.total).toBe(2);
    expect(takeaway.data.map((s: any) => s.id)).toEqual(['s5', 's2']);

    const byNota = await listSales(t, ctx, { page: 1, limit: 10, search: '0002' });
    expect(byNota.total).toBe(1);
    expect(byNota.data[0].id).toBe('s2');

    const byCustomer = await listSales(t, ctx, { page: 1, limit: 10, search: 'CITRA' });
    expect(byCustomer.total).toBe(1);
    expect(byCustomer.data[0].id).toBe('s3');

    const byDate = await listSales(t, ctx, {
      page: 1,
      limit: 10,
      from: '2026-12-06',
      to: '2026-12-07',
    });
    expect(byDate.total).toBe(2);
    expect(byDate.data.map((s: any) => s.id)).toEqual(['s3', 's2']);

    const combined = await listSales(t, ctx, {
      page: 1,
      limit: 10,
      status: 'paid',
      paymentMethod: 'qris',
    });
    expect(combined.total).toBe(1);
    expect(combined.data.map((s: any) => s.id)).toEqual(['s2']);

    // Filter + pagination: halaman 2 dari 3 hasil paid
    const paidPage2 = await listSales(t, ctx, { page: 2, limit: 1, status: 'paid' });
    expect(paidPage2.total).toBe(3);
    expect(paidPage2.data.map((s: any) => s.id)).toEqual(['s2']);
  });

  it('activeOutletId null -> 400 OUTLET_REQUIRED (perilaku lama dipertahankan)', async () => {
    const { t } = setupSales();
    await expect(
      listSales(t, ctxFor({ activeOutletId: null }), { page: 1, limit: 10 })
    ).rejects.toMatchObject({ statusCode: 400, code: 'OUTLET_REQUIRED' });
  });

  it('paritas getCashierDetails: staf ditemukan dgn nama kosong -> staffId tetap terisi, nama fallback ke user', async () => {
    const t = createTestDatabase();
    openDbs.push(t);
    seedOrganization(t, 'org-a');
    seedOutlet(t, 'out-a1', 'org-a');
    seedWarehouse(t, 'wh-a1', 'org-a', 'out-a1');
    seedUser(t, 'u-cashier', 'Nama User');
    seedStaff(t, { id: 'staff-empty', organizationId: 'org-a', outletId: 'out-a1', userId: 'u-cashier', name: '' });
    seedSale(t, {
      id: 's-empty',
      organizationId: 'org-a',
      outletId: 'out-a1',
      warehouseId: 'wh-a1',
      noNota: 'INV-EMPTY',
      soldAt: Date.parse('2026-12-05T03:00:00Z'),
      cashierUserId: 'u-cashier',
      cashierStaffId: 'staff-empty',
    });

    const res = await listSales(t, ctxFor(), { page: 1, limit: 10 });
    expect(res.total).toBe(1);
    expect(res.data[0].cashier).toEqual({ staffId: 'staff-empty', name: 'Nama User' });
    expect(res.data[0]).not.toHaveProperty('cashierStaffIdMatched');
    expect(res.data[0]).not.toHaveProperty('cashierStaffName');

    // Sumber kebenaran lama: hasil list harus identik dengan getCashierDetails
    const legacy = await dbStorage.run(t.db as any, () =>
      salesRepo.getCashierDetails('u-cashier', 'staff-empty')
    );
    expect(res.data[0].cashier).toEqual(legacy);
  });

  it('getCashierDetails tetap berfungsi untuk createSale/getSaleById', async () => {
    const { t } = setupSales();
    const staffCashier = await dbStorage.run(t.db as any, () =>
      salesRepo.getCashierDetails('u-cashier', 'staff-1')
    );
    expect(staffCashier).toEqual({ staffId: 'staff-1', name: 'Budi Staff' });

    const userCashier = await dbStorage.run(t.db as any, () =>
      salesRepo.getCashierDetails('u-fallback', null)
    );
    expect(userCashier).toEqual({ staffId: null, name: 'Fallback User' });
  });
});
