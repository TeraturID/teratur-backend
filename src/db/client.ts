import { AsyncLocalStorage } from 'node:async_hooks';
import type { D1Database } from '@cloudflare/workers-types';
import { drizzle } from 'drizzle-orm/d1';
import * as schema from './schema/index.js';

export const createDb = (d1: D1Database) => {
  return drizzle(d1, { schema });
};

export type Database = ReturnType<typeof createDb>;

export const dbStorage = new AsyncLocalStorage<Database>();

export const db: Database = new Proxy({} as Database, {
  get(_target, prop) {
    const store = dbStorage.getStore();
    if (!store) {
      throw new Error('Database context belum diinisialisasi untuk request ini');
    }
    const value = (store as unknown as Record<string | symbol, unknown>)[prop];
    return typeof value === 'function' ? value.bind(store) : value;
  },
});
