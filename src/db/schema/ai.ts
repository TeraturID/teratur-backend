import { sqliteTable, text, integer, index } from 'drizzle-orm/sqlite-core';
import { organizations, users } from './identity.js';

export const aiConversations = sqliteTable('ai_conversations', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  organizationId: text('organization_id')
    .notNull()
    .references(() => organizations.id),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
});

export const aiMessages = sqliteTable(
  'ai_messages',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    conversationId: text('conversation_id')
      .notNull()
      .references(() => aiConversations.id),
    role: text('role').notNull(),
    text: text('text').notNull(),
    suggestions: text('suggestions', { mode: 'json' }).$type<string[]>(),
    clientMessageId: text('client_message_id'),
    // Metadata hasil AI (disimpan agar riwayat percakapan & draf formulir bisa dipulihkan).
    intent: text('intent'),
    module: text('module'),
    drafts: text('drafts', { mode: 'json' }).$type<Record<string, unknown>[]>(),
    sources: text('sources', { mode: 'json' }).$type<Record<string, unknown>[]>(),
    meta: text('meta', { mode: 'json' }).$type<Record<string, unknown>>(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    aiMessagesOrgRoleTimeIdx: index('ai_messages_org_role_time_idx').on(t.organizationId, t.role, t.createdAt),
    aiMessagesConvTimeIdx: index('ai_messages_conv_time_idx').on(t.conversationId, t.createdAt),
  })
);
