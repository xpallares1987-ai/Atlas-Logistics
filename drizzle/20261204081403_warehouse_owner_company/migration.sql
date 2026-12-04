-- Warehouse stock and fulfillment orders get an owner company (company_id),
-- the tenant key of ADR 0076, so their routes can be scoped to the caller.
-- SQLite cannot add a NOT NULL column to a table that may hold rows, so both
-- tables are rebuilt. Existing rows are backfilled from the free-text customer
-- name when it matches a company name exactly (case and surrounding spaces
-- ignored); anything else is the operator company's own stock (`c-1`, the
-- default ATLAS_OPERATOR_COMPANY_ID), so no customer gains rows by this change.
-- The occupancy view is dropped first, because SQLite refuses to rename a
-- rebuilt table while a view still points at the dropped original.
DROP VIEW IF EXISTS `warehouse_occupancy`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_warehouse_inventory` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`location_id` text NOT NULL,
	`ownership` text DEFAULT 'INTERNAL' NOT NULL,
	`customer` text,
	`buyer` text,
	`product_code` text,
	`item_description` text NOT NULL,
	`quantity` integer NOT NULL,
	`weight` real,
	`volume` real,
	`zone` text DEFAULT 'DRY' NOT NULL,
	`metadata` text,
	`status` text DEFAULT 'IN_STOCK' NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`tags` text,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`location_id`) REFERENCES `locations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_warehouse_inventory` (`id`, `company_id`, `location_id`, `ownership`, `customer`, `buyer`, `product_code`, `item_description`, `quantity`, `weight`, `volume`, `zone`, `metadata`, `status`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `tags`)
SELECT `id`, COALESCE((SELECT `c`.`id` FROM `companies` `c` WHERE lower(trim(`c`.`name`)) = lower(trim(`warehouse_inventory`.`customer`)) ORDER BY `c`.`id` LIMIT 1), 'c-1'), `location_id`, `ownership`, `customer`, `buyer`, `product_code`, `item_description`, `quantity`, `weight`, `volume`, `zone`, `metadata`, `status`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `tags` FROM `warehouse_inventory`;
--> statement-breakpoint
DROP TABLE `warehouse_inventory`;--> statement-breakpoint
ALTER TABLE `__new_warehouse_inventory` RENAME TO `warehouse_inventory`;--> statement-breakpoint
CREATE TABLE `__new_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`customer_name` text NOT NULL,
	`status` text DEFAULT 'PENDING' NOT NULL,
	`total_amount` real,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_orders` (`id`, `company_id`, `customer_name`, `status`, `total_amount`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags`)
SELECT `id`, COALESCE((SELECT `c`.`id` FROM `companies` `c` WHERE lower(trim(`c`.`name`)) = lower(trim(`orders`.`customer_name`)) ORDER BY `c`.`id` LIMIT 1), 'c-1'), `customer_name`, `status`, `total_amount`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags` FROM `orders`;
--> statement-breakpoint
DROP TABLE `orders`;--> statement-breakpoint
ALTER TABLE `__new_orders` RENAME TO `orders`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `idx_warehouse_inventory_company` ON `warehouse_inventory` (`company_id`);--> statement-breakpoint
CREATE INDEX `idx_orders_company` ON `orders` (`company_id`);--> statement-breakpoint
CREATE VIEW `warehouse_occupancy` AS select "locations"."id", "locations"."name", SUM("warehouse_inventory"."quantity") as "total_items", SUM("warehouse_inventory"."weight") as "total_weight", SUM("warehouse_inventory"."volume") as "total_volume" from "locations" left join "warehouse_inventory" on "warehouse_inventory"."location_id" = "locations"."id" where "locations"."type" = 'WAREHOUSE' group by "locations"."id";
