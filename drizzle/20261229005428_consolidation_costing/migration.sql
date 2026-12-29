CREATE TABLE `consolidation_capacity_units` (
	`id` text PRIMARY KEY,
	`consolidation_id` text NOT NULL,
	`unit_kind` text NOT NULL,
	`container_iso_code` text,
	`unit_ref` text,
	`max_payload_kg` real NOT NULL,
	`max_volume_cbm` real NOT NULL,
	`shipment_container_id` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_consolidation_capacity_units_consolidation_id_consolidations_id_fk` FOREIGN KEY (`consolidation_id`) REFERENCES `consolidations`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_consolidation_capacity_units_container_iso_code_container_iso_types_iso_code_fk` FOREIGN KEY (`container_iso_code`) REFERENCES `container_iso_types`(`iso_code`),
	CONSTRAINT `fk_consolidation_capacity_units_shipment_container_id_shipment_containers_id_fk` FOREIGN KEY (`shipment_container_id`) REFERENCES `shipment_containers`(`id`) ON DELETE SET NULL,
	CONSTRAINT "consolidation_capacity_units_kind" CHECK(unit_kind IN ('CONTAINER', 'ULD', 'TRUCK')),
	CONSTRAINT "consolidation_capacity_units_limits" CHECK(max_payload_kg > 0 AND max_volume_cbm > 0),
	CONSTRAINT "consolidation_capacity_units_iso" CHECK((unit_kind = 'CONTAINER') = (container_iso_code IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `consolidation_cost_allocations` (
	`id` text PRIMARY KEY,
	`master_cost_id` text NOT NULL,
	`member_id` text,
	`file_id` text NOT NULL,
	`shipment_id` text,
	`basis_value` real NOT NULL,
	`share_ratio` real NOT NULL,
	`amount` real NOT NULL,
	`currency` text NOT NULL,
	`status` text NOT NULL,
	`cost_id` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`voided_at` integer,
	CONSTRAINT `fk_consolidation_cost_allocations_master_cost_id_consolidation_master_costs_id_fk` FOREIGN KEY (`master_cost_id`) REFERENCES `consolidation_master_costs`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_consolidation_cost_allocations_member_id_consolidation_members_id_fk` FOREIGN KEY (`member_id`) REFERENCES `consolidation_members`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_consolidation_cost_allocations_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_consolidation_cost_allocations_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_consolidation_cost_allocations_cost_id_costs_id_fk` FOREIGN KEY (`cost_id`) REFERENCES `costs`(`id`) ON DELETE SET NULL,
	CONSTRAINT "consolidation_cost_allocations_status" CHECK(status IN ('POSTED', 'PENDING_NO_SHIPMENT', 'VOID')),
	CONSTRAINT "consolidation_cost_allocations_amount" CHECK(amount >= 0),
	CONSTRAINT "consolidation_cost_allocations_voided" CHECK((status = 'VOID') = (voided_at IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE `consolidation_master_costs` (
	`id` text PRIMARY KEY,
	`consolidation_id` text NOT NULL,
	`description` text NOT NULL,
	`cost_category` text NOT NULL,
	`vendor_address_id` text,
	`amount` real NOT NULL,
	`currency` text NOT NULL,
	`allocation_basis` text DEFAULT 'CHARGEABLE_WEIGHT' NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_consolidation_master_costs_consolidation_id_consolidations_id_fk` FOREIGN KEY (`consolidation_id`) REFERENCES `consolidations`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_consolidation_master_costs_vendor_address_id_addresses_id_fk` FOREIGN KEY (`vendor_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT "consolidation_master_costs_amount" CHECK(amount > 0),
	CONSTRAINT "consolidation_master_costs_currency" CHECK(length(currency) = 3),
	CONSTRAINT "consolidation_master_costs_category" CHECK(cost_category IN ('FREIGHT_BUY', 'DEMURRAGE', 'DETENTION', 'WMS_STORAGE', 'CFS_HANDLING', 'CUSTOMS_DISBURSEMENT', 'OTHER')),
	CONSTRAINT "consolidation_master_costs_basis" CHECK(allocation_basis IN ('CHARGEABLE_WEIGHT', 'VOLUME_CBM', 'GROSS_WEIGHT'))
);
--> statement-breakpoint
ALTER TABLE `consolidations` ADD `capacity_override_reason` text;--> statement-breakpoint
ALTER TABLE `consolidations` ADD `capacity_override_by` text;--> statement-breakpoint
ALTER TABLE `consolidations` ADD `capacity_override_at` integer;--> statement-breakpoint
CREATE INDEX `idx_consolidation_capacity_units_cons` ON `consolidation_capacity_units` (`consolidation_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `idx_consolidation_allocations_active` ON `consolidation_cost_allocations` (`master_cost_id`,`file_id`) WHERE status <> 'VOID';--> statement-breakpoint
CREATE INDEX `idx_consolidation_allocations_file` ON `consolidation_cost_allocations` (`file_id`);--> statement-breakpoint
CREATE INDEX `idx_consolidation_allocations_member` ON `consolidation_cost_allocations` (`member_id`);--> statement-breakpoint
CREATE INDEX `idx_consolidation_allocations_cost` ON `consolidation_cost_allocations` (`cost_id`);--> statement-breakpoint
CREATE INDEX `idx_consolidation_master_costs_cons` ON `consolidation_master_costs` (`consolidation_id`);