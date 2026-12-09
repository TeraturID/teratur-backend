export const userStatusEnum = ['pending', 'active', 'disabled'] as const;
export const planCodeEnum = ['free_trial', 'starter', 'growth', 'pro', 'business'] as const;
export const subscriptionStatusEnum = ['trialing', 'active', 'expired'] as const;
export const registerBusinessTypeEnum = ['restaurant', 'retail', 'service'] as const;
export const outletBusinessTypeEnum = [
  'coffee_bakery',
  'restaurant',
  'warung',
  'retail',
  'catering',
  'food_manufacture',
] as const;
export const orgRoleEnum = ['owner', 'admin', 'staff'] as const;
export const staffRoleEnum = [
  'store_manager',
  'head_barista',
  'barista',
  'cashier',
  'cook',
  'helper',
] as const;
export const employmentTypeEnum = ['full_time', 'part_time', 'contract'] as const;
export const ingredientCategoryEnum = [
  'dairy',
  'coffee_bean',
  'syrup',
  'packaging',
  'flavor_powder',
  'other',
] as const;
export const productKindEnum = ['made_to_order', 'finished_good', 'pre_order'] as const;
export const stockItemTypeEnum = ['ingredient', 'finished_good'] as const;
export const movementTypeEnum = [
  'purchase_in',
  'adjustment_in',
  'adjustment_out',
  'sale_out',
  'sale_void_in',
  'transfer_out',
  'transfer_in',
  'opname',
  'waste_out',
] as const;
export const transferStatusEnum = ['in_transit', 'completed', 'cancelled'] as const;
export const opnameStatusEnum = ['pending_review', 'approved', 'rejected'] as const;
export const wasteReasonEnum = ['expired', 'damaged', 'trial_fail', 'lost'] as const;
export const orderTypeEnum = ['dine_in', 'takeaway', 'delivery'] as const;
export const paymentMethodEnum = ['qris', 'cash', 'debit', 'bank_transfer'] as const;
export const saleStatusEnum = ['paid', 'pending', 'cancelled'] as const;
export const expenseCategoryEnum = [
  'raw_material',
  'packaging',
  'operational',
  'salary',
  'utilities',
  'equipment',
  'transport',
  'other',
] as const;
export const payStatusEnum = ['paid', 'unpaid', 'credit'] as const;
export const shiftNameEnum = ['morning', 'evening'] as const;
export const shiftStatusEnum = ['open', 'balanced', 'variance'] as const;
export const uomEnum = [
  'ml',
  'gram',
  'kg',
  'pcs',
  'liter',
  'botol',
  'karton',
  'pouch',
  'pack',
  'orang',
  'bulan',
] as const;
export const recipeComponentTypeEnum = ['ingredient', 'product'] as const;
export const otpPurposeEnum = ['register', 'email_change'] as const;

export type PlanCode = (typeof planCodeEnum)[number];
export type StaffRole = (typeof staffRoleEnum)[number];
