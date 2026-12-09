CREATE TABLE `email_otps` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`user_id` text,
	`purpose` text NOT NULL,
	`code_hash` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 5 NOT NULL,
	`locked_until` integer,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`last_sent_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `notification_preferences` (
	`user_id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`low_stock` integer DEFAULT true NOT NULL,
	`daily_report` integer DEFAULT true NOT NULL,
	`new_transaction` integer DEFAULT false NOT NULL,
	`unpaid_reminder` integer DEFAULT true NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `organization_members` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`org_role` text NOT NULL,
	`default_outlet_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`country` text DEFAULT 'Indonesia' NOT NULL,
	`province` text NOT NULL,
	`city` text NOT NULL,
	`register_business_type` text NOT NULL,
	`accepted_terms_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `outlets` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`business_type` text DEFAULT 'coffee_bakery' NOT NULL,
	`address` text,
	`city` text,
	`phone` text,
	`is_active` integer DEFAULT true NOT NULL,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `password_reset_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `refresh_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`organization_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`user_agent` text,
	`ip` text,
	`last_used_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `registrations` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`onboarding_token_hash` text,
	`onboarding_expires_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `subscriptions` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`plan_code` text NOT NULL,
	`status` text NOT NULL,
	`trial_ends_at` integer,
	`current_period_end` integer,
	`outlet_limit` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`full_name` text NOT NULL,
	`email` text NOT NULL,
	`phone` text NOT NULL,
	`password_hash` text NOT NULL,
	`avatar_url` text,
	`job_title` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`email_verified_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `warehouses` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`name` text NOT NULL,
	`code` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ingredients` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sku` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`uom` text NOT NULL,
	`purchase_price_idr` integer NOT NULL,
	`last_purchase_unit_cost` real,
	`min_stock` real DEFAULT 0 NOT NULL,
	`lead_time_days` integer DEFAULT 3 NOT NULL,
	`supplier_id` text,
	`supplier_name` text,
	`is_active` integer DEFAULT true NOT NULL,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `products` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sku` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`selling_price_idr` integer NOT NULL,
	`kind` text DEFAULT 'made_to_order' NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `recipe_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`product_id` text NOT NULL,
	`component_type` text NOT NULL,
	`component_id` text NOT NULL,
	`qty` real NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`name` text NOT NULL,
	`phone` text,
	`email` text,
	`notes` text,
	`is_active` integer DEFAULT true NOT NULL,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `inventory_balances` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`item_type` text NOT NULL,
	`item_id` text NOT NULL,
	`qty_on_hand` real DEFAULT 0 NOT NULL,
	`qty_reserved` real DEFAULT 0 NOT NULL,
	`avg_unit_cost` real DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`item_type` text NOT NULL,
	`item_id` text NOT NULL,
	`type` text NOT NULL,
	`qty` real NOT NULL,
	`unit_cost` real NOT NULL,
	`amount_idr` integer NOT NULL,
	`ref_type` text NOT NULL,
	`ref_id` text NOT NULL,
	`notes` text,
	`actor_user_id` text NOT NULL,
	`occurred_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `stock_opnames` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`item_type` text NOT NULL,
	`item_id` text NOT NULL,
	`system_qty` real NOT NULL,
	`physical_qty` real NOT NULL,
	`variance_qty` real NOT NULL,
	`uom` text NOT NULL,
	`notes` text,
	`status` text DEFAULT 'pending_review' NOT NULL,
	`actor_user_id` text NOT NULL,
	`approved_by_user_id` text,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`approved_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `stock_transfer_lines` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`transfer_id` text NOT NULL,
	`item_type` text NOT NULL,
	`item_id` text NOT NULL,
	`qty` real NOT NULL,
	`uom` text NOT NULL,
	`unit_cost` real NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`transfer_id`) REFERENCES `stock_transfers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `stock_transfers` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`no_transfer` text NOT NULL,
	`from_warehouse_id` text NOT NULL,
	`to_warehouse_id` text NOT NULL,
	`status` text DEFAULT 'in_transit' NOT NULL,
	`actor_user_id` text NOT NULL,
	`notes` text,
	`created_at` integer NOT NULL,
	`completed_at` integer,
	`cancelled_at` integer,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`from_warehouse_id`) REFERENCES `warehouses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`to_warehouse_id`) REFERENCES `warehouses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `waste_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`item_type` text NOT NULL,
	`item_id` text NOT NULL,
	`qty` real NOT NULL,
	`uom` text NOT NULL,
	`reason` text NOT NULL,
	`loss_idr` integer NOT NULL,
	`actor_user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `cash_shifts` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`staff_id` text NOT NULL,
	`opened_by_user_id` text NOT NULL,
	`shift_name` text NOT NULL,
	`starting_cash_idr` integer NOT NULL,
	`cash_sales_idr` integer DEFAULT 0 NOT NULL,
	`qris_sales_idr` integer DEFAULT 0 NOT NULL,
	`actual_physical_cash_idr` integer,
	`difference_idr` integer,
	`notes` text,
	`status` text DEFAULT 'open' NOT NULL,
	`opened_at` integer NOT NULL,
	`closed_at` integer,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`opened_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `payroll_stubs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`staff_id` text NOT NULL,
	`period_start` text NOT NULL,
	`period_end` text NOT NULL,
	`base_salary_idr` integer NOT NULL,
	`bonus_idr` integer DEFAULT 0 NOT NULL,
	`deductions_idr` integer DEFAULT 0 NOT NULL,
	`total_net_idr` integer NOT NULL,
	`notes` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `staff` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`user_id` text,
	`name` text NOT NULL,
	`staff_role` text NOT NULL,
	`phone` text NOT NULL,
	`email` text,
	`employment_type` text NOT NULL,
	`joined_on` text NOT NULL,
	`base_salary_idr` integer DEFAULT 0 NOT NULL,
	`allowance_idr` integer DEFAULT 0 NOT NULL,
	`current_shift_label` text,
	`rating_score` real DEFAULT 5 NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`deleted_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sale_items` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`sale_id` text NOT NULL,
	`product_id` text NOT NULL,
	`name_snapshot` text NOT NULL,
	`qty` real NOT NULL,
	`unit_price_idr` integer NOT NULL,
	`line_total_idr` integer NOT NULL,
	`unit_cogs_idr` integer DEFAULT 0 NOT NULL,
	`line_cogs_idr` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sale_id`) REFERENCES `sales`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `sales` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`warehouse_id` text NOT NULL,
	`no_nota` text NOT NULL,
	`sold_at` integer NOT NULL,
	`cashier_user_id` text NOT NULL,
	`cashier_staff_id` text,
	`cash_shift_id` text,
	`order_type` text NOT NULL,
	`payment_method` text NOT NULL,
	`customer_name` text,
	`subtotal_idr` integer NOT NULL,
	`discount_idr` integer DEFAULT 0 NOT NULL,
	`tax_idr` integer DEFAULT 0 NOT NULL,
	`total_idr` integer NOT NULL,
	`cogs_idr` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'paid' NOT NULL,
	`cancelled_at` integer,
	`cancelled_by_user_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cashier_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cashier_staff_id`) REFERENCES `staff`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cash_shift_id`) REFERENCES `cash_shifts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`cancelled_by_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`date` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`qty` real NOT NULL,
	`uom` text NOT NULL,
	`unit_price_idr` integer NOT NULL,
	`total_idr` integer NOT NULL,
	`supplier_id` text,
	`supplier_name` text,
	`payment_method` text NOT NULL,
	`pay_status` text NOT NULL,
	`notes` text,
	`counted_in_cogs` integer DEFAULT false NOT NULL,
	`input_method` text DEFAULT 'MANUAL' NOT NULL,
	`receipt_image_url` text,
	`receipt_confidence` real,
	`receipt_number` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`outlet_id`) REFERENCES `outlets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ai_conversations` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `ai_messages` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`conversation_id` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	`suggestions` text,
	`client_message_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`organization_id`) REFERENCES `organizations`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conversation_id`) REFERENCES `ai_conversations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`actor_user_id` text,
	`action` text NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text,
	`metadata` text,
	`ip` text,
	`request_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `daily_metrics` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`outlet_id` text NOT NULL,
	`date` text NOT NULL,
	`omset_net_idr` integer DEFAULT 0 NOT NULL,
	`omset_gross_idr` integer DEFAULT 0 NOT NULL,
	`cogs_idr` integer DEFAULT 0 NOT NULL,
	`opex_idr` integer DEFAULT 0 NOT NULL,
	`waste_idr` integer DEFAULT 0 NOT NULL,
	`trx_count` integer DEFAULT 0 NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `document_counters` (
	`organization_id` text NOT NULL,
	`outlet_id` text,
	`kind` text NOT NULL,
	`yyyymmdd` text NOT NULL,
	`last_value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `export_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`type` text NOT NULL,
	`status` text NOT NULL,
	`params` text NOT NULL,
	`file_path` text,
	`error` text,
	`created_at` integer NOT NULL,
	`finished_at` integer
);
--> statement-breakpoint
CREATE TABLE `idempotency_keys` (
	`id` text PRIMARY KEY NOT NULL,
	`organization_id` text NOT NULL,
	`user_id` text NOT NULL,
	`method` text NOT NULL,
	`path` text NOT NULL,
	`key` text NOT NULL,
	`request_hash` text NOT NULL,
	`response_status` integer NOT NULL,
	`response_body` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `email_otps_email_purpose_idx` ON `email_otps` (`email`,`purpose`);--> statement-breakpoint
CREATE UNIQUE INDEX `org_members_org_user_uidx` ON `organization_members` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `org_members_user_idx` ON `organization_members` (`user_id`);--> statement-breakpoint
CREATE INDEX `outlets_org_idx` ON `outlets` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `password_reset_hash_uidx` ON `password_reset_tokens` (`token_hash`);--> statement-breakpoint
CREATE UNIQUE INDEX `refresh_tokens_hash_uidx` ON `refresh_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `refresh_tokens_user_idx` ON `refresh_tokens` (`user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `subscriptions_org_uidx` ON `subscriptions` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_uidx` ON `users` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `warehouses_org_outlet_code_uidx` ON `warehouses` (`organization_id`,`outlet_id`,`code`);--> statement-breakpoint
CREATE INDEX `warehouses_outlet_idx` ON `warehouses` (`outlet_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ingredients_org_sku_uidx` ON `ingredients` (`organization_id`,`sku`);--> statement-breakpoint
CREATE INDEX `ingredients_org_name_idx` ON `ingredients` (`organization_id`,`name`);--> statement-breakpoint
CREATE UNIQUE INDEX `products_org_sku_uidx` ON `products` (`organization_id`,`sku`);--> statement-breakpoint
CREATE INDEX `recipe_lines_product_idx` ON `recipe_lines` (`product_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `recipe_lines_product_component_uidx` ON `recipe_lines` (`product_id`,`component_type`,`component_id`);--> statement-breakpoint
CREATE INDEX `suppliers_org_idx` ON `suppliers` (`organization_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `inv_bal_wh_item_uidx` ON `inventory_balances` (`warehouse_id`,`item_type`,`item_id`);--> statement-breakpoint
CREATE INDEX `inv_bal_org_outlet_idx` ON `inventory_balances` (`organization_id`,`outlet_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_org_time_idx` ON `stock_movements` (`organization_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `stock_movements_item_time_idx` ON `stock_movements` (`organization_id`,`item_type`,`item_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `stock_movements_ref_idx` ON `stock_movements` (`ref_type`,`ref_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_wh_idx` ON `stock_movements` (`warehouse_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `stock_opnames_org_idx` ON `stock_opnames` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `stock_transfers_org_no_uidx` ON `stock_transfers` (`organization_id`,`no_transfer`);--> statement-breakpoint
CREATE INDEX `stock_transfers_org_idx` ON `stock_transfers` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `waste_logs_org_time_idx` ON `waste_logs` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `cash_shifts_outlet_open_idx` ON `cash_shifts` (`outlet_id`,`status`);--> statement-breakpoint
CREATE INDEX `payroll_stubs_org_idx` ON `payroll_stubs` (`organization_id`,`outlet_id`);--> statement-breakpoint
CREATE INDEX `staff_org_outlet_idx` ON `staff` (`organization_id`,`outlet_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `sales_org_outlet_nota_uidx` ON `sales` (`organization_id`,`outlet_id`,`no_nota`);--> statement-breakpoint
CREATE INDEX `sales_outlet_sold_at_idx` ON `sales` (`outlet_id`,`sold_at`);--> statement-breakpoint
CREATE INDEX `sales_org_sold_at_idx` ON `sales` (`organization_id`,`sold_at`);--> statement-breakpoint
CREATE INDEX `expenses_outlet_date_idx` ON `expenses` (`outlet_id`,`date`);--> statement-breakpoint
CREATE INDEX `expenses_org_date_idx` ON `expenses` (`organization_id`,`date`);--> statement-breakpoint
CREATE INDEX `audit_logs_org_time_idx` ON `audit_logs` (`organization_id`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `daily_metrics_outlet_date_uidx` ON `daily_metrics` (`outlet_id`,`date`);--> statement-breakpoint
CREATE INDEX `daily_metrics_org_date_idx` ON `daily_metrics` (`organization_id`,`date`);--> statement-breakpoint
CREATE UNIQUE INDEX `doc_counters_uidx` ON `document_counters` (`organization_id`,`outlet_id`,`kind`,`yyyymmdd`);--> statement-breakpoint
CREATE UNIQUE INDEX `idempotency_scope_uidx` ON `idempotency_keys` (`organization_id`,`user_id`,`method`,`path`,`key`);