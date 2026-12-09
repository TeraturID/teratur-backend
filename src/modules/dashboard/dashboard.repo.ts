import { db } from "../../db/client.js";
import { eq, and, isNull, sql, gte, lte, desc, sum, count } from "drizzle-orm";
import { dailyMetrics } from "../../db/schema/ops.js";
import { sales, saleItems } from "../../db/schema/sales.js";
import { inventoryBalances, stockMovements, wasteLogs } from "../../db/schema/inventory.js";
import { ingredients, products } from "../../db/schema/catalog.js"; 

export const dashboardRepo = {
  async getMetricsAggregation(
    organizationId: string,
    outletId: string | null,
    fromDate: string,
    toDate: string
  ) {
    const baseConditions = [
      eq(dailyMetrics.organizationId, organizationId),
      ...(outletId ? [eq(dailyMetrics.outletId, outletId)] : []),
      gte(dailyMetrics.date, fromDate),
      lte(dailyMetrics.date, toDate),
    ];

    const [agg] = await db
      .select({
        omsetNetIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.omsetNetIdr}), 0) AS REAL)`,
        omsetGrossIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.omsetGrossIdr}), 0) AS REAL)`,
        cogsIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.cogsIdr}), 0) AS REAL)`,
        opexIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.opexIdr}), 0) AS REAL)`,
        wasteIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.wasteIdr}), 0) AS REAL)`,
        trxCount: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.trxCount}), 0) AS INTEGER)`,
      })
      .from(dailyMetrics)
      .where(and(...baseConditions));

    return agg || {
      omsetNetIdr: 0,
      omsetGrossIdr: 0,
      cogsIdr: 0,
      opexIdr: 0,
      wasteIdr: 0,
      trxCount: 0,
    };
  },

  async getMonthlyChartData(organizationId: string, outletId: string | null, includeOpex: boolean = true) {
    const baseConditions = [
      eq(dailyMetrics.organizationId, organizationId),
      ...(outletId ? [eq(dailyMetrics.outletId, outletId)] : []),
    ];

    const profitExpr = includeOpex
      ? sql<number>`CAST(COALESCE(SUM(${dailyMetrics.omsetNetIdr} - ${dailyMetrics.cogsIdr} - ${dailyMetrics.opexIdr}), 0) AS REAL)`
      : sql<number>`CAST(COALESCE(SUM(${dailyMetrics.omsetNetIdr} - ${dailyMetrics.cogsIdr}), 0) AS REAL)`;

    return await db
      .select({
        month: sql<string>`SUBSTR(${dailyMetrics.date}, 1, 7)`,
        omsetIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.omsetNetIdr}), 0) AS REAL)`,
        cogsIdr: sql<number>`CAST(COALESCE(SUM(${dailyMetrics.cogsIdr}), 0) AS REAL)`,
        profitIdr: profitExpr,
      })
      .from(dailyMetrics)
      .where(and(...baseConditions))
      .groupBy(sql`SUBSTR(${dailyMetrics.date}, 1, 7)`)
      .orderBy(sql`SUBSTR(${dailyMetrics.date}, 1, 7)`)
      .limit(6);
  },

  async getLowStockItems(organizationId: string, outletId: string | null) {
    const baseConditions = [
      eq(ingredients.organizationId, organizationId),
      isNull(ingredients.deletedAt),
    ];

    return await db
      .select({
        id: ingredients.id,
        name: ingredients.name,
        currentQty: sql<number>`CAST(COALESCE(${inventoryBalances.qtyOnHand}, 0) AS REAL)`,
        minStock: sql<number>`CAST(${ingredients.minStock} AS REAL)`,
        uom: ingredients.uom,
        supplierName: ingredients.supplierName,
      })
      .from(ingredients)
      .innerJoin(
        inventoryBalances,
        and(
          eq(inventoryBalances.itemId, ingredients.id),
          eq(inventoryBalances.itemType, 'ingredient'),
          ...(outletId ? [eq(inventoryBalances.outletId, outletId)] : [])
        )
      )
      .where(
        and(
          ...baseConditions,
          // Item butuh perhatian: kritis/menipis ATAU kandidat overstock (stok > 4x min).
          // Klasifikasi final (critical/low/overstock) dihitung di service
          // memakai burnRate 7 hari (PRD §6.16, §10.5).
          sql`(
            COALESCE(${inventoryBalances.qtyOnHand}, 0) <= ${ingredients.minStock}
            OR COALESCE(${inventoryBalances.qtyOnHand}, 0) > (${ingredients.minStock} * 4)
          )`
        )
      )
      .limit(10);
  },

  async getMenuPerformance(organizationId: string, outletId: string | null) {
    return await db
      .select({
        name: saleItems.nameSnapshot,
        soldCount: sql<number>`CAST(COALESCE(SUM(${saleItems.qty}), 0) AS REAL)`,
        sellingPriceIdr: sql<number>`CAST(MAX(${saleItems.unitPriceIdr}) AS REAL)`,
        cogsIdr: sql<number>`CAST(MAX(${saleItems.unitCogsIdr}) AS REAL)`,
        grossProfitIdr: sql<number>`CAST(COALESCE(SUM(${saleItems.lineTotalIdr} - ${saleItems.lineCogsIdr}), 0) AS REAL)`,
      })
      .from(saleItems)
      .innerJoin(sales, eq(sales.id, saleItems.saleId))
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.status, 'paid'),
          ...(outletId ? [eq(sales.outletId, outletId)] : [])
        )
      )
      .groupBy(saleItems.nameSnapshot)
      .orderBy(desc(sql`SUM(${saleItems.qty})`))
      .limit(5);
  },

  // Total qty keluar (sale_out + waste_out + adjustment_out) per item 7 hari terakhir
  // untuk burnRatePerDay = qty_out_7d / 7 (PRD §10.5).
  async getOutQtyLast7Days(organizationId: string, outletId: string | null) {
    const since = new Date(Date.now() - 7 * 24 * 3600 * 1000);
    return await db
      .select({
        itemId: stockMovements.itemId,
        outQty: sql<number>`CAST(COALESCE(SUM(ABS(${stockMovements.qty})), 0) AS REAL)`,
      })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.organizationId, organizationId),
          sql`${stockMovements.qty} < 0`,
          gte(stockMovements.occurredAt, since),
          ...(outletId ? [eq(stockMovements.outletId, outletId)] : [])
        )
      )
      .groupBy(stockMovements.itemId);
  },

  async getRecentSales(organizationId: string, outletId: string | null) {    return await db
      .select({
        id: sales.id,
        noNota: sales.noNota,
        totalIdr: sales.totalIdr,
        paymentMethod: sales.paymentMethod,
        soldAt: sales.soldAt,
      })
      .from(sales)
      .where(
        and(
          eq(sales.organizationId, organizationId),
          eq(sales.status, 'paid'),
          ...(outletId ? [eq(sales.outletId, outletId)] : [])
        )
      )
      .orderBy(desc(sales.soldAt))
      .limit(5);
  },
}
