import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../../src/db/schema/index.js';
import type { Bindings } from '../../src/types/hono.js';
import app from '../../src/worker.js';
import { hashPassword } from '../../src/lib/password.js';
import { generateAccessToken } from '../../src/lib/jwt.js';

const sqliteBuiltin = (process as unknown as {
  getBuiltinModule?: (id: string) => { DatabaseSync: new (path: string) => any };
}).getBuiltinModule?.('node:sqlite');

if (!sqliteBuiltin) {
  throw new Error('node:sqlite tidak tersedia pada runtime Node ini (butuh Node >= 22.5)');
}

const DatabaseSync = sqliteBuiltin.DatabaseSync;
type SqliteValue = string | number | null | bigint | Uint8Array;

const normalizeParam = (value: unknown): SqliteValue => {
  if (value === undefined) return null;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Date) return value.getTime();
  return value as SqliteValue;
};

const isRowReturningSql = (sqlText: string): boolean => {
  const head = sqlText.trimStart().slice(0, 12).toUpperCase();
  if (
    head.startsWith('SELECT') ||
    head.startsWith('WITH') ||
    head.startsWith('PRAGMA') ||
    head.startsWith('EXPLAIN')
  ) {
    return true;
  }
  return /\bRETURNING\b/i.test(sqlText);
};

export interface TestDbContext {
  d1: D1Database;
  db: ReturnType<typeof drizzle<typeof schema>>;
  insert: (table: string, row: Record<string, unknown>) => void;
  all: <T = Record<string, unknown>>(sqlText: string, ...params: unknown[]) => T[];
  close: () => void;
}

/**
 * Membuat D1Database in-memory di atas node:sqlite dan menjalankan semua migrasi Drizzle.
 */
export function createTestDatabase(): TestDbContext {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec('PRAGMA foreign_keys = ON');

  const migrationsDir = resolve(process.cwd(), 'drizzle/migrations');
  const migrationFiles = readdirSync(migrationsDir)
    .filter((file) => file.endsWith('.sql'))
    .sort();

  for (const file of migrationFiles) {
    const content = readFileSync(join(migrationsDir, file), 'utf8');
    for (const part of content.split('--> statement-breakpoint')) {
      const statement = part.trim();
      if (statement) sqlite.exec(statement);
    }
  }

  const makeStatement = (sqlText: string, params: unknown[] = []) => {
    const boundParams = params.map(normalizeParam);

    const runAll = () => {
      const stmt = sqlite.prepare(sqlText);
      if (isRowReturningSql(sqlText)) {
        const rows = stmt.all(...boundParams);
        return {
          results: rows,
          success: true,
          meta: { changes: rows.length, last_row_id: 0 },
        };
      }
      const result = stmt.run(...boundParams);
      return {
        results: [],
        success: true,
        meta: {
          changes: Number(result.changes),
          last_row_id: Number(result.lastInsertRowid),
        },
      };
    };

    return {
      bind(...nextParams: unknown[]) {
        return makeStatement(sqlText, nextParams);
      },
      async all() {
        return runAll();
      },
      async raw() {
        const stmt = sqlite.prepare(sqlText);
        stmt.setReturnArrays(true);
        return stmt.all(...boundParams);
      },
      async run() {
        const stmt = sqlite.prepare(sqlText);
        const result = stmt.run(...boundParams);
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(result.changes),
            last_row_id: Number(result.lastInsertRowid),
          },
        };
      },
      async first(columnName?: string) {
        const { results } = runAll() as { results: Array<Record<string, unknown>> };
        const row = results[0];
        if (!row) return null;
        if (columnName) return row[columnName] ?? null;
        return row;
      },
    };
  };

  const d1 = {
    prepare(sqlText: string) {
      return makeStatement(sqlText);
    },
    async batch(statements: Array<{ all(): Promise<unknown> }>) {
      const results = [];
      for (const statement of statements) {
        results.push(await statement.all());
      }
      return results;
    },
    async exec(sqlText: string) {
      sqlite.exec(sqlText);
      return { count: 1, duration: 0 };
    },
    async dump() {
      return new ArrayBuffer(0);
    },
  } as unknown as D1Database;

  const db = drizzle(d1, { schema });

  const insert = (table: string, row: Record<string, unknown>) => {
    const columns = Object.keys(row);
    const placeholders = columns.map(() => '?').join(', ');
    const stmt = sqlite.prepare(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${placeholders})`
    );
    stmt.run(...columns.map((column) => normalizeParam(row[column])));
  };

  const all = <T = Record<string, unknown>>(sqlText: string, ...params: unknown[]): T[] => {
    return sqlite.prepare(sqlText).all(...params.map(normalizeParam)) as T[];
  };

  return {
    d1,
    db,
    insert,
    all,
    close: () => sqlite.close(),
  };
}

export const TEST_SECRETS = {
  JWT_ACCESS_SECRET: 'test-access-secret-key-32-chars-min',
  JWT_REFRESH_SECRET: 'test-refresh-secret-key-32-chars-min',
  OTP_PEPPER: 'test-otp-pepper-secret',
  SEED_SECRET: 'test-seed-secret-value',
};

export function createTestBindings(
  d1: D1Database,
  overrides: Partial<Bindings> = {}
): Bindings {
  return {
    DB: d1,
    APP_TZ: 'Asia/Makassar',
    APP_URL: 'http://localhost:5173',
    CORS_ORIGINS: 'http://localhost:5173',
    LOG_LEVEL: 'error',
    NODE_ENV: 'test',
    SEED_DEMO: 'false',
    ENABLE_API_DOCS: 'false',
    ...TEST_SECRETS,
    ...overrides,
  };
}

export async function requestApp(
  env: Bindings,
  path: string,
  init: RequestInit = {}
): Promise<Response> {
  return app.fetch(new Request(`http://localhost${path}`, init), env);
}

