import { db } from '../../db/client.js';
import { eq, and, isNull, count, sql } from 'drizzle-orm';
import { outlets, warehouses, subscriptions } from '../../db/schema/identity.js';
import { HttpError } from '../../middleware/errorHandler.js';

export const outletsRepo = {
  async listByOrg(organizationId: string) {
    return await db
      .select()
      .from(outlets)
      .where(and(eq(outlets.organizationId, organizationId), isNull(outlets.deletedAt)));
  },

  async countActiveByOrg(organizationId: string) {
    const [result] = await db
      .select({ count: count() })
      .from(outlets)
      .where(and(eq(outlets.organizationId, organizationId), isNull(outlets.deletedAt)));
    return result?.count || 0;
  },

  async getById(organizationId: string, outletId: string) {
    const [outlet] = await db
      .select()
      .from(outlets)
      .where(
        and(
          eq(outlets.id, outletId),
          eq(outlets.organizationId, organizationId),
          isNull(outlets.deletedAt)
        )
      );
    return outlet || null;
  },

  async createOutletWithDefaultWarehouse(
    organizationId: string,
    data: { name: string; businessType: any; address?: string | undefined; city?: string | undefined; phone?: string | undefined }
  ) {
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, organizationId));

    const [countRow] = await db
      .select({ total: count() })
      .from(outlets)
      .where(and(eq(outlets.organizationId, organizationId), isNull(outlets.deletedAt)));

    const currentCount = Number(countRow?.total || 0);
    const limit = sub?.outletLimit || 1;
    if (currentCount >= limit) {
      throw new HttpError(
        403,
        'FORBIDDEN',
        `Batas maksimal outlet (${limit}) untuk paket Anda telah tercapai. Upgrade paket untuk menambah outlet.`
      );
    }

    const outletId = crypto.randomUUID();
    const warehouseId = crypto.randomUUID();

    const [outletRows, warehouseRows] = await db.batch([
      db
        .insert(outlets)
        .values({
          id: outletId,
          organizationId,
          name: data.name,
          businessType: data.businessType,
          address: data.address ?? null,
          city: data.city ?? null,
          phone: data.phone ?? null,
        })
        .returning(),
      db
        .insert(warehouses)
        .values({
          id: warehouseId,
          organizationId,
          outletId,
          name: 'Gudang Utama',
          code: 'WH-MAIN',
          isDefault: true,
        })
        .returning(),
    ]);

    const outlet = outletRows[0];
    const warehouse = warehouseRows[0];
    if (!outlet) throw new Error('Gagal membuat outlet');

    return { outlet, warehouse };
  },

  async update(
    organizationId: string,
    outletId: string,
    data: { name?: string | undefined; businessType?: any; address?: string | undefined; city?: string | undefined; phone?: string | undefined }
  ) {
    const [updated] = await db
      .update(outlets)
      .set({
        ...(data.name ? { name: data.name } : {}),
        ...(data.businessType ? { businessType: data.businessType } : {}),
        ...(data.address !== undefined ? { address: data.address } : {}),
        ...(data.city !== undefined ? { city: data.city } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(outlets.id, outletId), eq(outlets.organizationId, organizationId)))
      .returning();
    return updated || null;
  },

  async getSubscriptionLimit(organizationId: string) {
    const [sub] = await db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.organizationId, organizationId));
    return sub?.outletLimit || 1;
  },
};
