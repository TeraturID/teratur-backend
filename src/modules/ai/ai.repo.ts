import { db } from "../../db/client.js";
import { eq, and, isNull, sql, gte, lt, lte, desc, asc, count, ne } from "drizzle-orm";
import { dailyMetrics } from "../../db/schema/ops.js";
import { ingredients, products, recipeLines, suppliers } from "../../db/schema/catalog.js";
import { inventoryBalances } from "../../db/schema/inventory.js";
import { expenses } from "../../db/schema/expenses.js";
import { sales, saleItems } from "../../db/schema/sales.js";
import { staff } from "../../db/schema/staff.js";
import { outlets, users, warehouses } from "../../db/schema/identity.js";
import { aiMessages } from "../../db/schema/ai.js";

/** Label kategori pengeluaran yang sama dengan dropdown ManualExpenseForm di frontend. */
export const EXPENSE_CATEGORY_LABELS: Record<string, string> = {
  raw_material: 'Bahan Baku',
  packaging: 'Kemasan & Packaging',
  operational: 'Biaya Operasional',
  salary: 'Gaji & Upah',
  utilities: 'Utilitas (Listrik/Air/Gas)',
  equipment: 'Peralatan & Inventaris',
  transport: 'Transportasi & Logistik',
  other: 'Lain-lain',
};

