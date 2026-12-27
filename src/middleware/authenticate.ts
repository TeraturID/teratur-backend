import type { MiddlewareHandler } from 'hono';
import { verifyAccessToken } from '../lib/jwt.js';
import { db } from '../db/client.js';
import { HttpError } from './errorHandler.js';
import { eq, and, isNull } from 'drizzle-orm';
import { users, organizationMembers, subscriptions, outlets, refreshTokens } from '../db/schema/identity.js';
import { staff } from '../db/schema/staff.js';
import type { AppEnv } from '../types/hono.js';

export const authenticate: MiddlewareHandler<AppEnv> = async (c, next) => {
  const authHeader = c.req.header('authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Token otentikasi tidak ditemukan');
  }

  const token = authHeader.substring(7);
  const payload = await verifyAccessToken(token, c.env.JWT_ACCESS_SECRET);

  if (!payload) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Token tidak valid atau telah kadaluwarsa');
  }

  // Seluruh konteks auth diambil dalam SATU D1 batch (1 round-trip), bukan 6 query
  // berurutan. Urutan statement dipertahankan agar prioritas pesan error identik
  // dengan perilaku sebelumnya: sesi -> user -> membership.
  const [sessionRows, userRows, memberRows, subscriptionRows, outletRows, staffRows] =
    await db.batch([
      db
        .select()
        .from(refreshTokens)
        .where(and(eq(refreshTokens.id, payload.sid), isNull(refreshTokens.revokedAt))),
      db.select().from(users).where(eq(users.id, payload.sub)),
      db
        .select()
        .from(organizationMembers)
        .where(
          and(
            eq(organizationMembers.userId, payload.sub),
            eq(organizationMembers.organizationId, payload.org)
          )
        ),
      db
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.organizationId, payload.org)),
      db
        .select({ id: outlets.id })
        .from(outlets)
        .where(and(eq(outlets.organizationId, payload.org), isNull(outlets.deletedAt))),
      db
        .select()
        .from(staff)
        .where(
          and(
            eq(staff.userId, payload.sub),
            eq(staff.organizationId, payload.org),
            isNull(staff.deletedAt)
          )
        ),
    ]);

  const session = sessionRows[0];
  if (!session) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Sesi login telah dibatalkan');
  }

  const user = userRows[0];
  if (!user || user.status === 'disabled') {
    throw new HttpError(401, 'UNAUTHORIZED', 'Akun tidak aktif atau tidak ditemukan');
  }

  const member = memberRows[0];
  if (!member) {
    throw new HttpError(401, 'UNAUTHORIZED', 'Membership organisasi tidak terdaftar');
  }

  const sub = subscriptionRows[0];
  const outletIds = outletRows.map((o) => o.id);
  const staffMember = staffRows[0];

  let permittedOutletIds: string[];
  if (member.orgRole === 'owner' || member.orgRole === 'admin') {
    permittedOutletIds = outletIds;
  } else {
    const assignedOutletId = staffMember?.outletId || member.defaultOutletId;
    permittedOutletIds = assignedOutletId && outletIds.includes(assignedOutletId)
      ? [assignedOutletId]
      : [];
  }

  const activeOutletHeader = c.req.header('x-outlet-id');
  const activeOutletId = activeOutletHeader && permittedOutletIds.includes(activeOutletHeader)
    ? activeOutletHeader
    : (activeOutletHeader ? null : (permittedOutletIds[0] || null));

  c.set('ctx', {
    requestId: c.get('requestId') || 'unknown',
    userId: user.id,
    organizationId: payload.org,
    orgRole: member.orgRole,
    staffRole: staffMember?.staffRole || null,
    staffId: staffMember?.id || null,
    outletIds: permittedOutletIds,
    activeOutletId,
    planCode: sub?.planCode || 'starter',
    planStatus: sub?.status || 'active',
  });

  await next();
};
