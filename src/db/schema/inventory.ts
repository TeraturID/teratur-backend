import { sqliteTable, text, integer, real, uniqueIndex, index, check } from 'drizzle-orm/sqlite-core';
import { sql } from 'drizzle-orm';
import { organizations, outlets, warehouses, users } from './identity.js';
import { stockItemTypeEnum, movementTypeEnum, transferStatusEnum, opnameStatusEnum, wasteReasonEnum, uomEnum } from './enums.js';

export const inventoryBalances = sqliteTable(
  'inventory_balances',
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
    itemType: text('item_type', { enum: stockItemTypeEnum }).notNull(),
    itemId: text('item_id').notNull(),
    qtyOnHand: real('qty_on_hand').notNull().default(0),
    qtyReserved: real('qty_reserved').notNull().default(0),
    avgUnitCost: real('avg_unit_cost').notNull().default(0),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    invBalWhItemUidx: uniqueIndex('inv_bal_wh_item_uidx').on(t.warehouseId, t.itemType, t.itemId),
    invBalOrgOutletIdx: index('inv_bal_org_outlet_idx').on(t.organizationId, t.outletId),
    invBalOrgOutletItemIdx: index('inv_bal_org_outlet_item_idx').on(t.organizationId, t.outletId, t.itemType, t.itemId),
    // Stok tidak boleh negatif; reserved tidak boleh melebihi on-hand (DESIGN §6.3)
    invBalQtyOnHandNonNeg: check('inv_bal_qty_on_hand_nonneg', sql`${t.qtyOnHand} >= 0`),
    invBalQtyReservedNonNeg: check('inv_bal_qty_reserved_nonneg', sql`${t.qtyReserved} >= 0`),
    invBalReservedLteOnHand: check('inv_bal_reserved_lte_onhand', sql`${t.qtyOnHand} >= ${t.qtyReserved}`),
  })
);

export const stockMovements = sqliteTable(
  'stock_movements',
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
    itemType: text('item_type', { enum: stockItemTypeEnum }).notNull(),
    itemId: text('item_id').notNull(),
    type: text('type', { enum: movementTypeEnum }).notNull(),
    qty: real('qty').notNull(),
    unitCost: real('unit_cost').notNull(),
    amountIdr: integer('amount_idr').notNull(),
    refType: text('ref_type').notNull(),
    refId: text('ref_id').notNull(),
    notes: text('notes'),
    actorUserId: text('actor_user_id')
      .notNull()
      .references(() => users.id),
    occurredAt: integer('occurred_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    stockMovementsOrgTimeIdx: index('stock_movements_org_time_idx').on(t.organizationId, t.occurredAt),
    stockMovementsItemTimeIdx: index('stock_movements_item_time_idx').on(t.organizationId, t.itemType, t.itemId, t.occurredAt),
    stockMovementsRefIdx: index('stock_movements_ref_idx').on(t.refType, t.refId),
    stockMovementsWhIdx: index('stock_movements_wh_idx').on(t.warehouseId, t.occurredAt),
    stockMovementsOrgTypeTimeIdx: index('stock_movements_org_type_time_idx').on(t.organizationId, t.itemType, t.occurredAt),
    stockMovementsOrgOutletTypeTimeIdx: index('stock_movements_org_outlet_type_time_idx').on(t.organizationId, t.outletId, t.itemType, t.occurredAt),
  })
);

export const stockTransfers = sqliteTable(
  'stock_transfers',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    noTransfer: text('no_transfer').notNull(),
    fromWarehouseId: text('from_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    toWarehouseId: text('to_warehouse_id')
      .notNull()
      .references(() => warehouses.id),
    status: text('status', { enum: transferStatusEnum }).notNull().default('in_transit'),
    actorUserId: text('actor_user_id')
      .notNull()
      .references(() => users.id),
    notes: text('notes'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
    cancelledAt: integer('cancelled_at', { mode: 'timestamp_ms' }),
  },
  (t) => ({
    stockTransfersOrgNoUidx: uniqueIndex('stock_transfers_org_no_uidx').on(t.organizationId, t.noTransfer),
    stockTransfersOrgIdx: index('stock_transfers_org_idx').on(t.organizationId, t.createdAt),
  })
);

export const stockTransferLines = sqliteTable(
  'stock_transfer_lines',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    transferId: text('transfer_id')
      .notNull()
      .references(() => stockTransfers.id),
    itemType: text('item_type', { enum: stockItemTypeEnum }).notNull(),
    itemId: text('item_id').notNull(),
    qty: real('qty').notNull(),
    uom: text('uom', { enum: uomEnum }).notNull(),
    unitCost: real('unit_cost').notNull(),
  },
  (t) => ({
    stockTransferLinesTransferIdx: index('stock_transfer_lines_transfer_idx').on(t.transferId),
  })
);

export const stockOpnames = sqliteTable(
  'stock_opnames',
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
    itemType: text('item_type', { enum: stockItemTypeEnum }).notNull(),
    itemId: text('item_id').notNull(),
    systemQty: real('system_qty').notNull(),
    physicalQty: real('physical_qty').notNull(),
    varianceQty: real('variance_qty').notNull(),
    uom: text('uom', { enum: uomEnum }).notNull(),
    notes: text('notes'),
    status: text('status', { enum: opnameStatusEnum }).notNull().default('pending_review'),
    actorUserId: text('actor_user_id')
      .notNull()
      .references(() => users.id),
    approvedByUserId: text('approved_by_user_id').references(() => users.id),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
  },
  (t) => ({
    stockOpnamesOrgIdx: index('stock_opnames_org_idx').on(t.organizationId, t.createdAt),
    stockOpnamesOrgOutletTimeIdx: index('stock_opnames_org_outlet_time_idx').on(t.organizationId, t.outletId, t.createdAt),
  })
);

export const wasteLogs = sqliteTable(
  'waste_logs',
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
    itemType: text('item_type', { enum: stockItemTypeEnum }).notNull(),
    itemId: text('item_id').notNull(),
    qty: real('qty').notNull(),
    uom: text('uom', { enum: uomEnum }).notNull(),
    reason: text('reason', { enum: wasteReasonEnum }).notNull(),
    lossIdr: integer('loss_idr').notNull(),
    actorUserId: text('actor_user_id')
      .notNull()
      .references(() => users.id),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    wasteLogsOrgTimeIdx: index('waste_logs_org_time_idx').on(t.organizationId, t.createdAt),
  })
);
