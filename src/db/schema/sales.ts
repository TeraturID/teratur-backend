import { sqliteTable, text, integer, real, uniqueIndex, index } from 'drizzle-orm/sqlite-core';
import { organizations, outlets, warehouses, users } from './identity.js';
import { products } from './catalog.js';
import { staff, cashShifts } from './staff.js';
import { orderTypeEnum, paymentMethodEnum, saleStatusEnum } from './enums.js';

export const sales = sqliteTable(
  'sales',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    outletId: text('outlet_id')
      .notNull()
      .references(() => outlets.id),
    warehouseId: text('warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    noNota: text('no_nota').notNull(),
    soldAt: integer('sold_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    cashierUserId: text('cashier_user_id')
      .notNull()
      .references(() => users.id),
    cashierStaffId: text('cashier_staff_id').references(() => staff.id),
    cashShiftId: text('cash_shift_id').references(() => cashShifts.id),
    orderType: text('order_type', { enum: orderTypeEnum }).notNull(),
    paymentMethod: text('payment_method', { enum: paymentMethodEnum }).notNull(),
    customerName: text('customer_name'),
    subtotalIdr: integer('subtotal_idr').notNull(),
    discountIdr: integer('discount_idr').notNull().default(0),
    taxIdr: integer('tax_idr').notNull().default(0),
    totalIdr: integer('total_idr').notNull(),
    cogsIdr: integer('cogs_idr').notNull().default(0),
    status: text('status', { enum: saleStatusEnum }).notNull().default('paid'),
    cancelledAt: integer('cancelled_at', { mode: 'timestamp_ms' }),
    cancelledByUserId: text('cancelled_by_user_id').references(() => users.id),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    salesOrgOutletNotaUidx: uniqueIndex('sales_org_outlet_nota_uidx').on(t.organizationId, t.outletId, t.noNota),
    salesOutletSoldAtIdx: index('sales_outlet_sold_at_idx').on(t.outletId, t.soldAt),
    salesOrgSoldAtIdx: index('sales_org_sold_at_idx').on(t.organizationId, t.soldAt),
    salesOrgCashierIdx: index('sales_org_cashier_idx').on(t.organizationId, t.cashierStaffId),
  })
);

export const saleItems = sqliteTable(
  'sale_items',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    saleId: text('sale_id')
      .notNull()
      .references(() => sales.id),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    nameSnapshot: text('name_snapshot').notNull(),
    qty: real('qty').notNull(),
    unitPriceIdr: integer('unit_price_idr').notNull(),
    lineTotalIdr: integer('line_total_idr').notNull(),
    unitCogsIdr: integer('unit_cogs_idr').notNull().default(0),
    lineCogsIdr: integer('line_cogs_idr').notNull().default(0),
  },
  (t) => ({
    saleItemsSaleIdx: index('sale_items_sale_idx').on(t.saleId),
  })
);