export interface SeededTenant {
  orgId: string;
  userId: string;
  outletId: string;
  warehouseId: string;
  sessionId: string;
  token: string;
  headers: Record<string, string>;
}

/**
 * Menanam 1 organisasi, user owner, sesi aktif, outlet utama, dan gudang utama ke SQLite D1.
 */
export async function seedTenant(
  tdb: TestDbContext,
  opts: {
    suffix?: string;
    plan?: string;
    role?: 'owner' | 'admin' | 'staff';
  } = {}
): Promise<SeededTenant> {
  const s = opts.suffix ?? 'a';
  const now = Date.now();
  const orgId = crypto.randomUUID();
  const userId = crypto.randomUUID();
  const outletId = crypto.randomUUID();
  const warehouseId = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const role = opts.role ?? 'owner';
  const plan = opts.plan ?? 'pro';

  const passwordHash = await hashPassword('password123');

  tdb.insert('organizations', {
    id: orgId,
    name: `Toko ${s.toUpperCase()}`,
    country: 'Indonesia',
    province: 'Bali',
    city: 'Denpasar',
    register_business_type: 'restaurant',
    accepted_terms_at: now,
    created_at: now,
    updated_at: now,
  });

  tdb.insert('subscriptions', {
    id: crypto.randomUUID(),
    organization_id: orgId,
    plan_code: plan,
    status: 'active',
    outlet_limit: 5,
    created_at: now,
    updated_at: now,
  });

  tdb.insert('users', {
    id: userId,
    full_name: `Owner ${s.toUpperCase()}`,
    email: `owner-${s}@teratur.test`,
    phone: `0812345678${s === 'a' ? '01' : '02'}`,
    password_hash: passwordHash,
    status: 'active',
    email_verified_at: now,
    created_at: now,
    updated_at: now,
  });

  tdb.insert('organization_members', {
    id: crypto.randomUUID(),
    organization_id: orgId,
    user_id: userId,
    org_role: role,
    default_outlet_id: outletId,
    created_at: now,
  });

  tdb.insert('outlets', {
    id: outletId,
    organization_id: orgId,
    name: `Outlet ${s.toUpperCase()}`,
    business_type: 'coffee_bakery',
    city: 'Denpasar',
    is_active: 1,
    created_at: now,
    updated_at: now,
  });

  tdb.insert('warehouses', {
    id: warehouseId,
    organization_id: orgId,
    outlet_id: outletId,
    name: `Gudang ${s.toUpperCase()}`,
    code: `WH-${s.toUpperCase()}`,
    is_default: 1,
    created_at: now,
  });

  tdb.insert('refresh_tokens', {
    id: sessionId,
    user_id: userId,
    organization_id: orgId,
    token_hash: `refresh-${sessionId}`,
    expires_at: now + 7 * 24 * 60 * 60 * 1000,
    created_at: now,
  });

  tdb.insert('staff', {
    id: crypto.randomUUID(),
    organization_id: orgId,
    outlet_id: outletId,
    user_id: userId,
    name: `Owner ${s.toUpperCase()}`,
    staff_role: 'manager',
    phone: `0812345678${s === 'a' ? '01' : '02'}`,
    email: `owner-${s}@teratur.test`,
    employment_type: 'full_time',
    joined_on: '2026-01-01',
    base_salary_idr: 5000000,
    allowance_idr: 500000,
    rating_score: 5.0,
    is_active: 1,
    created_at: now,
    updated_at: now,
  });

  const token = await generateAccessToken(
    { sub: userId, org: orgId, role, sid: sessionId },
    TEST_SECRETS.JWT_ACCESS_SECRET
  );

  return {
    orgId,
    userId,
    outletId,
    warehouseId,
    sessionId,
    token,
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Outlet-Id': outletId,
      'Content-Type': 'application/json',
    },
  };
}