const asNumber = (value: unknown): number => {
  if (value === null || value === undefined) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

export const aiRepo = {
  async getBusinessContext(organizationId: string, outletId: string | null, dateFrom: string, dateTo: string, planCode: string = 'starter') {
    const isGrowthOrAbove = ['growth', 'pro', 'business'].includes(planCode);
    const metricsBase = [
      eq(dailyMetrics.organizationId, organizationId),
      ...(outletId ? [eq(dailyMetrics.outletId, outletId)] : []),
      gte(dailyMetrics.date, dateFrom),
      lte(dailyMetrics.date, dateTo),
    ];

    const [salesSummary] = await db
      .select({
        omsetNetIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.omsetNetIdr}), 0) AS REAL)`,
        cogsIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.cogsIdr}), 0) AS REAL)`,
        opexIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.opexIdr}), 0) AS REAL)`,
        wasteIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.wasteIdr}), 0) AS REAL)`,
        totalTransactions: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.trxCount}), 0) AS INTEGER)`,
      })
      .from(dailyMetrics)
      .where(and(...metricsBase));

    const lowStockItems = await db
      .select({
        id: ingredients.id,
        name: ingredients.name,
        category: ingredients.category,
        qtyOnHand: sql<number>`CAST(COALESCE(SUM(${inventoryBalances.qtyOnHand}), 0) AS REAL)`,
        minStock: sql<number>`CAST(${ingredients.minStock} AS REAL)`,
        uom: ingredients.uom,
      })
      .from(ingredients)
      .leftJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.organizationId, organizationId),
          eq(inventoryBalances.itemId, ingredients.id),
          eq(inventoryBalances.itemType, 'ingredient'),
          ...(outletId ? [eq(inventoryBalances.outletId, outletId)] : []),
        )
      )
      .where(
        and(
          eq(ingredients.organizationId, organizationId),
          isNull(ingredients.deletedAt),
        )
      )
      .groupBy(ingredients.id)
      .having(sql`COALESCE(SUM(${inventoryBalances.qtyOnHand}), 0) <= ${ingredients.minStock}`)
      .orderBy(asc(sql`COALESCE(SUM(${inventoryBalances.qtyOnHand}), 0)`))
      .limit(5);

    const topProducts = await db
      .select({
        productId: saleItems.productId,
        name: saleItems.nameSnapshot,
        totalQty: sql<number>`CAST(COALESCE(SUM(${saleItems.qty}), 0) AS REAL)`,
        totalSalesIdr: sql<number>`CAST(COALESCE(SUM(${saleItems.lineTotalIdr}), 0) AS REAL)`,
      })
      .from(saleItems)
      .innerJoin(sales, eq(sales.id, saleItems.saleId))
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.status, 'paid'),
          ...(outletId ? [eq(sales.outletId, outletId)] : []),
        )
      )
      .groupBy(saleItems.nameSnapshot)
      .orderBy(desc(sql`SUM(${saleItems.qty})`))
      .limit(5);

    const expensesByCategory = await db
      .select({
        category: expenses.category,
        totalIdr: sql<number>`CAST(COALESCE(SUM(${expenses.totalIdr}), 0) AS REAL)`,
      })
      .from(expenses)
      .where(
        and(
          eq(expenses.organizationId, organizationId),
          ...(outletId ? [eq(expenses.outletId, outletId)] : []),
          gte(expenses.date, dateFrom),
          lte(expenses.date, dateTo),
        )
      )
      .groupBy(expenses.category)
      .orderBy(desc(sql`SUM(${expenses.totalIdr})`))
      .limit(20);

    const mappedExpenses = expensesByCategory.map((row) => ({
      category: row.category,
      label: EXPENSE_CATEGORY_LABELS[row.category] ?? row.category,
      totalIdr: asNumber(row.totalIdr),
    }));

    const omset = asNumber(salesSummary?.omsetNetIdr);
    const cogs = asNumber(salesSummary?.cogsIdr);
    const opex = isGrowthOrAbove ? asNumber(salesSummary?.opexIdr) : 0;
    const wasteLossIdr = asNumber(salesSummary?.wasteIdr);
    const grossProfit = omset - cogs;
    const nettProfit = grossProfit - opex;

    return {
      period: { from: dateFrom, to: dateTo },
      financials: {
        omsetNetIdr: omset,
        cogsIdr: cogs,
        grossProfitIdr: grossProfit,
        grossMarginPct: omset > 0 ? Number(((grossProfit / omset) * 100).toFixed(1)) : 0,
        opexIdr: opex,
        nettProfitIdr: nettProfit,
        nettMarginPct: omset > 0 ? Number(((nettProfit / omset) * 100).toFixed()) : 0,
        wasteLossIdr,
        totalTransactions: asNumber(salesSummary?.totalTransactions),
      },
      lowStockItems: lowStockItems.map((row) => ({
        id: row.id,
        name: row.name,
        category: row.category,
        qtyOnHand: asNumber(row.qtyOnHand),
        minStock: asNumber(row.minStock),
        uom: row.uom,
      })),
      topProducts: topProducts.map((row) => ({
        productId: row.productId,
        name: row.name,
        totalQty: asNumber(row.totalQty),
        totalSalesIdr: asNumber(row.totalSalesIdr),
      })),
      topExpenseCategories: mappedExpenses.slice(0, 3).map((row) => ({
        category: row.category,
        label: row.label,
        totalIdr: row.totalIdr,
      })),
      expensesByCategory: mappedExpenses,
    };
  },

  /**
   * Katalog master data untuk konteks AI (mengikuti outlet aktif untuk gudang & staf).
   * Hanya data milik organisasi yang sedang login dan belum dihapus.
   */
  async getCatalog(organizationId: string, outletId: string | null) {
    const ingredientRows = await db
      .select({
        id: ingredients.id,
        sku: ingredients.sku,
        name: ingredients.name,
        category: ingredients.category,
        uom: ingredients.uom,
        purchasePriceIdr: ingredients.purchasePriceIdr,
        lastPurchaseUnitCost: sql<number | null>`CASE WHEN ${ingredients.lastPurchaseUnitCost} IS NULL THEN NULL ELSE CAST(${ingredients.lastPurchaseUnitCost} AS REAL) END`,
        minStock: sql<number>`CAST(${ingredients.minStock} AS REAL)`,
        leadTimeDays: ingredients.leadTimeDays,
        supplierId: ingredients.supplierId,
        supplierName: ingredients.supplierName,
        isActive: ingredients.isActive,
      })
      .from(ingredients)
      .where(and(eq(ingredients.organizationId, organizationId), isNull(ingredients.deletedAt)))
      .orderBy(asc(ingredients.name))
      .limit(300);

    const ingredientCatalog = ingredientRows.map((row) => {
      const purchasePriceIdr = asNumber(row.purchasePriceIdr);
      const purchaseUnitCost =
        row.lastPurchaseUnitCost !== null && row.lastPurchaseUnitCost !== undefined
          ? asNumber(row.lastPurchaseUnitCost)
          : purchasePriceIdr;
      return {
        id: row.id,
        sku: row.sku,
        name: row.name,
        category: row.category,
        uom: row.uom,
        purchasePriceIdr,
        // Prioritas biaya di form produk: purchasePriceIdr (bulat) lalu purchaseUnitCost (presisi).
        purchaseUnitCost,
        minStock: asNumber(row.minStock),
        leadTimeDays: asNumber(row.leadTimeDays),
        supplierId: row.supplierId,
        supplierName: row.supplierName,
        isActive: Boolean(row.isActive),
      };
    });

    const supplierRows = await db
      .select({
        id: suppliers.id,
        name: suppliers.name,
        phone: suppliers.phone,
        email: suppliers.email,
        isActive: suppliers.isActive,
      })
      .from(suppliers)
      .where(and(eq(suppliers.organizationId, organizationId), isNull(suppliers.deletedAt)))
      .orderBy(asc(suppliers.name))
      .limit(200);

    const warehouseRows = outletId
      ? await db
          .select({
            id: warehouses.id,
            outletId: warehouses.outletId,
            name: warehouses.name,
            code: warehouses.code,
            isDefault: warehouses.isDefault,
          })
          .from(warehouses)
          .where(and(eq(warehouses.organizationId, organizationId), eq(warehouses.outletId, outletId)))
          .orderBy(desc(warehouses.isDefault), asc(warehouses.name))
          .limit(50)
      : [];

    const productRows = await db
      .select({
        id: products.id,
        sku: products.sku,
        name: products.name,
        category: products.category,
        sellingPriceIdr: products.sellingPriceIdr,
        kind: products.kind,
        isActive: products.isActive,
      })
      .from(products)
      .where(and(eq(products.organizationId, organizationId), isNull(products.deletedAt)))
      .orderBy(asc(products.name))
      .limit(200);

    const recipeRows = await db
      .select({
        productId: recipeLines.productId,
        componentType: recipeLines.componentType,
        componentId: recipeLines.componentId,
        qty: sql<number>`CAST(${recipeLines.qty} AS REAL)`,
        sortOrder: recipeLines.sortOrder,
        ingName: ingredients.name,
        ingSku: ingredients.sku,
        ingUom: ingredients.uom,
        ingPurchasePriceIdr: ingredients.purchasePriceIdr,
        ingLastUnitCost: sql<number | null>`CASE WHEN ${ingredients.lastPurchaseUnitCost} IS NULL THEN NULL ELSE CAST(${ingredients.lastPurchaseUnitCost} AS REAL) END`,
      })
      .from(recipeLines)
      .leftJoin(ingredients, eq(ingredients.id, recipeLines.componentId))
      .where(eq(recipeLines.organizationId, organizationId))
      .orderBy(asc(recipeLines.sortOrder));

    const productNameById = new Map(productRows.map((p) => [p.id, p.name]));
    const recipeByProduct = new Map<string, Array<Record<string, unknown>>>();
    for (const row of recipeRows) {
      const list = recipeByProduct.get(row.productId) ?? [];
      const unitCost =
        row.ingLastUnitCost !== null && row.ingLastUnitCost !== undefined
          ? asNumber(row.ingLastUnitCost)
          : asNumber(row.ingPurchasePriceIdr);
      list.push({
        componentId: row.componentId,
        componentType: row.componentType,
        qty: asNumber(row.qty),
        name:
          row.ingName ??
          (row.componentType === 'product' ? productNameById.get(row.componentId) ?? null : null),
        sku: row.ingSku ?? null,
        uom: row.ingUom ?? null,
        cost: unitCost,
      });
      recipeByProduct.set(row.productId, list);
    }

    const productCatalog = productRows.map((row) => ({
      id: row.id,
      sku: row.sku,
      name: row.name,
      category: row.category,
      sellingPriceIdr: asNumber(row.sellingPriceIdr),
      kind: row.kind,
      isActive: Boolean(row.isActive),
      recipe: recipeByProduct.get(row.id) ?? [],
    }));

    const staffRows = await db
      .select({
        id: staff.id,
        name: staff.name,
        role: staff.staffRole,
        employmentType: staff.employmentType,
        outletId: staff.outletId,
        joinedOn: staff.joinedOn,
        baseSalaryIdr: staff.baseSalaryIdr,
        allowanceIdr: staff.allowanceIdr,
        monthlySalaryIdr: staff.baseSalaryIdr,
        isActive: staff.isActive,
      })
      .from(staff)
      .where(
        and(
          eq(staff.organizationId, organizationId),
          isNull(staff.deletedAt),
          ...(outletId ? [eq(staff.outletId, outletId)] : []),
        )
      )
      .orderBy(asc(staff.name))
      .limit(100);

    const outletRows = await db
      .select({
        id: outlets.id,
        name: outlets.name,
        businessType: outlets.businessType,
        city: outlets.city,
        isActive: outlets.isActive,
      })
      .from(outlets)
      .where(and(eq(outlets.organizationId, organizationId), isNull(outlets.deletedAt)))
      .orderBy(asc(outlets.name))
      .limit(50);

    return {
      ingredients: ingredientCatalog,
      suppliers: supplierRows.map((row) => ({
        id: row.id,
        name: row.name,
        phone: row.phone,
        email: row.email,
        isActive: Boolean(row.isActive),
      })),
      warehouses: warehouseRows.map((row) => ({
        id: row.id,
        outletId: row.outletId,
        name: row.name,
        code: row.code,
        isDefault: Boolean(row.isDefault),
      })),
      products: productCatalog,
      staff: staffRows.map((row) => ({
        id: row.id,
        name: row.name,
        role: row.role,
        employmentType: row.employmentType,
        outletId: row.outletId,
        joinedOn: row.joinedOn,
        baseSalaryIdr: asNumber(row.baseSalaryIdr),
        allowanceIdr: asNumber(row.allowanceIdr),
        monthlySalaryIdr: asNumber(row.monthlySalaryIdr),
        isActive: Boolean(row.isActive),
      })),
      outlets: outletRows.map((row) => ({
        id: row.id,
        name: row.name,
        businessType: row.businessType,
        city: row.city,
        isActive: Boolean(row.isActive),
      })),
    };
  },

  async getOutletName(organizationId: string, outletId: string | null) {
    if (!outletId) return null;
    const [row] = await db
      .select({ name: outlets.name })
      .from(outlets)
      .where(and(eq(outlets.id, outletId), eq(outlets.organizationId, organizationId), isNull(outlets.deletedAt)))
      .limit(1);
    return row?.name ?? null;
  },

  async getUserName(userId: string) {
    const [row] = await db
      .select({ fullName: users.fullName })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row?.fullName ?? null;
  },

  /** Riwayat terakhir percakapan (lama → baru) untuk konteks multi-turn LLM. */
  async getRecentHistory(conversationId: string, limit: number = 8) {
    const rows = await db
      .select({ role: aiMessages.role, text: aiMessages.text })
      .from(aiMessages)
      .where(and(eq(aiMessages.conversationId, conversationId), ne(aiMessages.role, 'system')))
      .orderBy(desc(aiMessages.createdAt))
      .limit(limit);
    return rows
      .filter((row) => row.role === 'user' || row.role === 'assistant')
      .reverse()
      .map((row) => ({ role: row.role as 'user' | 'assistant', text: row.text }));
  },

  async countUserMessages(organizationId: string, start: Date, end: Date) {
    const [row] = await db
      .select({ count: count() })
      .from(aiMessages)
      .where(
        and(
          eq(aiMessages.organizationId, organizationId),
          eq(aiMessages.role, 'user'),
          gte(aiMessages.createdAt, start),
          lt(aiMessages.createdAt, end),
        )
      );
    return Number(row?.count || 0);
  },
};
