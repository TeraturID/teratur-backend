import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from '../../src/db/schema/index.js';

// Vite 5 belum mengenali `node:sqlite` sebagai builtin; process.getBuiltinModule
// (Node >= 22.3) memuat modul builtin langsung tanpa resolusi bundler.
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
  if (head.startsWith('SELECT') || head.startsWith('WITH') || head.startsWith('PRAGMA') || head.startsWith('EXPLAIN')) {
    return true;
  }
  return /\bRETURNING\b/i.test(sqlText);
};

/**
 * D1Database shim minimal di atas node:sqlite (:memory:) untuk integration test.
 * Mendukung prepare().bind().all()/raw()/run(), batch(), dan exec() yang dipakai
 * Drizzle D1 driver + kode aplikasi (authenticate batch, dsb).
 */
export function createTestDatabase() {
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

  const prepareLog: string[] = [];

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
      prepareLog.push(sqlText);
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
  };

  const db = drizzle(d1 as any, { schema });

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
    sqlite,
    d1,
    db,
    prepareLog,
    insert,
    all,
    close: () => sqlite.close(),
  };
}

export type TestDatabase = ReturnType<typeof createTestDatabase>;
