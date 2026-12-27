import { sqliteTable, text, integer, real, index } from 'drizzle-orm/sqlite-core';
import { organizations, outlets, users } from './identity.js';
import { staffRoleEnum, employmentTypeEnum, shiftNameEnum, shiftStatusEnum } from './enums.js';

export const staff = sqliteTable(
  'staff',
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
    userId: text('user_id').references(() => users.id),
    name: text('name').notNull(),
    staffRole: text('staff_role', { enum: staffRoleEnum }).notNull(),
    phone: text('phone').notNull(),
    email: text('email'),
    employmentType: text('employment_type', { enum: employmentTypeEnum }).notNull(),
    joinedOn: text('joined_on').notNull(),
    baseSalaryIdr: integer('base_salary_idr').notNull().default(0),
    allowanceIdr: integer('allowance_idr').notNull().default(0),
    currentShiftLabel: text('current_shift_label'),
    ratingScore: real('rating_score').notNull().default(5.0),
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
    staffOrgOutletIdx: index('staff_org_outlet_idx').on(t.organizationId, t.outletId),
    staffOrgUserIdx: index('staff_org_user_idx').on(t.organizationId, t.userId),
  })
);

export const cashShifts = sqliteTable(
  'cash_shifts',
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
    staffId: text('staff_id')
      .notNull()
      .references(() => staff.id),
    openedByUserId: text('opened_by_user_id')
      .notNull()
      .references(() => users.id),
    shiftName: text('shift_name', { enum: shiftNameEnum }).notNull(),
    startingCashIdr: integer('starting_cash_idr').notNull(),
    cashSalesIdr: integer('cash_sales_idr').notNull().default(0),
    qrisSalesIdr: integer('qris_sales_idr').notNull().default(0),
    actualPhysicalCashIdr: integer('actual_physical_cash_idr'),
    differenceIdr: integer('difference_idr'),
    notes: text('notes'),
    status: text('status', { enum: shiftStatusEnum }).notNull().default('open'),
    openedAt: integer('opened_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    closedAt: integer('closed_at', { mode: 'timestamp_ms' }),
  },
  (t) => ({
    cashShiftsOutletOpenIdx: index('cash_shifts_outlet_open_idx').on(t.outletId, t.status),
  })
);

export const payrollStubs = sqliteTable(
  'payroll_stubs',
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
    staffId: text('staff_id')
      .notNull()
      .references(() => staff.id),
    periodStart: text('period_start').notNull(),
    periodEnd: text('period_end').notNull(),
    baseSalaryIdr: integer('base_salary_idr').notNull(),
    bonusIdr: integer('bonus_idr').notNull().default(0),
    deductionsIdr: integer('deductions_idr').notNull().default(0),
    totalNetIdr: integer('total_net_idr').notNull(),
    notes: text('notes'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
  },
  (t) => ({
    payrollStubsOrgIdx: index('payroll_stubs_org_idx').on(t.organizationId, t.outletId),
  })
);
