PRAGMA foreign_keys = OFF;

-- 1. Tabel log, AI, idempotency, dan metrik
DROP TABLE IF EXISTS `idempotency_keys`;
DROP TABLE IF EXISTS `export_jobs`;
DROP TABLE IF EXISTS `document_counters`;
DROP TABLE IF EXISTS `daily_metrics`;
DROP TABLE IF EXISTS `audit_logs`;
DROP TABLE IF EXISTS `ai_messages`;
DROP TABLE IF EXISTS `ai_conversations`;

-- 2. Tabel transaksi penjualan, pengeluaran, shift, dan payroll
DROP TABLE IF EXISTS `sale_items`;
DROP TABLE IF EXISTS `sales`;
DROP TABLE IF EXISTS `expenses`;
DROP TABLE IF EXISTS `payroll_stubs`;
DROP TABLE IF EXISTS `cash_shifts`;

-- 3. Tabel pergerakan dan saldo inventaris
DROP TABLE IF EXISTS `waste_logs`;
DROP TABLE IF EXISTS `stock_transfer_lines`;
DROP TABLE IF EXISTS `stock_transfers`;
DROP TABLE IF EXISTS `stock_opnames`;
DROP TABLE IF EXISTS `stock_movements`;
DROP TABLE IF EXISTS `inventory_balances`;

-- 4. Tabel produk, resep, bahan baku, dan supplier
DROP TABLE IF EXISTS `recipe_lines`;
DROP TABLE IF EXISTS `products`;
DROP TABLE IF EXISTS `ingredients`;
DROP TABLE IF EXISTS `suppliers`;

-- 5. Tabel autentikasi, registrasi, member, dan langganan
DROP TABLE IF EXISTS `email_otps`;
DROP TABLE IF EXISTS `password_reset_tokens`;
DROP TABLE IF EXISTS `refresh_tokens`;
DROP TABLE IF EXISTS `registrations`;
DROP TABLE IF EXISTS `notification_preferences`;
DROP TABLE IF EXISTS `organization_members`;
DROP TABLE IF EXISTS `subscriptions`;

-- 6. Tabel master (staff, gudang, outlet, organisasi, dan user)
DROP TABLE IF EXISTS `staff`;
DROP TABLE IF EXISTS `warehouses`;
DROP TABLE IF EXISTS `outlets`;
DROP TABLE IF EXISTS `organizations`;
DROP TABLE IF EXISTS `users`;

-- 7. Tabel tracker migrasi Drizzle / D1
DROP TABLE IF EXISTS `__drizzle_migrations`;
DROP TABLE IF EXISTS `d1_migrations`;

PRAGMA foreign_keys = ON;

