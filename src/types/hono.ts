import type { D1Database, RateLimit } from '@cloudflare/workers-types';
import type { Database } from '../db/client.js';
import type { PlanCode, StaffRole } from '../db/schema/enums.js';

export type RequestContext = {
  requestId: string;
  userId: string;
  organizationId: string;
  orgRole: 'owner' | 'admin' | 'staff';
  staffRole: StaffRole | null;
  staffId: string | null;
  outletIds: string[];
  activeOutletId: string | null;
  planCode: PlanCode;
  planStatus: 'trialing' | 'active' | 'expired';
};

export type Bindings = {
  DB: D1Database;

  // Vars (dari wrangler.jsonc)
  NODE_ENV: 'development' | 'test' | 'production';
  APP_TZ: string;
  CORS_ORIGINS: string;
  APP_URL?: string;
  MAIL_FROM_NAME: string;
  SEED_DEMO: string;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace';

  // Traffic protection (opsional; tanpa binding, middleware tetap jalan tanpa limit)
  RL_AUTH?: RateLimit;
  RL_API?: RateLimit;
  RL_SEED?: RateLimit;
  BLOCKED_BOT_UA?: string; // daftar tambahan substring user-agent yang diblokir, pisahkan koma
  ENABLE_API_DOCS?: string; // "true" untuk mengaktifkan /docs & /openapi.json
  SEED_SECRET?: string; // secret khusus POST /dev/seed (pengganti JWT_ACCESS_SECRET di production)

  // Secrets (dari .dev.vars / wrangler secret put)
  JWT_ACCESS_SECRET: string;
  JWT_REFRESH_SECRET: string;
  OTP_PEPPER: string;
  MAILJET_API_KEY?: string;
  MAILJET_SECRET_KEY?: string;
  MAIL_FROM_EMAIL?: string;
  RAG_SERVICE_URL?: string;
  RAG_SERVICE_API_KEY?: string;
  AI_SERVICE_URL?: string;
  AI_SERVICE_API_KEY?: string;
};

export type Variables = {
  requestId: string;
  db: Database;
  ctx?: RequestContext;
};

export type AppEnv = {
  Bindings: Bindings;
  Variables: Variables;
};
