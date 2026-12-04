-- Money in invoices, invoice_items, quotes and agent_settlements moves from
-- REAL major units to INTEGER cents (columns renamed *_cents so no code can
-- read the old unit by accident). Each rebuilt table converts its values with
-- ROUND(x * 100); the 1e-6 nudge keeps values like 1.005 (stored as
-- 1.00499999...) rounding half away from zero, like roundMoney().
-- The view over invoice_items is dropped first, because SQLite refuses to
-- rename a rebuilt table while a view still points at the dropped original.
DROP VIEW IF EXISTS `shipment_financial_summary`;--> statement-breakpoint
ALTER TABLE `quotes` RENAME COLUMN `buy_rate_total` TO `buy_rate_total_cents`;--> statement-breakpoint
ALTER TABLE `quotes` RENAME COLUMN `sell_margin` TO `sell_margin_cents`;--> statement-breakpoint
ALTER TABLE `quotes` RENAME COLUMN `sell_rate_total` TO `sell_rate_total_cents`;--> statement-breakpoint
ALTER TABLE `agent_settlements` RENAME COLUMN `net_balance` TO `net_balance_cents`;--> statement-breakpoint
ALTER TABLE `invoice_items` RENAME COLUMN `unit_price` TO `unit_price_cents`;--> statement-breakpoint
ALTER TABLE `invoice_items` RENAME COLUMN `total` TO `total_cents`;--> statement-breakpoint
ALTER TABLE `invoices` RENAME COLUMN `amount` TO `amount_cents`;--> statement-breakpoint
ALTER TABLE `invoices` RENAME COLUMN `tax_amount` TO `tax_amount_cents`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_quotes` (
	`id` text PRIMARY KEY,
	`quote_number` text NOT NULL,
	`customer_id` text NOT NULL,
	`origin_location_id` text,
	`destination_location_id` text,
	`equipment` text NOT NULL,
	`buy_rate_total_cents` integer NOT NULL,
	`sell_margin_cents` integer NOT NULL,
	`sell_rate_total_cents` integer NOT NULL,
	`status` text DEFAULT 'DRAFT' NOT NULL,
	`valid_to` integer NOT NULL,
	`created_by` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `quotes_customer_id_companies_id_fk` FOREIGN KEY (`customer_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `quotes_origin_location_id_locations_id_fk` FOREIGN KEY (`origin_location_id`) REFERENCES `locations`(`id`),
	CONSTRAINT `quotes_destination_location_id_locations_id_fk` FOREIGN KEY (`destination_location_id`) REFERENCES `locations`(`id`),
	CONSTRAINT `quotes_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT "quotes_sell_amount_check" CHECK("sell_rate_total_cents" >= 0),
	CONSTRAINT "quotes_buy_amount_check" CHECK("buy_rate_total_cents" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_quotes`(`id`, `quote_number`, `customer_id`, `origin_location_id`, `destination_location_id`, `equipment`, `buy_rate_total_cents`, `sell_margin_cents`, `sell_rate_total_cents`, `status`, `valid_to`, `created_by`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags`) SELECT `id`, `quote_number`, `customer_id`, `origin_location_id`, `destination_location_id`, `equipment`, CAST(ROUND(`buy_rate_total_cents` * 100 + (CASE WHEN `buy_rate_total_cents` < 0 THEN -1e-6 ELSE 1e-6 END)) AS INTEGER), CAST(ROUND(`sell_margin_cents` * 100 + (CASE WHEN `sell_margin_cents` < 0 THEN -1e-6 ELSE 1e-6 END)) AS INTEGER), CAST(ROUND(`sell_rate_total_cents` * 100 + (CASE WHEN `sell_rate_total_cents` < 0 THEN -1e-6 ELSE 1e-6 END)) AS INTEGER), `status`, `valid_to`, `created_by`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags` FROM `quotes`;--> statement-breakpoint
DROP TABLE `quotes`;--> statement-breakpoint
ALTER TABLE `__new_quotes` RENAME TO `quotes`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_agent_settlements` (
	`id` text PRIMARY KEY,
	`statement_number` text NOT NULL UNIQUE,
	`agent_id` text NOT NULL,
	`period_start` integer NOT NULL,
	`period_end` integer NOT NULL,
	`net_balance_cents` integer NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`status` text DEFAULT 'Pending' NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `agent_settlements_agent_id_companies_id_fk` FOREIGN KEY (`agent_id`) REFERENCES `companies`(`id`)
);
--> statement-breakpoint
INSERT INTO `__new_agent_settlements`(`id`, `statement_number`, `agent_id`, `period_start`, `period_end`, `net_balance_cents`, `currency`, `status`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags`) SELECT `id`, `statement_number`, `agent_id`, `period_start`, `period_end`, CAST(ROUND(`net_balance_cents` * 100 + (CASE WHEN `net_balance_cents` < 0 THEN -1e-6 ELSE 1e-6 END)) AS INTEGER), `currency`, `status`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags` FROM `agent_settlements`;--> statement-breakpoint
DROP TABLE `agent_settlements`;--> statement-breakpoint
ALTER TABLE `__new_agent_settlements` RENAME TO `agent_settlements`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_invoice_items` (
	`id` text PRIMARY KEY,
	`invoice_id` text NOT NULL,
	`description` text NOT NULL,
	`quantity` real NOT NULL,
	`unit_price_cents` integer NOT NULL,
	`total_cents` integer NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `invoice_items_invoice_id_invoices_id_fk` FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`),
	CONSTRAINT "invoice_items_qty_check" CHECK("quantity" > 0),
	CONSTRAINT "invoice_items_price_check" CHECK("unit_price_cents" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_invoice_items`(`id`, `invoice_id`, `description`, `quantity`, `unit_price_cents`, `total_cents`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags`) SELECT `id`, `invoice_id`, `description`, `quantity`, CAST(ROUND(`unit_price_cents` * 100 + (CASE WHEN `unit_price_cents` < 0 THEN -1e-6 ELSE 1e-6 END)) AS INTEGER), CAST(ROUND(`total_cents` * 100 + (CASE WHEN `total_cents` < 0 THEN -1e-6 ELSE 1e-6 END)) AS INTEGER), `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags` FROM `invoice_items`;--> statement-breakpoint
DROP TABLE `invoice_items`;--> statement-breakpoint
ALTER TABLE `__new_invoice_items` RENAME TO `invoice_items`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_invoices` (
	`id` text PRIMARY KEY,
	`invoiceNumber` text NOT NULL UNIQUE,
	`type` text DEFAULT 'AR' NOT NULL,
	`shipment_id` text,
	`company_id` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`tax_amount_cents` integer DEFAULT 0,
	`tax_rate` real DEFAULT 0,
	`currency` text NOT NULL,
	`status` text NOT NULL,
	`due_date` integer,
	`paid_date` integer,
	`created_by` text,
	`updated_by` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `invoices_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`),
	CONSTRAINT `invoices_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `invoices_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`),
	CONSTRAINT `invoices_updated_by_users_id_fk` FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`),
	CONSTRAINT "invoices_amount_check" CHECK("amount_cents" >= 0),
	CONSTRAINT "invoices_tax_check" CHECK("tax_amount_cents" >= 0)
);
--> statement-breakpoint
INSERT INTO `__new_invoices`(`id`, `invoiceNumber`, `type`, `shipment_id`, `company_id`, `amount_cents`, `tax_amount_cents`, `tax_rate`, `currency`, `status`, `due_date`, `paid_date`, `created_by`, `updated_by`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags`) SELECT `id`, `invoiceNumber`, `type`, `shipment_id`, `company_id`, CAST(ROUND(`amount_cents` * 100 + (CASE WHEN `amount_cents` < 0 THEN -1e-6 ELSE 1e-6 END)) AS INTEGER), CAST(ROUND(`tax_amount_cents` * 100 + (CASE WHEN `tax_amount_cents` < 0 THEN -1e-6 ELSE 1e-6 END)) AS INTEGER), `tax_rate`, `currency`, `status`, `due_date`, `paid_date`, `created_by`, `updated_by`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags` FROM `invoices`;--> statement-breakpoint
DROP TABLE `invoices`;--> statement-breakpoint
ALTER TABLE `__new_invoices` RENAME TO `invoices`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `idx_invoices_type_created_at` ON `invoices` (`type`,`created_at`);--> statement-breakpoint
CREATE VIEW `shipment_financial_summary` AS select "shipments"."id", "shipments"."vessel_name", SUM("invoice_items"."total_cents") as "total_invoiced_cents", COUNT(DISTINCT "invoices"."id") as "invoice_count" from "shipments" left join "invoices" on "invoices"."shipment_id" = "shipments"."id" left join "invoice_items" on "invoice_items"."invoice_id" = "invoices"."id" group by "shipments"."id";--> statement-breakpoint
-- Rebuilding invoices drops the invoice-number trigger that db:seed installs;
-- put it back so seeded databases keep numbering invoices without a number.
CREATE TRIGGER IF NOT EXISTS trg_auto_invoice_sequence
AFTER INSERT ON invoices
WHEN NEW.invoiceNumber IS NULL OR NEW.invoiceNumber = ''
BEGIN
  INSERT INTO system_sequences (name, current_value, prefix)
  VALUES ('invoice_seq', 1, 'INV-')
  ON CONFLICT(name) DO UPDATE SET current_value = current_value + 1;
  UPDATE invoices
  SET invoiceNumber = (SELECT prefix || printf('%06d', current_value) FROM system_sequences WHERE name = 'invoice_seq')
  WHERE id = NEW.id;
END;
