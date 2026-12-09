import { sqliteTable, text, integer, uniqueIndex, index } from 'drizzle-orm/sqlite-core';

export const idempotencyKeys = sqliteTable(
  'idempotency_keys',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id').notNull(),
    userId: text('user_id').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status').notNull(),
    responseBody: text('response_body').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (t) => ({
    idempotencyScopeUidx: uniqueIndex('idempotency_scope_uidx').on(t.organizationId, t.userId, t.method, t.path, t.key),
  })
);

export const auditLogs = sqliteTable(
  'audit_logs',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id').notNull(),
    actorUserId: text('actor_user_id'),
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    metadata: text('metadata', { mode: 'json' }).$type<Record<string, unknown>>(),
    ip: text('ip'),
    requestId: text('request_id'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    auditLogsOrgTimeIdx: index('audit_logs_org_time_idx').on(t.organizationId, t.createdAt),
  })
);

export const exportJobs = sqliteTable('export_jobs', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  organizationId: text('organization_id').notNull(),
  userId: text('user_id').notNull(),
  type: text('type').notNull(),
  status: text('status').notNull(),
  params: text('params', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  filePath: text('file_path'),
  error: text('error'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
});

export const dailyMetrics = sqliteTable(
  'daily_metrics',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id').notNull(),
    outletId: text('outlet_id').notNull(),
    date: text('date').notNull(),
    omsetNetIdr: integer('omset_net_idr').notNull().default(0),
    omsetGrossIdr: integer('omset_gross_idr').notNull().default(0),
    cogsIdr: integer('cogs_idr').notNull().default(0),
    opexIdr: integer('opex_idr').notNull().default(0),
    wasteIdr: integer('waste_idr').notNull().default(0),
    trxCount: integer('trx_count').notNull().default(0),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    dailyMetricsOutletDateUidx: uniqueIndex('daily_metrics_outlet_date_uidx').on(t.outletId, t.date),
    dailyMetricsOrgDateIdx: index('daily_metrics_org_date_idx').on(t.organizationId, t.date),
  })
);

export const documentCounters = sqliteTable(
  'document_counters',
  {
    organizationId: text('organization_id').notNull(),
    outletId: text('outlet_id'),
    kind: text('kind').notNull(),
    yyyymmdd: text('yyyymmdd').notNull(),
    lastValue: integer('last_value').notNull(),
  },
  (t) => ({
    docCountersUidx: uniqueIndex('doc_counters_uidx').on(t.organizationId, t.outletId, t.kind, t.yyyymmdd),
  })
);
