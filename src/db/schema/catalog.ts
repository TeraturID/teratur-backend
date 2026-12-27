import { sqliteTable, text, integer, real, uniqueIndex, index } from 'drizzle-orm/sqlite-core';
import { organizations } from './identity.js';
import { ingredientCategoryEnum, productKindEnum, recipeComponentTypeEnum, uomEnum } from './enums.js';

export const suppliers = sqliteTable(
  'suppliers',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    phone: text('phone'),
    email: text('email'),
    notes: text('notes'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    suppliersOrgIdx: index('suppliers_org_idx').on(t.organizationId),
  })
);

export const ingredients = sqliteTable(
  'ingredients',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    category: text('category', { enum: ingredientCategoryEnum }).notNull(),
    uom: text('uom', { enum: uomEnum }).notNull(),
    purchasePriceIdr: integer('purchase_price_idr').notNull(),
    // Harga beli presisi per 1 unit UOM dasar (mis. Rp 18.5/ml). purchasePriceIdr
    // integer = pembulatan untuk kartu UI; HPP memakai kolom ini (DESIGN §6.2).
    lastPurchaseUnitCost: real('last_purchase_unit_cost'),
    minStock: real('min_stock').notNull().default(0),
    leadTimeDays: integer('lead_time_days').notNull().default(3),
    supplierId: text('supplier_id').references(() => suppliers.id),
    supplierName: text('supplier_name'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    ingredientsOrgSkuUidx: uniqueIndex('ingredients_org_sku_uidx').on(t.organizationId, t.sku),
    ingredientsOrgNameIdx: index('ingredients_org_name_idx').on(t.organizationId, t.name),
  })
);

export const products = sqliteTable(
  'products',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    sku: text('sku').notNull(),
    name: text('name').notNull(),
    category: text('category').notNull(),
    sellingPriceIdr: integer('selling_price_idr').notNull(),
    kind: text('kind', { enum: productKindEnum }).notNull().default('made_to_order'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    productsOrgSkuUidx: uniqueIndex('products_org_sku_uidx').on(t.organizationId, t.sku),
    productsOrgNameIdx: index('products_org_name_idx').on(t.organizationId, t.name),
  })
);

export const recipeLines = sqliteTable(
  'recipe_lines',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    componentType: text('component_type', { enum: recipeComponentTypeEnum }).notNull(),
    componentId: text('component_id').notNull(),
    qty: real('qty').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
  },
  (t) => ({
    recipeLinesProductIdx: index('recipe_lines_product_idx').on(t.productId),
    recipeLinesProductComponentUidx: uniqueIndex('recipe_lines_product_component_uidx').on(t.productId, t.componentType, t.componentId),
  })
);
