import type { TestDatabase } from './sqlite-d1.js';

export const BASE_TS = Date.parse('2026-12-01T00:00:00+08:00');

export function seedOrganization(t: TestDatabase, orgId: string): void {
  t.insert('organizations', {
    id: orgId,
    name: `Org ${orgId}`,
    province: 'Bali',
    city: 'Denpasar',
    register_business_type: 'retail',
    accepted_terms_at: BASE_TS,
    created_at: BASE_TS,
    updated_at: BASE_TS,
  });
}

export function seedOutlet(
  t: TestDatabase,
  id: string,
  orgId: string,
  overrides: Record<string, unknown> = {}
): void {
  t.insert('outlets', {
    id,
    organization_id: orgId,
    name: `Outlet ${id}`,
    business_type: 'coffee_bakery',
    is_active: 1,
    deleted_at: null,
    created_at: BASE_TS,
    updated_at: BASE_TS,
    ...overrides,
  });
}

export function seedWarehouse(
  t: TestDatabase,
  id: string,
  orgId: string,
  outletId: string,
  overrides: Record<string, unknown> = {}
): void {
  t.insert('warehouses', {
    id,
    organization_id: orgId,
    outlet_id: outletId,
    name: `Gudang ${id}`,
    code: id.toUpperCase().slice(0, 20),
    is_default: 1,
    created_at: BASE_TS,
    ...overrides,
  });
}

export function seedUser(
  t: TestDatabase,
  id: string,
  fullName: string,
  overrides: Record<string, unknown> = {}
): void {
  t.insert('users', {
    id,
    full_name: fullName,
    email: `${id}@teratur.test`,
    phone: '081200000000',
    password_hash: 'hash',
    status: 'active',
    created_at: BASE_TS,
    updated_at: BASE_TS,
    ...overrides,
  });
}

export function seedStaff(
  t: TestDatabase,
  row: {
    id: string;
    organizationId: string;
    outletId: string;
    userId?: string | null;
    name: string;
    staffRole?: string;
    deletedAt?: number | null;
  }
): void {
  t.insert('staff', {
    id: row.id,
    organization_id: row.organizationId,
    outlet_id: row.outletId,
    user_id: row.userId ?? null,
    name: row.name,
    staff_role: row.staffRole ?? 'cashier',
    phone: '081299999999',
    email: null,
    employment_type: 'full_time',
    joined_on: '2026-01-01',
    base_salary_idr: 0,
    allowance_idr: 0,
    current_shift_label: null,
    rating_score: 5,
    is_active: 1,
    deleted_at: row.deletedAt ?? null,
    created_at: BASE_TS,
    updated_at: BASE_TS,
  });
}

export function seedIngredient(
  t: TestDatabase,
  row: {
    id: string;
    organizationId: string;
    sku: string;
    name: string;
    minStock?: number;
    category?: string;
    uom?: string;
    purchasePriceIdr?: number;
    lastPurchaseUnitCost?: number | null;
    leadTimeDays?: number;
    supplierName?: string | null;
    deletedAt?: number | null;
    [key: string]: unknown;
  }
): void {
  const { organizationId, purchasePriceIdr, lastPurchaseUnitCost, minStock, leadTimeDays, supplierName, deletedAt, category, uom, ...rest } = row;
  t.insert('ingredients', {
    organization_id: organizationId,
    sku: row.sku,
    name: row.name,
    category: category ?? 'coffee_bean',
    uom: uom ?? 'gram',
    purchase_price_idr: purchasePriceIdr ?? 1000,
    last_purchase_unit_cost: lastPurchaseUnitCost ?? null,
    min_stock: minStock ?? 0,
    lead_time_days: leadTimeDays ?? 3,
    supplier_id: null,
    supplier_name: supplierName ?? null,
    is_active: 1,
    deleted_at: deletedAt ?? null,
    created_at: BASE_TS,
    updated_at: BASE_TS,
    ...rest,
  });
}

export function seedBalance(
  t: TestDatabase,
  row: {
    id: string;
    organizationId: string;
    outletId: string;
    warehouseId: string;
    itemId: string;
    itemType?: string;
    qtyOnHand: number;
    avgUnitCost?: number;
  }
): void {
  t.insert('inventory_balances', {
    id: row.id,
    organization_id: row.organizationId,
    outlet_id: row.outletId,
    warehouse_id: row.warehouseId,
    item_type: row.itemType ?? 'ingredient',
    item_id: row.itemId,
    qty_on_hand: row.qtyOnHand,
    qty_reserved: 0,
    avg_unit_cost: row.avgUnitCost ?? 0,
    updated_at: BASE_TS,
  });
}

