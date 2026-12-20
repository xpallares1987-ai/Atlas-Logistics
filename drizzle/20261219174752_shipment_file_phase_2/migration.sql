CREATE TABLE `file_milestone_corrections` (
	`id` text PRIMARY KEY,
	`milestone_id` text NOT NULL,
	`file_id` text NOT NULL,
	`field` text NOT NULL,
	`previous_at` integer,
	`new_at` integer,
	`previous_source` text,
	`previous_trust_rank` integer,
	`new_source` text NOT NULL,
	`new_trust_rank` integer NOT NULL,
	`reason` text,
	`user_id` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_file_milestone_corrections_milestone_id_file_milestones_id_fk` FOREIGN KEY (`milestone_id`) REFERENCES `file_milestones`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_file_milestone_corrections_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `file_phase_segments` ADD `purchase_arranges` text;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_shipment_files` (
	`id` text PRIMARY KEY,
	`company_id` text NOT NULL,
	`file_number` text NOT NULL,
	`title` text,
	`user_role` text NOT NULL,
	`acting_for` text,
	`seller_address_id` text,
	`buyer_address_id` text,
	`primary_mode` text NOT NULL,
	`incoterm_rule` text,
	`incoterm_version` text DEFAULT '2020' NOT NULL,
	`incoterm_named_place` text,
	`named_place_address_id` text,
	`origin_address_id` text,
	`destination_address_id` text,
	`fca_onboard_bl_requested` integer DEFAULT false NOT NULL,
	`named_place_is_seller_premises` integer,
	`purchase_incoterm_rule` text,
	`purchase_incoterm_version` text,
	`purchase_incoterm_named_place` text,
	`purchase_named_place_is_seller_premises` integer,
	`ops_status` text DEFAULT 'DRAFT' NOT NULL,
	`financial_status` text DEFAULT 'OPEN' NOT NULL,
	`cancelled_at` integer,
	`incoterm_delivered_at` integer,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_shipment_files_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `fk_shipment_files_seller_address_id_addresses_id_fk` FOREIGN KEY (`seller_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_shipment_files_buyer_address_id_addresses_id_fk` FOREIGN KEY (`buyer_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_shipment_files_named_place_address_id_addresses_id_fk` FOREIGN KEY (`named_place_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_shipment_files_origin_address_id_addresses_id_fk` FOREIGN KEY (`origin_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_shipment_files_destination_address_id_addresses_id_fk` FOREIGN KEY (`destination_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT "shipment_files_purchase_incoterm_trader_only" CHECK(user_role = 'TRADER' OR (purchase_incoterm_rule IS NULL AND purchase_incoterm_version IS NULL AND purchase_incoterm_named_place IS NULL AND purchase_named_place_is_seller_premises IS NULL))
);
--> statement-breakpoint
INSERT INTO `__new_shipment_files`(`id`, `company_id`, `file_number`, `title`, `user_role`, `acting_for`, `seller_address_id`, `buyer_address_id`, `primary_mode`, `incoterm_rule`, `incoterm_version`, `incoterm_named_place`, `named_place_address_id`, `origin_address_id`, `destination_address_id`, `fca_onboard_bl_requested`, `named_place_is_seller_premises`, `ops_status`, `financial_status`, `cancelled_at`, `incoterm_delivered_at`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags`) SELECT `id`, `company_id`, `file_number`, `title`, `user_role`, `acting_for`, `seller_address_id`, `buyer_address_id`, `primary_mode`, `incoterm_rule`, `incoterm_version`, `incoterm_named_place`, `named_place_address_id`, `origin_address_id`, `destination_address_id`, `fca_onboard_bl_requested`, `named_place_is_seller_premises`, `ops_status`, `financial_status`, `cancelled_at`, `incoterm_delivered_at`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags` FROM `shipment_files`;--> statement-breakpoint
DROP TABLE `shipment_files`;--> statement-breakpoint
ALTER TABLE `__new_shipment_files` RENAME TO `shipment_files`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_shipment_files_company_file_number` ON `shipment_files` (`company_id`,`file_number`);--> statement-breakpoint
CREATE INDEX `idx_shipment_files_company_ops_status` ON `shipment_files` (`company_id`,`ops_status`);--> statement-breakpoint
CREATE INDEX `file_milestone_corrections_milestone_created_idx` ON `file_milestone_corrections` (`milestone_id`,`created_at`);