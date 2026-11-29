CREATE TABLE `ncts_message_transmissions` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`transit_operation_id` text NOT NULL,
	`message_type` text NOT NULL,
	`direction` text NOT NULL,
	`message_payload` text NOT NULL,
	`payload_sha256` text NOT NULL,
	`raw_response_xml` text,
	`http_status` integer DEFAULT 200,
	`error_code` text,
	`error_message` text,
	`sent_at` text,
	`received_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_ncts_message_transmissions_transit_operation_id_ncts_transit_operations_id_fk` FOREIGN KEY (`transit_operation_id`) REFERENCES `ncts_transit_operations`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `ncts_transit_operations` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`shipment_id` text NOT NULL,
	`clearance_id` text,
	`lrn` text NOT NULL UNIQUE,
	`mrn` text,
	`declaration_type` text DEFAULT 'T1' NOT NULL,
	`transit_status` text DEFAULT 'DRAFT' NOT NULL,
	`customs_office_of_departure` text NOT NULL,
	`customs_office_of_destination` text NOT NULL,
	`guarantee_reference_number` text,
	`guarantee_amount_eur` real DEFAULT 0 NOT NULL,
	`holder_of_transit_eori` text NOT NULL,
	`holder_of_transit_name` text NOT NULL,
	`consignee_eori` text,
	`consignee_name` text,
	`carrier_eori` text,
	`carrier_name` text,
	`total_gross_mass_kg` real DEFAULT 0 NOT NULL,
	`total_net_mass_kg` real DEFAULT 0 NOT NULL,
	`numberOfPackages` integer DEFAULT 1 NOT NULL,
	`container_number` text,
	`seal_number` text,
	`security_level` text DEFAULT 'NO_SECURITY' NOT NULL,
	`departure_date` text,
	`expected_arrival_date` text,
	`actual_arrival_date` text,
	`discharge_date` text,
	`tad_pdf_path` text,
	`notes` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_ncts_transit_operations_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_ncts_transit_operations_clearance_id_customs_clearances_id_fk` FOREIGN KEY (`clearance_id`) REFERENCES `customs_clearances`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_ncts_transit_operations_guarantee_reference_number_customs_guarantees_id_fk` FOREIGN KEY (`guarantee_reference_number`) REFERENCES `customs_guarantees`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `idx_ncts_msgs_transit_op` ON `ncts_message_transmissions` (`transit_operation_id`);--> statement-breakpoint
CREATE INDEX `idx_ncts_msgs_type` ON `ncts_message_transmissions` (`message_type`);--> statement-breakpoint
CREATE INDEX `idx_ncts_msgs_sha` ON `ncts_message_transmissions` (`payload_sha256`);--> statement-breakpoint
CREATE INDEX `idx_ncts_transit_tenant_status` ON `ncts_transit_operations` (`tenant_id`,`transit_status`);--> statement-breakpoint
CREATE INDEX `idx_ncts_transit_shipment` ON `ncts_transit_operations` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `idx_ncts_transit_lrn` ON `ncts_transit_operations` (`lrn`);--> statement-breakpoint
CREATE INDEX `idx_ncts_transit_mrn` ON `ncts_transit_operations` (`mrn`);--> statement-breakpoint
CREATE INDEX `idx_ncts_transit_guarantee` ON `ncts_transit_operations` (`guarantee_reference_number`);