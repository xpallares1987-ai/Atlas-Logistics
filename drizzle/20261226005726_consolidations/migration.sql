CREATE TABLE `consolidations` (
	`id` text PRIMARY KEY,
	`company_id` text NOT NULL,
	`consolidation_number` text NOT NULL,
	`type` text NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`parent_consolidation_id` text,
	`mode` text NOT NULL,
	`from_address_id` text,
	`to_address_id` text,
	`contracting_carrier_address_id` text,
	`performing_carrier_address_id` text,
	`transport_means_name` text,
	`transport_ref` text,
	`imo_number` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_consolidations_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `fk_consolidations_from_address_id_addresses_id_fk` FOREIGN KEY (`from_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_consolidations_to_address_id_addresses_id_fk` FOREIGN KEY (`to_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_consolidations_contracting_carrier_address_id_addresses_id_fk` FOREIGN KEY (`contracting_carrier_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_consolidations_performing_carrier_address_id_addresses_id_fk` FOREIGN KEY (`performing_carrier_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `consolidations_parent_fk` FOREIGN KEY (`parent_consolidation_id`) REFERENCES `consolidations`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "consolidations_type" CHECK(type IN ('LCL_CONSOLE', 'AIR_CONSOLE', 'ROAD_GROUPAGE', 'BUYERS_CONSOLIDATION')),
	CONSTRAINT "consolidations_status" CHECK(status IN ('OPEN', 'CLOSED', 'COMPLETED', 'CANCELLED')),
	CONSTRAINT "consolidations_mode" CHECK(mode IN ('SEA', 'AIR', 'ROAD', 'RAIL', 'BARGE')),
	CONSTRAINT "consolidations_type_mode" CHECK(type = 'BUYERS_CONSOLIDATION' OR (type = 'LCL_CONSOLE' AND mode IN ('SEA','BARGE')) OR (type = 'AIR_CONSOLE' AND mode = 'AIR') OR (type = 'ROAD_GROUPAGE' AND mode = 'ROAD')),
	CONSTRAINT "consolidations_vessel_fields" CHECK(mode IN ('SEA','BARGE') OR imo_number IS NULL)
);
--> statement-breakpoint
CREATE TABLE `consolidation_members` (
	`id` text PRIMARY KEY,
	`consolidation_id` text NOT NULL,
	`file_id` text NOT NULL,
	`leg_id` text NOT NULL,
	`house_document_id` text,
	`packages` integer,
	`gross_weight_kg` real,
	`volume_cbm` real,
	`joined_at` integer NOT NULL,
	CONSTRAINT `fk_consolidation_members_consolidation_id_consolidations_id_fk` FOREIGN KEY (`consolidation_id`) REFERENCES `consolidations`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_consolidation_members_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_consolidation_members_leg_id_file_legs_id_fk` FOREIGN KEY (`leg_id`) REFERENCES `file_legs`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_consolidation_members_house_document_id_transport_documents_id_fk` FOREIGN KEY (`house_document_id`) REFERENCES `transport_documents`(`id`) ON DELETE SET NULL,
	CONSTRAINT "consolidation_members_cargo" CHECK(house_document_id IS NOT NULL OR (gross_weight_kg IS NOT NULL AND volume_cbm IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `consolidation_milestones` (
	`id` text PRIMARY KEY,
	`consolidation_id` text NOT NULL,
	`code` text NOT NULL,
	`occurrence` integer DEFAULT 0 NOT NULL,
	`planned_at` integer,
	`actual_at` integer,
	`source` text DEFAULT 'MANUAL' NOT NULL,
	`source_trust_rank` integer DEFAULT 50 NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_consolidation_milestones_consolidation_id_consolidations_id_fk` FOREIGN KEY (`consolidation_id`) REFERENCES `consolidations`(`id`) ON DELETE CASCADE,
	CONSTRAINT "consolidation_milestones_code" CHECK(code IN ('DEPARTED', 'ARRIVED', 'TRANSHIPPED')),
	CONSTRAINT "consolidation_milestones_source" CHECK(source IN ('MANUAL', 'SYSTEM', 'EDI', 'DCSA', 'IATA', 'PCS', 'AEAT', 'IMPORT'))
);
--> statement-breakpoint
ALTER TABLE `file_legs` ADD `consolidation_id` text REFERENCES consolidations(id) ON DELETE SET NULL;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_transport_documents` (
	`id` text PRIMARY KEY,
	`company_id` text NOT NULL,
	`file_id` text,
	`consolidation_id` text,
	`level` text NOT NULL,
	`document_type` text NOT NULL,
	`number` text,
	`status` text NOT NULL,
	`release_type` text,
	`issued_by_atlas` integer NOT NULL,
	`issuer_address_id` text,
	`shipper_address_id` text,
	`consignee_address_id` text,
	`notify_address_id` text,
	`from_leg_id` text,
	`to_leg_id` text,
	`packages` integer,
	`package_type` text,
	`gross_weight_kg` real,
	`volume_cbm` real,
	`goods_description` text,
	`marks_and_numbers` text,
	`freight_terms` text,
	`place_of_issue` text,
	`number_of_originals` integer DEFAULT 3,
	`revision` integer DEFAULT 0 NOT NULL,
	`issued_at` integer,
	`released_at` integer,
	`voided_at` integer,
	`void_reason` text,
	`pdf_document_id` text,
	`airway_bill_id` text,
	`road_consignment_id` text,
	`mletr_record_id` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_transport_documents_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `fk_transport_documents_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_transport_documents_consolidation_id_consolidations_id_fk` FOREIGN KEY (`consolidation_id`) REFERENCES `consolidations`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_transport_documents_issuer_address_id_addresses_id_fk` FOREIGN KEY (`issuer_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_transport_documents_shipper_address_id_addresses_id_fk` FOREIGN KEY (`shipper_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_transport_documents_consignee_address_id_addresses_id_fk` FOREIGN KEY (`consignee_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_transport_documents_notify_address_id_addresses_id_fk` FOREIGN KEY (`notify_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_transport_documents_from_leg_id_file_legs_id_fk` FOREIGN KEY (`from_leg_id`) REFERENCES `file_legs`(`id`),
	CONSTRAINT `fk_transport_documents_to_leg_id_file_legs_id_fk` FOREIGN KEY (`to_leg_id`) REFERENCES `file_legs`(`id`),
	CONSTRAINT `fk_transport_documents_pdf_document_id_documents_id_fk` FOREIGN KEY (`pdf_document_id`) REFERENCES `documents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_transport_documents_airway_bill_id_airway_bills_id_fk` FOREIGN KEY (`airway_bill_id`) REFERENCES `airway_bills`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_transport_documents_road_consignment_id_road_consignments_id_fk` FOREIGN KEY (`road_consignment_id`) REFERENCES `road_consignments`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_transport_documents_mletr_record_id_mletr_transferable_records_id_fk` FOREIGN KEY (`mletr_record_id`) REFERENCES `mletr_transferable_records`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "transport_documents_owner" CHECK((file_id IS NULL) <> (consolidation_id IS NULL)),
	CONSTRAINT "transport_documents_consolidation_level" CHECK(consolidation_id IS NULL OR level IN ('MASTER','SUBMASTER')),
	CONSTRAINT "transport_documents_level" CHECK(level IN ('HOUSE', 'MASTER', 'SUBMASTER')),
	CONSTRAINT "transport_documents_document_type" CHECK(document_type IN ('HBL', 'FBL', 'HAWB', 'CMR', 'CIM', 'MBL', 'SWB', 'MAWB')),
	CONSTRAINT "transport_documents_status" CHECK(status IN ('DRAFT', 'ISSUED', 'RELEASED', 'VOID')),
	CONSTRAINT "transport_documents_release_type" CHECK(release_type IS NULL OR release_type IN ('ORIGINAL', 'TELEX', 'SEAWAY', 'EBL')),
	CONSTRAINT "transport_documents_freight_terms" CHECK(freight_terms IS NULL OR freight_terms IN ('PREPAID', 'COLLECT')),
	CONSTRAINT "transport_documents_house_type" CHECK(level <> 'HOUSE' OR document_type IN ('HBL', 'FBL', 'HAWB', 'CMR', 'CIM')),
	CONSTRAINT "transport_documents_master_type" CHECK(level = 'HOUSE' OR document_type IN ('MBL', 'SWB', 'MAWB')),
	CONSTRAINT "transport_documents_number_required" CHECK(status = 'DRAFT' OR number IS NOT NULL)
);
--> statement-breakpoint
INSERT INTO `__new_transport_documents`(`id`, `company_id`, `file_id`, `level`, `document_type`, `number`, `status`, `release_type`, `issued_by_atlas`, `issuer_address_id`, `shipper_address_id`, `consignee_address_id`, `notify_address_id`, `from_leg_id`, `to_leg_id`, `packages`, `package_type`, `gross_weight_kg`, `volume_cbm`, `goods_description`, `marks_and_numbers`, `freight_terms`, `place_of_issue`, `number_of_originals`, `revision`, `issued_at`, `released_at`, `voided_at`, `void_reason`, `pdf_document_id`, `airway_bill_id`, `road_consignment_id`, `mletr_record_id`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags`) SELECT `id`, `company_id`, `file_id`, `level`, `document_type`, `number`, `status`, `release_type`, `issued_by_atlas`, `issuer_address_id`, `shipper_address_id`, `consignee_address_id`, `notify_address_id`, `from_leg_id`, `to_leg_id`, `packages`, `package_type`, `gross_weight_kg`, `volume_cbm`, `goods_description`, `marks_and_numbers`, `freight_terms`, `place_of_issue`, `number_of_originals`, `revision`, `issued_at`, `released_at`, `voided_at`, `void_reason`, `pdf_document_id`, `airway_bill_id`, `road_consignment_id`, `mletr_record_id`, `created_at`, `updated_at`, `is_deleted`, `is_active`, `metadata`, `tags` FROM `transport_documents`;--> statement-breakpoint
DROP TABLE `transport_documents`;--> statement-breakpoint
ALTER TABLE `__new_transport_documents` RENAME TO `transport_documents`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_transport_documents_atlas_number` ON `transport_documents` (`company_id`,`document_type`,`number`) WHERE issued_by_atlas = 1;--> statement-breakpoint
CREATE UNIQUE INDEX `idx_transport_documents_file_number` ON `transport_documents` (`file_id`,`document_type`,`number`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_transport_documents_airway_bill` ON `transport_documents` (`airway_bill_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `transport_documents_mletr_record_idx` ON `transport_documents` (`mletr_record_id`);--> statement-breakpoint
CREATE INDEX `idx_transport_documents_file` ON `transport_documents` (`file_id`);--> statement-breakpoint
CREATE INDEX `idx_transport_documents_consolidation` ON `transport_documents` (`consolidation_id`);--> statement-breakpoint
CREATE INDEX `idx_file_legs_consolidation` ON `file_legs` (`consolidation_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_consolidations_company_number` ON `consolidations` (`company_id`,`consolidation_number`);--> statement-breakpoint
CREATE INDEX `idx_consolidations_company_status` ON `consolidations` (`company_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_consolidation_members_leg` ON `consolidation_members` (`leg_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_consolidation_members_consolidation_file` ON `consolidation_members` (`consolidation_id`,`file_id`);--> statement-breakpoint
CREATE INDEX `idx_consolidation_members_file` ON `consolidation_members` (`file_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_consolidation_milestones_code_occurrence` ON `consolidation_milestones` (`consolidation_id`,`code`,`occurrence`);--> statement-breakpoint
DROP TABLE `consolidation_consolidations`;