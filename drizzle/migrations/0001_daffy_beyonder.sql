CREATE INDEX `products_org_name_idx` ON `products` (`organization_id`,`name`);--> statement-breakpoint
CREATE INDEX `inv_bal_org_outlet_item_idx` ON `inventory_balances` (`organization_id`,`outlet_id`,`item_type`,`item_id`);--> statement-breakpoint
CREATE INDEX `stock_movements_org_type_time_idx` ON `stock_movements` (`organization_id`,`item_type`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `stock_movements_org_outlet_type_time_idx` ON `stock_movements` (`organization_id`,`outlet_id`,`item_type`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `stock_opnames_org_outlet_time_idx` ON `stock_opnames` (`organization_id`,`outlet_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `stock_transfer_lines_transfer_idx` ON `stock_transfer_lines` (`transfer_id`);--> statement-breakpoint
CREATE INDEX `staff_org_user_idx` ON `staff` (`organization_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `sale_items_sale_idx` ON `sale_items` (`sale_id`);--> statement-breakpoint
CREATE INDEX `sales_org_cashier_idx` ON `sales` (`organization_id`,`cashier_staff_id`);--> statement-breakpoint
CREATE INDEX `ai_messages_org_role_time_idx` ON `ai_messages` (`organization_id`,`role`,`created_at`);--> statement-breakpoint
CREATE INDEX `ai_messages_conv_time_idx` ON `ai_messages` (`conversation_id`,`created_at`);