export function seedMovement(
  t: TestDatabase,
  row: {
    id: string;
    organizationId: string;
    outletId: string;
    warehouseId: string;
    itemId: string;
    itemType?: string;
    type?: string;
    qty: number;
    occurredAt: number | Date;
    actorUserId: string;
  }
): void {
  t.insert('stock_movements', {
    id: row.id,
    organization_id: row.organizationId,
    outlet_id: row.outletId,
    warehouse_id: row.warehouseId,
    item_type: row.itemType ?? 'ingredient',
    item_id: row.itemId,
    type: row.type ?? (row.qty >= 0 ? 'purchase_in' : 'sale_out'),
    qty: row.qty,
    unit_cost: 1000,
    amount_idr: Math.round(Math.abs(row.qty) * 1000),
    ref_type: 'test',
    ref_id: row.id,
    notes: null,
    actor_user_id: row.actorUserId,
    occurred_at: row.occurredAt instanceof Date ? row.occurredAt.getTime() : row.occurredAt,
    created_at: BASE_TS,
  });
}

export function seedProduct(
  t: TestDatabase,
  row: {
    id: string;
    organizationId: string;
    sku: string;
    name: string;
    sellingPriceIdr?: number;
  }
): void {
  t.insert('products', {
    id: row.id,
    organization_id: row.organizationId,
    sku: row.sku,
    name: row.name,
    category: 'minuman',
    selling_price_idr: row.sellingPriceIdr ?? 20000,
    kind: 'made_to_order',
    is_active: 1,
    deleted_at: null,
    created_at: BASE_TS,
    updated_at: BASE_TS,
  });
}

export function seedSale(
  t: TestDatabase,
  row: {
    id: string;
    organizationId: string;
    outletId: string;
    warehouseId: string;
    noNota: string;
    soldAt: number | Date;
    cashierUserId: string;
    cashierStaffId?: string | null;
    orderType?: string;
    paymentMethod?: string;
    customerName?: string | null;
    status?: string;
    subtotalIdr?: number;
    totalIdr?: number;
  }
): void {
  const soldAt = row.soldAt instanceof Date ? row.soldAt.getTime() : row.soldAt;
  t.insert('sales', {
    id: row.id,
    organization_id: row.organizationId,
    outlet_id: row.outletId,
    warehouse_id: row.warehouseId,
    no_nota: row.noNota,
    sold_at: soldAt,
    cashier_user_id: row.cashierUserId,
    cashier_staff_id: row.cashierStaffId ?? null,
    cash_shift_id: null,
    order_type: row.orderType ?? 'dine_in',
    payment_method: row.paymentMethod ?? 'cash',
    customer_name: row.customerName ?? 'Pelanggan',
    subtotal_idr: row.subtotalIdr ?? 20000,
    discount_idr: 0,
    tax_idr: 0,
    total_idr: row.totalIdr ?? 20000,
    cogs_idr: 0,
    status: row.status ?? 'paid',
    cancelled_at: null,
    cancelled_by_user_id: null,
    created_at: soldAt,
  });
}

export function seedSaleItem(
  t: TestDatabase,
  row: {
    id: string;
    organizationId: string;
    saleId: string;
    productId: string;
    nameSnapshot: string;
    qty: number;
    unitPriceIdr: number;
    unitCogsIdr?: number;
    lineTotalIdr?: number;
    lineCogsIdr?: number;
  }
): void {
  const unitCogs = row.unitCogsIdr ?? 0;
  t.insert('sale_items', {
    id: row.id,
    organization_id: row.organizationId,
    sale_id: row.saleId,
    product_id: row.productId,
    name_snapshot: row.nameSnapshot,
    qty: row.qty,
    unit_price_idr: row.unitPriceIdr,
    line_total_idr: row.lineTotalIdr ?? row.qty * row.unitPriceIdr,
    unit_cogs_idr: unitCogs,
    line_cogs_idr: row.lineCogsIdr ?? row.qty * unitCogs,
  });
}
