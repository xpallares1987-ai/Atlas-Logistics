CREATE TABLE `edi_carrier_invoice_lines` (
	`id` text PRIMARY KEY,
	`invoice_id` text NOT NULL,
	`line_number` integer NOT NULL,
	`charge_code` text NOT NULL,
	`canonical_charge_category` text NOT NULL,
	`description` text NOT NULL,
	`container_number` text,
	`rate_amount` text NOT NULL,
	`billed_amount` text NOT NULL,
	`contracted_expected_amount` text,
	`variance_amount` text,
	`is_unexpected_charge` integer DEFAULT false NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_edi_carrier_invoice_lines_invoice_id_edi_carrier_invoices_id_fk` FOREIGN KEY (`invoice_id`) REFERENCES `edi_carrier_invoices`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `edi_carrier_invoices` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`carrier_id` text,
	`carrier_scac` text NOT NULL,
	`invoice_number` text NOT NULL UNIQUE,
	`transaction_set` text NOT NULL,
	`invoice_date` text NOT NULL,
	`due_date` text,
	`booking_reference` text NOT NULL,
	`bill_of_lading_number` text,
	`currency` text DEFAULT 'USD' NOT NULL,
	`exchange_rate_to_base` real DEFAULT 1 NOT NULL,
	`total_billed_amount` text NOT NULL,
	`total_expected_amount` text,
	`net_variance_amount` text,
	`reconciliation_status` text DEFAULT 'PENDING_AUDIT' NOT NULL,
	`payment_terms` text,
	`notes` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_edi_carrier_invoices_carrier_id_companies_id_fk` FOREIGN KEY (`carrier_id`) REFERENCES `companies`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `edi_charge_discrepancies` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`invoice_id` text NOT NULL,
	`line_id` text,
	`carrier_scac` text NOT NULL,
	`booking_reference` text NOT NULL,
	`discrepancy_type` text NOT NULL,
	`billed_amount` text NOT NULL,
	`expected_amount` text NOT NULL,
	`variance_amount` text NOT NULL,
	`variance_percentage` real NOT NULL,
	`dispute_status` text DEFAULT 'OPEN' NOT NULL,
	`dispute_notice_reference` text,
	`resolution_notes` text,
	`resolved_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_edi_charge_discrepancies_invoice_id_edi_carrier_invoices_id_fk` FOREIGN KEY (`invoice_id`) REFERENCES `edi_carrier_invoices`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_edi_charge_discrepancies_line_id_edi_carrier_invoice_lines_id_fk` FOREIGN KEY (`line_id`) REFERENCES `edi_carrier_invoice_lines`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `edi_status_milestones` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`shipment_id` text,
	`booking_reference` text NOT NULL,
	`container_number` text,
	`carrier_scac` text NOT NULL,
	`transaction_set` text NOT NULL,
	`status_code` text NOT NULL,
	`milestone_name` text NOT NULL,
	`event_timestamp` text NOT NULL,
	`sequence_index` integer DEFAULT 0 NOT NULL,
	`is_chronologically_valid` integer DEFAULT true NOT NULL,
	`location_unlocode` text,
	`location_city` text,
	`location_state` text,
	`location_country` text,
	`vessel_name` text,
	`voyage_number` text,
	`latitude` real,
	`longitude` real,
	`is_exception` integer DEFAULT false NOT NULL,
	`exception_reason` text,
	`raw_edi_segment` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_edi_status_milestones_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `idx_edi_inv_lines_invoice` ON `edi_carrier_invoice_lines` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `idx_edi_inv_lines_category` ON `edi_carrier_invoice_lines` (`canonical_charge_category`);--> statement-breakpoint
CREATE INDEX `idx_edi_inv_lines_container` ON `edi_carrier_invoice_lines` (`container_number`);--> statement-breakpoint
CREATE INDEX `idx_edi_invoices_carrier` ON `edi_carrier_invoices` (`tenant_id`,`carrier_scac`);--> statement-breakpoint
CREATE INDEX `idx_edi_invoices_booking` ON `edi_carrier_invoices` (`booking_reference`);--> statement-breakpoint
CREATE INDEX `idx_edi_invoices_status` ON `edi_carrier_invoices` (`reconciliation_status`);--> statement-breakpoint
CREATE INDEX `idx_edi_invoices_date` ON `edi_carrier_invoices` (`invoice_date`);--> statement-breakpoint
CREATE INDEX `idx_edi_discrepancies_invoice` ON `edi_charge_discrepancies` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `idx_edi_discrepancies_carrier` ON `edi_charge_discrepancies` (`tenant_id`,`carrier_scac`);--> statement-breakpoint
CREATE INDEX `idx_edi_discrepancies_booking` ON `edi_charge_discrepancies` (`booking_reference`);--> statement-breakpoint
CREATE INDEX `idx_edi_discrepancies_status` ON `edi_charge_discrepancies` (`dispute_status`);--> statement-breakpoint
CREATE INDEX `idx_edi_milestones_shipment` ON `edi_status_milestones` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `idx_edi_milestones_booking` ON `edi_status_milestones` (`tenant_id`,`booking_reference`);--> statement-breakpoint
CREATE INDEX `idx_edi_milestones_container` ON `edi_status_milestones` (`container_number`);--> statement-breakpoint
CREATE INDEX `idx_edi_milestones_carrier` ON `edi_status_milestones` (`carrier_scac`);--> statement-breakpoint
CREATE INDEX `idx_edi_milestones_timestamp` ON `edi_status_milestones` (`event_timestamp`);