import { describe, it, expect, afterEach, vi } from 'vitest';
import { Hono } from 'hono';
import { createTestDatabase, type TestDatabase } from './helpers/sqlite-d1.js';
import {
  BASE_TS,
  seedOrganization,
  seedOutlet,
  seedStaff,
  seedUser,
} from './helpers/fixtures.js';
import { dbStorage } from '../src/db/client.js';
import { authenticate } from '../src/middleware/authenticate.js';
import { generateAccessToken } from '../src/lib/jwt.js';
import { HttpError } from '../src/middleware/errorHandler.js';
import type { AppEnv } from '../src/types/hono.js';

const SECRET = 'test_access_secret_auth_context_min_32_chars_xxx';

const openDbs: TestDatabase[] = [];
afterEach(() => {
  while (openDbs.length > 0) openDbs.pop()!.close();
  vi.restoreAllMocks();
});

const tokenFor = (payload: { sub: string; org: string; role: 'owner' | 'admin' | 'staff'; sid: string }) =>
  generateAccessToken(payload, SECRET);

const setupAuth = () => {
  const t = createTestDatabase();
  openDbs.push(t);

  seedOrganization(t, 'org-a');
  seedOrganization(t, 'org-b');
  seedOutlet(t, 'out-a1', 'org-a');
  seedOutlet(t, 'out-a2', 'org-a');
  seedOutlet(t, 'out-del', 'org-a', { deleted_at: BASE_TS });
  seedOutlet(t, 'out-b1', 'org-b');

  seedUser(t, 'u-owner', 'Owner A');
  seedUser(t, 'u-staff', 'Staf A');
  seedUser(t, 'u-disabled', 'Disabled A', { status: 'disabled' });
  seedUser(t, 'u-nomember', 'Tanpa Member');
  seedUser(t, 'u-nostaff', 'Staf Tanpa Staff');
  seedUser(t, 'u-revoked', 'Revoked User');

  seedStaff(t, {
    id: 'staff-1',
    organizationId: 'org-a',
    outletId: 'out-a1',
    userId: 'u-staff',
    name: 'Staf Satu',
    staffRole: 'barista',
  });
  // staff terhapus (soft delete) tidak boleh dipakai sebagai konteks staf
  seedStaff(t, {
    id: 'staff-del',
    organizationId: 'org-a',
    outletId: 'out-a1',
    userId: 'u-nostaff',
    name: 'Staf Dihapus',
    staffRole: 'cashier',
    deletedAt: BASE_TS,
  });

  t.insert('organization_members', {
    id: 'm-owner',
    organization_id: 'org-a',
    user_id: 'u-owner',
    org_role: 'owner',
    default_outlet_id: null,
    created_at: BASE_TS,
  });
  t.insert('organization_members', {
    id: 'm-owner-b',
    organization_id: 'org-b',
    user_id: 'u-owner',
    org_role: 'owner',
    default_outlet_id: null,
    created_at: BASE_TS,
  });
  t.insert('organization_members', {
    id: 'm-staff',
    organization_id: 'org-a',
    user_id: 'u-staff',
    org_role: 'staff',
    default_outlet_id: 'out-a2',
    created_at: BASE_TS,
  });
  t.insert('organization_members', {
    id: 'm-nostaff',
    organization_id: 'org-a',
    user_id: 'u-nostaff',
    org_role: 'staff',
    default_outlet_id: 'out-a2',
    created_at: BASE_TS,
  });
  t.insert('organization_members', {
    id: 'm-disabled',
    organization_id: 'org-a',
    user_id: 'u-disabled',
    org_role: 'owner',
    default_outlet_id: null,
    created_at: BASE_TS,
  });
  t.insert('organization_members', {
    id: 'm-revoked',
    organization_id: 'org-a',
    user_id: 'u-revoked',
    org_role: 'owner',
    default_outlet_id: null,
    created_at: BASE_TS,
  });
  t.insert('subscriptions', {
    id: 'sub-a',
    organization_id: 'org-a',
    plan_code: 'growth',
    status: 'active',
    outlet_limit: 3,
    created_at: BASE_TS,
    updated_at: BASE_TS,
  });

  const addSession = (id: string, userId: string, orgId: string, revokedAt: number | null = null) => {
    t.insert('refresh_tokens', {
      id,
      user_id: userId,
      organization_id: orgId,
      token_hash: `hash-${id}`,
      expires_at: BASE_TS + 30 * 24 * 3600 * 1000,
      revoked_at: revokedAt,
      user_agent: null,
      ip: null,
      last_used_at: null,
      created_at: BASE_TS,
    });
  };
  addSession('sess-owner', 'u-owner', 'org-a');
  addSession('sess-owner-b', 'u-owner', 'org-b');
  addSession('sess-staff', 'u-staff', 'org-a');
  addSession('sess-nostaff', 'u-nostaff', 'org-a');
  addSession('sess-disabled', 'u-disabled', 'org-a');
  addSession('sess-nomember', 'u-nomember', 'org-a');
  addSession('sess-revoked', 'u-revoked', 'org-a', BASE_TS + 1000);

  const batchSpy = vi.spyOn(t.db, 'batch');

  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('requestId', 'req-auth-test');
    await next();
  });
  app.use('*', authenticate);
  app.get('/me', (c) => c.json({ ctx: c.get('ctx') }));
  app.onError((err, c) => {
    if (err instanceof HttpError) {
      return c.json(
        { error: { code: err.code, message: err.message } },
        err.statusCode as 401
      );
    }
    return c.json({ error: { code: 'INTERNAL_ERROR', message: (err as Error).message } }, 500);
  });

  const request = async (token: string | null, extraHeaders: Record<string, string> = {}) => {
    const headers: Record<string, string> = { ...extraHeaders };
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await dbStorage.run(t.db as any, () =>
      app.request('/me', { headers }, { JWT_ACCESS_SECRET: SECRET } as any)
    );
    const body = (await res.json()) as any;
    return { status: res.status, body };
  };

  return { t, app, batchSpy, request };
};

