import { db } from "../../db/client.js";
import { eq, and, isNull, sql, gte, lte, lt, desc } from "drizzle-orm";
import { dailyMetrics } from "../../db/schema/ops.js";
import { sales, saleItems } from "../../db/schema/sales.js";
import { inventoryBalances, stockMovements, wasteLogs } from "../../db/schema/inventory.js";
import { ingredients, products } from "../../db/schema/catalog.js";
import { getWitaDateString, witaDayRangeToUtc } from "../../lib/time.js";

/**
 * Rentang grafik dashboard: 6 bulan kalender WITA terakhir (termasuk bulan berjalan).
 * Contoh: hari ini 2026-12-25 -> 2026-07-01 s.d. 2026-12-25.
 */
export const getChartMonthWindow = (
  todayWita: string = getWitaDateString()
): { startDate: string; endDate: string } => {
  const [yearPart, monthPart] = todayWita.split("-");
  const year = Number(yearPart);
  const month = Number(monthPart); // 1-12
  const monthsBack = 5;
  const totalMonths = year * 12 + (month - 1) - monthsBack;
  const startYear = Math.floor(totalMonths / 12);
  const startMonth = (totalMonths % 12) + 1;
  return {
    startDate: `${startYear}-${String(startMonth).padStart(2, "0")}-01`,
    endDate: todayWita,
  };
};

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

  async getMonthlyChartData(
    organizationId: string,
    outletId: string | null,
    includeOpex: boolean = true,
    todayWita: string = getWitaDateString()
  ) {
    const { startDate, endDate } = getChartMonthWindow(todayWita);
    const baseConditions = [
      eq(dailyMetrics.organizationId, organizationId),
      ...(outletId ? [eq(dailyMetrics.outletId, outletId)] : []),
      gte(dailyMetrics.date, startDate),
      lte(dailyMetrics.date, endDate),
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

    // Saldo dijumlahkan per item untuk organisasi (dan outlet aktif bila ada) lalu
    // di-LEFT JOIN ke ingredients, sehingga item tanpa baris saldo (stok 0) tetap
    // terdeteksi dan tidak ada duplikasi baris saat outletId null (multi-outlet).
    const aggregatedBalances = db
      .select({
        itemId: inventoryBalances.itemId,
        qtyOnHand: sql<number>`CAST(COALESCE(SUM(${inventoryBalances.qtyOnHand}), 0) AS REAL)`.as(
          'qty_on_hand'
        ),
      })
      .from(inventoryBalances)
      .where(
        and(
          eq(inventoryBalances.organizationId, organizationId),
          eq(inventoryBalances.itemType, 'ingredient'),
          ...(outletId ? [eq(inventoryBalances.outletId, outletId)] : [])
        )
      )
      .groupBy(inventoryBalances.itemId)
      .as('agg_balances');

    const currentQtyExpr = sql<number>`CAST(COALESCE(${aggregatedBalances.qtyOnHand}, 0) AS REAL)`;

    return await db
      .select({
        id: ingredients.id,
        name: ingredients.name,
        currentQty: currentQtyExpr,
        minStock: sql<number>`CAST(${ingredients.minStock} AS REAL)`,
        uom: ingredients.uom,
        supplierName: ingredients.supplierName,
      })
      .from(ingredients)
      .leftJoin(aggregatedBalances, eq(aggregatedBalances.itemId, ingredients.id))
      .where(
        and(
          ...baseConditions,
          // Item butuh perhatian: kritis/menipis ATAU kandidat overstock (stok > 4x min).
          // Klasifikasi final (critical/low/overstock) dihitung di service
          // memakai burnRate 7 hari (PRD §6.16, §10.5).
          sql`(
            COALESCE(${aggregatedBalances.qtyOnHand}, 0) <= ${ingredients.minStock}
            OR COALESCE(${aggregatedBalances.qtyOnHand}, 0) > (${ingredients.minStock} * 4)
          )`
        )
      )
      // Deterministik: item kritis/menipis lebih dulu, lalu qty terkecil, nama, id.
      .orderBy(
        sql`CASE WHEN COALESCE(${aggregatedBalances.qtyOnHand}, 0) <= ${ingredients.minStock} THEN 0 ELSE 1 END`,
        sql`COALESCE(${aggregatedBalances.qtyOnHand}, 0)`,
        ingredients.name,
        ingredients.id
      )
      .limit(10);
  },

  async getMenuPerformance(
    organizationId: string,
    outletId: string | null,
    fromDate: string,
    toDate: string
  ) {
    const fromRange = witaDayRangeToUtc(fromDate);
    const toRange = witaDayRangeToUtc(toDate);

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
          ...(outletId ? [eq(sales.outletId, outletId)] : []),
          gte(sales.soldAt, fromRange.start),
          lt(sales.soldAt, toRange.end)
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
