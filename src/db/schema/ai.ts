import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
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

export const aiMessages = sqliteTable('ai_messages', {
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
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});
