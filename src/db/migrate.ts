import { migrate } from 'drizzle-orm/d1/migrator';
import type { Database } from './client.js';
import { logger } from '../lib/logger.js';

export const runMigrations = async (db: Database) => {
  logger.info('Menjalankan migrasi database D1...');
  await migrate(db, { migrationsFolder: './drizzle/migrations' });
  logger.info('Migrasi database selesai');
};
