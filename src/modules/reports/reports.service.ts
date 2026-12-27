import { db } from '../../db/client.js';
import { eq, and, sql, gte, lte, or } from 'drizzle-orm';
import { ingredients } from '../../db/schema/catalog.js';
import { inventoryBalances, stockMovements } from '../../db/schema/inventory.js';
import { salesService } from '../sales/sales.service.js';
import { reportsRepo } from './reports.repo.js';
import type { RequestContext } from '../../types/express.d.js';
import type { SalesReportQuery, StockReportQuery } from './reports.schemas.js';

function planAllowsRop(planCode: string): boolean {
  return ['growth', 'pro', 'business'].includes(planCode);
}

function daysBetween(from?: string, to?: string): number {
  if (!from || !to) return 7;
  const ms = new Date(to).getTime() - new Date(from).getTime();
  return Math.max(1, Math.round(ms / 86400000) + 1);
}

export const reportsService = {
  // Laporan transaksi = filter yang sama dengan GET /sales (LaporanTransaksiPage)
  async getSalesReport(ctx: RequestContext, query: SalesReportQuery) {
    return await salesService.listSales(ctx, query as any);
  },

  async exportSales(ctx: RequestContext, body: { format: 'xlsx' | 'pdf'; [k: string]: unknown }) {
    // v1: job async stub — catat job, tandai done agar polling FE tidak gantung.
    // Worker xlsx/pdf nyata masuk iterasi berikut (pakai exceljs/pdfkit).
    const job = await reportsRepo.createExportJob({
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      type: body.format === 'xlsx' ? 'sales_xlsx' : 'sales_pdf',
      status: 'done',
      params: body as Record<string, unknown>,
      finishedAt: new Date(),
    });
    return { jobId: job.id, status: job.status };
  },

  async getJob(ctx: RequestContext, jobId: string) {
    const job = await reportsRepo.getExportJob(ctx.organizationId, jobId);
    if (!job) {
      const err: any = new Error('Export job tidak ditemukan');
      err.status = 404;
      err.code = 'NOT_FOUND';
      throw err;
    }
    return {
      id: job.id,
      type: job.type,
      status: job.status,
      // v1 belum ada file biner — FE tetap dapat status done + pesan jelas
      downloadUrl: job.filePath || null,
      finishedAt: job.finishedAt,
    };
  },

  // Laporan stok + ROP (PRD §6.16, DESIGN §11.14)
  async getStockReport(ctx: RequestContext, query: StockReportQuery) {
    const { organizationId, activeOutletId } = ctx;
    const offset = (query.page - 1) * query.limit;
    const periodDays = daysBetween(query.from, query.to);
    const ropAllowed = planAllowsRop(ctx.planCode);

    // Saldo & mutasi diagregasi per item dalam subquery (disaring organisasi,
    // outlet aktif, dan periode) lalu di-LEFT JOIN 1:1 ke ingredients.
    const aggregatedBalances = db
      .select({
        itemId: inventoryBalances.itemId,
        onHand: sql<number>`CAST(COALESCE(SUM(${inventoryBalances.qtyOnHand}), 0) AS REAL)`.as('on_hand'),
        avgCost: sql<number>`CAST(COALESCE(AVG(NULLIF(${inventoryBalances.avgUnitCost}, 0)), 0) AS REAL)`.as('avg_cost'),
      })
      .from(inventoryBalances)
      .where(
        and(
          eq(inventoryBalances.organizationId, organizationId),
          eq(inventoryBalances.itemType, 'ingredient'),
          ...(activeOutletId ? [eq(inventoryBalances.outletId, activeOutletId)] : []),
        ),
      )
      .groupBy(inventoryBalances.itemId)
      .as('agg_balances');

    // Mutasi per SKU dalam periode: masuk (qty>0) & keluar (qty<0) untuk
    // stokAwal/masuk/keluar selaras kolom LaporanStokPage + dailyUsage (ROP).
    const aggregatedMovements = db
      .select({
        itemId: stockMovements.itemId,
        inQty: sql<number>`CAST(COALESCE(SUM(CASE WHEN ${stockMovements.qty} > 0 THEN ${stockMovements.qty} ELSE 0 END), 0) AS REAL)`.as('in_qty'),
        outQty: sql<number>`CAST(COALESCE(SUM(CASE WHEN ${stockMovements.qty} < 0 THEN ABS(${stockMovements.qty}) ELSE 0 END), 0) AS REAL)`.as('out_qty'),
      })
      .from(stockMovements)
      .where(
        and(
          eq(stockMovements.organizationId, organizationId),
          eq(stockMovements.itemType, 'ingredient'),
          ...(activeOutletId ? [eq(stockMovements.outletId, activeOutletId)] : []),
          ...(query.from ? [gte(stockMovements.occurredAt, new Date(`${query.from}T00:00:00+08:00`))] : []),
          ...(query.to ? [lte(stockMovements.occurredAt, new Date(`${query.to}T23:59:59+08:00`))] : []),
        ),
      )
      .groupBy(stockMovements.itemId)
      .as('agg_movements');

    const onHandExpr = sql<number>`CAST(COALESCE(${aggregatedBalances.onHand}, 0) AS REAL)`;
    const inQtyExpr = sql<number>`CAST(COALESCE(${aggregatedMovements.inQty}, 0) AS REAL)`;
    const outQtyExpr = sql<number>`CAST(COALESCE(${aggregatedMovements.outQty}, 0) AS REAL)`;
    const dailyUsageExpr = sql<number>`(${outQtyExpr} / ${periodDays})`;
    const leadTimeExpr = sql<number>`COALESCE(${ingredients.leadTimeDays}, 3)`;
    const ropExpr = sql<number>`(${ingredients.minStock} + ${dailyUsageExpr} * ${leadTimeExpr})`;

    // Status dihitung di SQL agar filter status bisa diterapkan SEBELUM
    // LIMIT/OFFSET dan COUNT memakai predikat yang sama (PRD §6.16).
    const overstockExpr = ropAllowed
      ? sql`(
          ${onHandExpr} > MAX(${ingredients.minStock} * 4, ${ropExpr} * 3)
          AND ${dailyUsageExpr} < (${ingredients.minStock} / 30)
        )`
      : sql`0`;

    const statusExpr = sql<string>`CASE
      WHEN ${onHandExpr} <= 0 THEN 'critical'
      WHEN ${onHandExpr} <= ${ingredients.minStock} THEN 'low'
      WHEN ${overstockExpr} THEN 'overstock'
      ELSE 'ok'
    END`;

    const searchPattern = query.search ? `%${query.search}%` : null;
    const conds = [
      eq(ingredients.organizationId, organizationId),
      sql`${ingredients.deletedAt} IS NULL`,
      ...(query.category ? [eq(ingredients.category, query.category as any)] : []),
      ...(searchPattern
        ? [
            or(
              sql`LOWER(${ingredients.name}) LIKE LOWER(${searchPattern})`,
              sql`LOWER(${ingredients.sku}) LIKE LOWER(${searchPattern})`,
              sql`LOWER(COALESCE(${ingredients.supplierName}, '')) LIKE LOWER(${searchPattern})`,
            ),
          ]
        : []),
      ...(query.status ? [sql`${statusExpr} = ${query.status}`] : []),
    ];

    const rowsQuery = db
      .select({
        id: ingredients.id,
        sku: ingredients.sku,
        name: ingredients.name,
        category: ingredients.category,
        uom: ingredients.uom,
        minStock: sql<number>`CAST(${ingredients.minStock} AS REAL)`,
        leadTimeDays: sql<number>`COALESCE(${ingredients.leadTimeDays}, 3)`,
        purchasePriceIdr: ingredients.purchasePriceIdr,
        purchaseUnitCost: sql<number>`CAST(${ingredients.lastPurchaseUnitCost} AS REAL)`,
        supplierName: ingredients.supplierName,
        onHand: onHandExpr,
        avgCost: sql<number>`CAST(COALESCE(${aggregatedBalances.avgCost}, 0) AS REAL)`,
        inQty: inQtyExpr,
        outQty: outQtyExpr,
        status: statusExpr,
      })
      .from(ingredients)
      .leftJoin(aggregatedBalances, eq(aggregatedBalances.itemId, ingredients.id))
      .leftJoin(aggregatedMovements, eq(aggregatedMovements.itemId, ingredients.id))
      .where(and(...conds))
      .orderBy(ingredients.name, ingredients.id)
      .limit(query.limit)
      .offset(offset);

    const countQuery = db
      .select({ total: sql<number>`CAST(COUNT(*) AS INTEGER)` })
      .from(ingredients)
      .leftJoin(aggregatedBalances, eq(aggregatedBalances.itemId, ingredients.id))
      .leftJoin(aggregatedMovements, eq(aggregatedMovements.itemId, ingredients.id))
      .where(and(...conds));

    const [rows, countRows] = await Promise.all([rowsQuery, countQuery]);

    const items = rows.map((r) => {
      const onHand = r.onHand || 0;
      const minStock = r.minStock || 0;
      const avgCost = r.avgCost || Number(r.purchaseUnitCost ?? r.purchasePriceIdr) || 0;
      const masuk = r.inQty || 0;
      const keluar = r.outQty || 0;
      const stokAwal = onHand - masuk + keluar;
      const dailyUsage = keluar / periodDays;
      const leadTimeDays = r.leadTimeDays ?? 3;

      const rop = ropAllowed ? minStock + dailyUsage * leadTimeDays : null;
      const daysToStockout = dailyUsage > 0 ? onHand / dailyUsage : null;
      const reorderQty =
        rop !== null && onHand <= rop
          ? Math.max(minStock * 2, Math.ceil(dailyUsage * (leadTimeDays + 7)) - onHand)
          : 0;

      return {
        id: r.id,
        sku: r.sku,
        name: r.name,
        category: r.category,
        uom: r.uom,
        stokAwal: Number(stokAwal.toFixed(2)),
        masuk: Number(masuk.toFixed(2)),
        keluar: Number(keluar.toFixed(2)),
        stokAkhir: onHand,
        minStock,
        biayaPerSatuan: avgCost,
        totalNilai: Math.round(onHand * avgCost),
        status: r.status as 'ok' | 'low' | 'critical' | 'overstock',
        leadTimeDays,
        dailyUsage: Number(dailyUsage.toFixed(2)),
        rop: rop !== null ? Number(rop.toFixed(2)) : null,
        daysToStockout: daysToStockout !== null ? Number(daysToStockout.toFixed(1)) : null,
        reorderQty: Math.max(0, Math.ceil(reorderQty)),
        supplierName: r.supplierName,
      };
    });

    return { data: items, total: Number(countRows[0]?.total) || 0 };
  },
};
