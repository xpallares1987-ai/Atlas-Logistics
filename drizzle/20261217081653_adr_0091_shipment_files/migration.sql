CREATE TABLE `file_links` (
	`id` text PRIMARY KEY,
	`file_id` text NOT NULL,
	`company_id` text NOT NULL,
	`link_role` text NOT NULL,
	`shipment_id` text,
	`purchase_order_id` text,
	`booking_id` text,
	`airway_bill_id` text,
	`road_consignment_id` text,
	`customs_clearance_id` text,
	`commercial_contract_id` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_file_links_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_file_links_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `fk_file_links_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_file_links_purchase_order_id_purchase_orders_id_fk` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_file_links_booking_id_bookings_id_fk` FOREIGN KEY (`booking_id`) REFERENCES `bookings`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_file_links_airway_bill_id_airway_bills_id_fk` FOREIGN KEY (`airway_bill_id`) REFERENCES `airway_bills`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_file_links_road_consignment_id_road_consignments_id_fk` FOREIGN KEY (`road_consignment_id`) REFERENCES `road_consignments`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_file_links_customs_clearance_id_customs_clearances_id_fk` FOREIGN KEY (`customs_clearance_id`) REFERENCES `customs_clearances`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_file_links_commercial_contract_id_commercial_contracts_id_fk` FOREIGN KEY (`commercial_contract_id`) REFERENCES `commercial_contracts`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "file_links_one_target" CHECK((link_role IN ('PRIMARY_SHIPMENT', 'HOUSE_SHIPMENT') AND shipment_id IS NOT NULL AND purchase_order_id IS NULL AND booking_id IS NULL AND airway_bill_id IS NULL AND road_consignment_id IS NULL AND customs_clearance_id IS NULL AND commercial_contract_id IS NULL) OR (link_role IN ('PURCHASE_ORDER') AND purchase_order_id IS NOT NULL AND shipment_id IS NULL AND booking_id IS NULL AND airway_bill_id IS NULL AND road_consignment_id IS NULL AND customs_clearance_id IS NULL AND commercial_contract_id IS NULL) OR (link_role IN ('BOOKING') AND booking_id IS NOT NULL AND shipment_id IS NULL AND purchase_order_id IS NULL AND airway_bill_id IS NULL AND road_consignment_id IS NULL AND customs_clearance_id IS NULL AND commercial_contract_id IS NULL) OR (link_role IN ('AIRWAY_BILL') AND airway_bill_id IS NOT NULL AND shipment_id IS NULL AND purchase_order_id IS NULL AND booking_id IS NULL AND road_consignment_id IS NULL AND customs_clearance_id IS NULL AND commercial_contract_id IS NULL) OR (link_role IN ('ROAD_CONSIGNMENT') AND road_consignment_id IS NOT NULL AND shipment_id IS NULL AND purchase_order_id IS NULL AND booking_id IS NULL AND airway_bill_id IS NULL AND customs_clearance_id IS NULL AND commercial_contract_id IS NULL) OR (link_role IN ('CUSTOMS_CLEARANCE') AND customs_clearance_id IS NOT NULL AND shipment_id IS NULL AND purchase_order_id IS NULL AND booking_id IS NULL AND airway_bill_id IS NULL AND road_consignment_id IS NULL AND commercial_contract_id IS NULL) OR (link_role IN ('COMMERCIAL_CONTRACT') AND commercial_contract_id IS NOT NULL AND shipment_id IS NULL AND purchase_order_id IS NULL AND booking_id IS NULL AND airway_bill_id IS NULL AND road_consignment_id IS NULL AND customs_clearance_id IS NULL))
);
--> statement-breakpoint
CREATE TABLE `file_milestone_estimates` (
	`id` text PRIMARY KEY,
	`milestone_id` text NOT NULL,
	`estimated_at` integer NOT NULL,
	`recorded_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`source` text NOT NULL,
	`source_code` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_file_milestone_estimates_milestone_id_file_milestones_id_fk` FOREIGN KEY (`milestone_id`) REFERENCES `file_milestones`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `file_milestones` (
	`id` text PRIMARY KEY,
	`file_id` text NOT NULL,
	`segment_id` text,
	`scope_type` text NOT NULL,
	`scope_ref_id` text DEFAULT '' NOT NULL,
	`code` text NOT NULL,
	`occurrence` integer DEFAULT 0 NOT NULL,
	`owner_side` text NOT NULL,
	`planned_at` integer,
	`estimated_at` integer,
	`actual_at` integer,
	`is_deadline` integer DEFAULT false NOT NULL,
	`source` text DEFAULT 'MANUAL' NOT NULL,
	`source_code` text,
	`source_trust_rank` integer DEFAULT 50 NOT NULL,
	`quantity` real,
	`quantity_unit` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_file_milestones_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_file_milestones_segment_id_file_phase_segments_id_fk` FOREIGN KEY (`segment_id`) REFERENCES `file_phase_segments`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `file_phase_segments` (
	`id` text PRIMARY KEY,
	`file_id` text NOT NULL,
	`segment_code` text NOT NULL,
	`sequence` integer NOT NULL,
	`arranges` text,
	`pays` text,
	`risk` text,
	`ownership` text,
	`in_service_scope` integer DEFAULT false NOT NULL,
	`override_arranges` text,
	`override_reason` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_file_phase_segments_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `shipment_files` (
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
	CONSTRAINT `fk_shipment_files_destination_address_id_addresses_id_fk` FOREIGN KEY (`destination_address_id`) REFERENCES `addresses`(`id`)
);
--> statement-breakpoint
ALTER TABLE `companies` ADD `default_file_role` text;--> statement-breakpoint
CREATE INDEX `idx_file_links_file` ON `file_links` (`file_id`);--> statement-breakpoint
CREATE INDEX `idx_file_links_company` ON `file_links` (`company_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_file_links_primary_shipment` ON `file_links` (`shipment_id`) WHERE link_role = 'PRIMARY_SHIPMENT';--> statement-breakpoint
CREATE INDEX `idx_file_milestone_estimates_milestone` ON `file_milestone_estimates` (`milestone_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_file_milestones_unique` ON `file_milestones` (`file_id`,`scope_type`,`scope_ref_id`,`code`,`occurrence`);--> statement-breakpoint
CREATE INDEX `idx_file_milestones_file_segment` ON `file_milestones` (`file_id`,`segment_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_file_phase_segments_file_code` ON `file_phase_segments` (`file_id`,`segment_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_shipment_files_company_file_number` ON `shipment_files` (`company_id`,`file_number`);--> statement-breakpoint
CREATE INDEX `idx_shipment_files_company_ops_status` ON `shipment_files` (`company_id`,`ops_status`);--> statement-breakpoint
-- ADR 0091 backfill: every existing shipment gets one shipment file, owned by
-- the shipment's company. The operator's role defaults to FORWARDER when the
-- company has no default_file_role. Only the canonical demo shipment is a
-- FORWARDER acting for the BUYER. incoterm_rule stays NULL here: the free-form
-- legacy text is parsed by incotermFromLegacy() in ensureFilesForShipments().
-- Phase segments are created by ensureFileSegments(), not in SQL.
INSERT INTO `shipment_files` (`id`, `company_id`, `file_number`, `user_role`, `acting_for`, `primary_mode`, `incoterm_rule`)
SELECT
	CASE WHEN `s`.`id` = 'sh_demo_01' THEN 'file_demo_01' ELSE 'file_' || `s`.`id` END,
	`s`.`company_id`,
	'FILE-' || strftime('%Y', `s`.`created_at`, 'unixepoch') || '-' || printf('%05d', ROW_NUMBER() OVER (PARTITION BY `s`.`company_id` ORDER BY (`s`.`id` = 'sh_demo_01') DESC, `s`.`created_at`, `s`.`id`)),
	COALESCE(`c`.`default_file_role`, 'FORWARDER'),
	CASE WHEN `s`.`id` = 'sh_demo_01' THEN 'BUYER' ELSE NULL END,
	CASE upper(trim(COALESCE(`s`.`service_type`, '')))
		WHEN 'FCL' THEN 'SEA_FCL'
		WHEN 'LCL' THEN 'SEA_LCL'
		WHEN 'AIR' THEN 'AIR'
		WHEN 'FTL' THEN 'ROAD'
		WHEN 'LTL' THEN 'ROAD'
		WHEN 'ROAD' THEN 'ROAD'
		WHEN 'RAIL' THEN 'RAIL'
		ELSE 'MULTIMODAL'
	END,
	NULL
FROM `shipments` `s`
LEFT JOIN `companies` `c` ON `c`.`id` = `s`.`company_id`;
--> statement-breakpoint
INSERT INTO `file_links` (`id`, `file_id`, `company_id`, `link_role`, `shipment_id`)
SELECT
	'flink_' || `s`.`id`,
	CASE WHEN `s`.`id` = 'sh_demo_01' THEN 'file_demo_01' ELSE 'file_' || `s`.`id` END,
	`s`.`company_id`,
	'PRIMARY_SHIPMENT',
	`s`.`id`
FROM `shipments` `s`;
