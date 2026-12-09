import { sqliteTable, text, integer, uniqueIndex, index } from 'drizzle-orm/sqlite-core';
import {
  userStatusEnum,
  planCodeEnum,
  subscriptionStatusEnum,
  registerBusinessTypeEnum,
  outletBusinessTypeEnum,
  orgRoleEnum,
  otpPurposeEnum,
} from './enums.js';

export const users = sqliteTable(
  'users',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    fullName: text('full_name').notNull(),
    email: text('email').notNull(),
    phone: text('phone').notNull(),
    passwordHash: text('password_hash').notNull(),
    avatarUrl: text('avatar_url'),
    jobTitle: text('job_title'),
    status: text('status', { enum: userStatusEnum }).notNull().default('pending'),
    emailVerifiedAt: integer('email_verified_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    usersEmailUidx: uniqueIndex('users_email_uidx').on(t.email),
  })
);

export const organizations = sqliteTable('organizations', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text('name').notNull(),
  country: text('country').notNull().default('Indonesia'),
  province: text('province').notNull(),
  city: text('city').notNull(),
  registerBusinessType: text('register_business_type', { enum: registerBusinessTypeEnum }).notNull(),
  acceptedTermsAt: integer('accepted_terms_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const organizationMembers = sqliteTable(
  'organization_members',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    orgRole: text('org_role', { enum: orgRoleEnum }).notNull(),
    defaultOutletId: text('default_outlet_id'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    orgMembersOrgUserUidx: uniqueIndex('org_members_org_user_uidx').on(t.organizationId, t.userId),
    orgMembersUserIdx: index('org_members_user_idx').on(t.userId),
  })
);

export const outlets = sqliteTable(
  'outlets',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    name: text('name').notNull(),
    businessType: text('business_type', { enum: outletBusinessTypeEnum }).notNull().default('coffee_bakery'),
    address: text('address'),
    city: text('city'),
    phone: text('phone'),
    isActive: integer('is_active', { mode: 'boolean' }).notNull().default(true),
    deletedAt: integer('deleted_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    outletsOrgIdx: index('outlets_org_idx').on(t.organizationId),
  })
);

export const warehouses = sqliteTable(
  'warehouses',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    outletId: text('outlet_id')
      .notNull()
      .references(() => outlets.id),
    name: text('name').notNull(),
    code: text('code').notNull(),
    isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(false),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    warehousesOrgOutletCodeUidx: uniqueIndex('warehouses_org_outlet_code_uidx').on(t.organizationId, t.outletId, t.code),
    warehousesOutletIdx: index('warehouses_outlet_idx').on(t.outletId),
  })
);

export const subscriptions = sqliteTable(
  'subscriptions',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    planCode: text('plan_code', { enum: planCodeEnum }).notNull(),
    status: text('status', { enum: subscriptionStatusEnum }).notNull(),
    trialEndsAt: integer('trial_ends_at', { mode: 'timestamp_ms' }),
    currentPeriodEnd: integer('current_period_end', { mode: 'timestamp_ms' }),
    outletLimit: integer('outlet_limit').notNull().default(1),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    subscriptionsOrgUidx: uniqueIndex('subscriptions_org_uidx').on(t.organizationId),
  })
);

export const notificationPreferences = sqliteTable('notification_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.id),
  organizationId: text('organization_id')
    .notNull()
    .references(() => organizations.id),
  lowStock: integer('low_stock', { mode: 'boolean' }).notNull().default(true),
  dailyReport: integer('daily_report', { mode: 'boolean' }).notNull().default(true),
  newTransaction: integer('new_transaction', { mode: 'boolean' }).notNull().default(false),
  unpaidReminder: integer('unpaid_reminder', { mode: 'boolean' }).notNull().default(true),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});

export const refreshTokens = sqliteTable(
  'refresh_tokens',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organizations.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
    userAgent: text('user_agent'),
    ip: text('ip'),
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    refreshTokensHashUidx: uniqueIndex('refresh_tokens_hash_uidx').on(t.tokenHash),
    refreshTokensUserIdx: index('refresh_tokens_user_idx').on(t.userId),
  })
);

export const emailOtps = sqliteTable(
  'email_otps',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    email: text('email').notNull(),
    userId: text('user_id').references(() => users.id),
    purpose: text('purpose', { enum: otpPurposeEnum }).notNull(),
    codeHash: text('code_hash').notNull(),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(5),
    lockedUntil: integer('locked_until', { mode: 'timestamp_ms' }),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    consumedAt: integer('consumed_at', { mode: 'timestamp_ms' }),
    lastSentAt: integer('last_sent_at', { mode: 'timestamp_ms' }).notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    emailOtpsEmailPurposeIdx: index('email_otps_email_purpose_idx').on(t.email, t.purpose),
  })
);

export const passwordResetTokens = sqliteTable(
  'password_reset_tokens',
  {
    id: text('id')
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text('user_id')
      .notNull()
      .references(() => users.id),
    tokenHash: text('token_hash').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    consumedAt: integer('consumed_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    passwordResetHashUidx: uniqueIndex('password_reset_hash_uidx').on(t.tokenHash),
  })
);

export const registrations = sqliteTable('registrations', {
  id: text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id')
    .notNull()
    .references(() => users.id),
  onboardingTokenHash: text('onboarding_token_hash'),
  onboardingExpiresAt: integer('onboarding_expires_at', { mode: 'timestamp_ms' }),
  completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
});