describe('authenticate: satu D1 batch + semantik konteks tetap sama', () => {
  it('owner: 1 batch berisi 6 query, semua outlet aktif non-deleted, paket & default outlet benar', async () => {
    const { batchSpy, request } = setupAuth();
    const token = await tokenFor({ sub: 'u-owner', org: 'org-a', role: 'owner', sid: 'sess-owner' });

    const { status, body } = await request(token);

    expect(status).toBe(200);
    expect(batchSpy).toHaveBeenCalledTimes(1);
    expect(batchSpy.mock.calls[0]![0]).toHaveLength(6);

    const ctx = body.ctx;
    expect(ctx.requestId).toBe('req-auth-test');
    expect(ctx.userId).toBe('u-owner');
    expect(ctx.organizationId).toBe('org-a');
    expect(ctx.orgRole).toBe('owner');
    expect(ctx.staffRole).toBeNull();
    expect(ctx.staffId).toBeNull();
    expect([...ctx.outletIds].sort()).toEqual(['out-a1', 'out-a2']); // out-del tidak ikut
    expect(ctx.outletIds).not.toContain('out-del');
    expect(ctx.activeOutletId).toBe(ctx.outletIds[0]);
    expect(ctx.planCode).toBe('growth');
    expect(ctx.planStatus).toBe('active');
  });

  it('owner: X-Outlet-Id yang diizinkan dipakai; yang tidak diizinkan -> activeOutletId null', async () => {
    const { request } = setupAuth();
    const token = await tokenFor({ sub: 'u-owner', org: 'org-a', role: 'owner', sid: 'sess-owner' });

    const allowed = await request(token, { 'x-outlet-id': 'out-a2' });
    expect(allowed.body.ctx.activeOutletId).toBe('out-a2');

    const forbidden = await request(token, { 'x-outlet-id': 'out-del' });
    expect(forbidden.status).toBe(200);
    expect(forbidden.body.ctx.activeOutletId).toBeNull();
  });

  it('staff: outlet mengikuti staff.outletId (bukan defaultOutletId), role & staffId terisi', async () => {
    const { request } = setupAuth();
    const token = await tokenFor({ sub: 'u-staff', org: 'org-a', role: 'staff', sid: 'sess-staff' });

    const { status, body } = await request(token);

    expect(status).toBe(200);
    expect(body.ctx.orgRole).toBe('staff');
    expect(body.ctx.staffRole).toBe('barista');
    expect(body.ctx.staffId).toBe('staff-1');
    expect(body.ctx.outletIds).toEqual(['out-a1']);
    expect(body.ctx.activeOutletId).toBe('out-a1');

    // out-a2 adalah defaultOutletId member, tapi bukan outlet staf -> ditolak
    const otherOutlet = await request(token, { 'x-outlet-id': 'out-a2' });
    expect(otherOutlet.body.ctx.activeOutletId).toBeNull();
  });

  it('staff tanpa baris staff aktif: fallback ke member.defaultOutletId, staffRole/staffId null', async () => {
    const { request } = setupAuth();
    const token = await tokenFor({ sub: 'u-nostaff', org: 'org-a', role: 'staff', sid: 'sess-nostaff' });

    const { status, body } = await request(token);

    expect(status).toBe(200);
    expect(body.ctx.staffRole).toBeNull();
    expect(body.ctx.staffId).toBeNull();
    expect(body.ctx.outletIds).toEqual(['out-a2']);
    expect(body.ctx.activeOutletId).toBe('out-a2');
  });

  it('tanpa subscription: default plan starter / active', async () => {
    const { request } = setupAuth();
    const token = await tokenFor({ sub: 'u-owner', org: 'org-b', role: 'owner', sid: 'sess-owner-b' });

    const { status, body } = await request(token);

    expect(status).toBe(200);
    expect(body.ctx.organizationId).toBe('org-b');
    expect(body.ctx.outletIds).toEqual(['out-b1']);
    expect(body.ctx.planCode).toBe('starter');
    expect(body.ctx.planStatus).toBe('active');
  });

  it('urutan error dipertahankan: sesi dibatalkan -> akun tidak aktif -> membership tidak terdaftar', async () => {
    const { batchSpy, request } = setupAuth();

    // 1. Sesi revoked (meski user & member valid)
    const revoked = await request(
      await tokenFor({ sub: 'u-revoked', org: 'org-a', role: 'owner', sid: 'sess-revoked' })
    );
    expect(revoked.status).toBe(401);
    expect(revoked.body.error).toEqual({ code: 'UNAUTHORIZED', message: 'Sesi login telah dibatalkan' });

    // 1b. Sesi tidak ada, user juga tidak ada -> tetap pesan sesi lebih dulu
    const noSession = await request(
      await tokenFor({ sub: 'u-ghost', org: 'org-a', role: 'owner', sid: 'sess-tidak-ada' })
    );
    expect(noSession.status).toBe(401);
    expect(noSession.body.error.message).toBe('Sesi login telah dibatalkan');

    // 2. User disabled (sesi ada)
    const disabled = await request(
      await tokenFor({ sub: 'u-disabled', org: 'org-a', role: 'owner', sid: 'sess-disabled' })
    );
    expect(disabled.status).toBe(401);
    expect(disabled.body.error.message).toBe('Akun tidak aktif atau tidak ditemukan');

    // 2b. User tidak ditemukan (sesi ada, sub ghost) -> pesan akun
    const ghostUser = await request(
      await tokenFor({ sub: 'u-ghost', org: 'org-a', role: 'owner', sid: 'sess-owner' })
    );
    expect(ghostUser.status).toBe(401);
    expect(ghostUser.body.error.message).toBe('Akun tidak aktif atau tidak ditemukan');

    // 3. Membership tidak ada (sesi & user valid)
    const noMember = await request(
      await tokenFor({ sub: 'u-nomember', org: 'org-a', role: 'owner', sid: 'sess-nomember' })
    );
    expect(noMember.status).toBe(401);
    expect(noMember.body.error.message).toBe('Membership organisasi tidak terdaftar');

    // Setiap request tetap hanya 1 batch (6 statement), termasuk yang gagal
    expect(batchSpy).toHaveBeenCalledTimes(5);
    for (let i = 0; i < 5; i += 1) {
      expect(batchSpy.mock.calls[i]![0]).toHaveLength(6);
    }
  });

  it('token tidak ada / tidak valid tetap 401 dengan pesan lama (tanpa menyentuh batch)', async () => {
    const { batchSpy, request } = setupAuth();

    const missing = await request(null);
    expect(missing.status).toBe(401);
    expect(missing.body.error.message).toBe('Token otentikasi tidak ditemukan');

    const invalid = await request('token.tidak.valid');
    expect(invalid.status).toBe(401);
    expect(invalid.body.error.message).toBe('Token tidak valid atau telah kadaluwarsa');

    expect(batchSpy).not.toHaveBeenCalled();
  });
});
