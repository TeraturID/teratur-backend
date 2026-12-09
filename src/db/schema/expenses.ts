import { sqliteTable, text, integer, real, index } from 'drizzle-orm/sqlite-core';
import { organizations, outlets } from './identity.js';
import { suppliers } from './catalog.js';
import { expenseCategoryEnum, paymentMethodEnum, payStatusEnum, uomEnum } from './enums.js';

export const expenses = sqliteTable(
  'expenses',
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
    date: text('date').notNull(),
    name: text('name').notNull(),
    category: text('category', { enum: expenseCategoryEnum }).notNull(),
    qty: real('qty').notNull(),
    uom: text('uom', { enum: uomEnum }).notNull(),
    unitPriceIdr: integer('unit_price_idr').notNull(),
    totalIdr: integer('total_idr').notNull(),
    supplierId: text('supplier_id').references(() => suppliers.id),
    supplierName: text('supplier_name'),
    paymentMethod: text('payment_method', { enum: paymentMethodEnum }).notNull(),
    payStatus: text('pay_status', { enum: payStatusEnum }).notNull(),
    notes: text('notes'),
    countedInCogs: integer('counted_in_cogs', { mode: 'boolean' }).notNull().default(false),
    // Metadata scan struk (alur AI_RECEIPT di halaman Pengeluaran FE).
    // OCR penuh non-goal v1; kolom ini menyimpan hasil scan terverifikasi user.
    inputMethod: text('input_method').notNull().default('MANUAL'),
    receiptImageUrl: text('receipt_image_url'),
    receiptConfidence: real('receipt_confidence'),
    receiptNumber: text('receipt_number'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    expensesOutletDateIdx: index('expenses_outlet_date_idx').on(t.outletId, t.date),
    expensesOrgDateIdx: index('expenses_org_date_idx').on(t.organizationId, t.date),
  })
);
