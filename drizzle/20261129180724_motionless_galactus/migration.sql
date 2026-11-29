CREATE TABLE `freight_invoice_lines` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`extraction_id` text NOT NULL,
	`line_index` integer NOT NULL,
	`charge_code` text NOT NULL,
	`charge_description` text NOT NULL,
	`billed_amount` real NOT NULL,
	`billed_currency` text DEFAULT 'EUR' NOT NULL,
	`exchange_rate_to_eur` real DEFAULT 1 NOT NULL,
	`billed_amount_eur` real NOT NULL,
	`container_number` text,
	`hbl_number` text,
	`mbl_number` text,
	`expected_amount_eur` real DEFAULT 0,
	`variance_amount_eur` real DEFAULT 0,
	`matching_status` text DEFAULT 'MATCH_EXACT' NOT NULL,
	`notes` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_freight_invoice_lines_extraction_id_freight_ocr_extractions_id_fk` FOREIGN KEY (`extraction_id`) REFERENCES `freight_ocr_extractions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `freight_ocr_extractions` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`document_id` text,
	`carrier_address_id` text,
	`carrier_name` text NOT NULL,
	`carrier_invoice_number` text NOT NULL UNIQUE,
	`invoice_date` text NOT NULL,
	`due_date` text,
	`invoice_currency` text DEFAULT 'EUR' NOT NULL,
	`exchange_rate_to_eur` real DEFAULT 1 NOT NULL,
	`total_invoice_amount_eur` real DEFAULT 0 NOT NULL,
	`total_tax_amount_eur` real DEFAULT 0 NOT NULL,
	`shipment_reference` text,
	`mbl_reference` text,
	`raw_ocr_text` text,
	`extraction_confidence` real DEFAULT 0.95 NOT NULL,
	`extraction_status` text DEFAULT 'PARSED_NORMALIZED' NOT NULL,
	`line_count` integer DEFAULT 0 NOT NULL,
	`discrepancy_count` integer DEFAULT 0 NOT NULL,
	`notes` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_freight_ocr_extractions_document_id_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `documents`(`id`) ON DELETE SET NULL,
	CONSTRAINT `fk_freight_ocr_extractions_carrier_address_id_addresses_id_fk` FOREIGN KEY (`carrier_address_id`) REFERENCES `addresses`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE TABLE `three_way_match_audits` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`extraction_id` text NOT NULL,
	`shipment_id` text,
	`quote_id` text,
	`carrier_invoice_total_eur` real NOT NULL,
	`expected_total_eur` real NOT NULL,
	`net_variance_eur` real NOT NULL,
	`tolerance_threshold_eur` real DEFAULT 25 NOT NULL,
	`tolerance_exceeded` integer DEFAULT false NOT NULL,
	`audit_verdict` text NOT NULL,
	`audited_by` text DEFAULT 'SYSTEM_3WAY_ENGINE' NOT NULL,
	`audited_at` text NOT NULL,
	`dispute_reason` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_three_way_match_audits_extraction_id_freight_ocr_extractions_id_fk` FOREIGN KEY (`extraction_id`) REFERENCES `freight_ocr_extractions`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_three_way_match_audits_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `idx_freight_lines_extraction` ON `freight_invoice_lines` (`extraction_id`);--> statement-breakpoint
CREATE INDEX `idx_freight_lines_charge_code` ON `freight_invoice_lines` (`charge_code`);--> statement-breakpoint
CREATE INDEX `idx_freight_lines_container` ON `freight_invoice_lines` (`container_number`);--> statement-breakpoint
CREATE INDEX `idx_freight_ocr_tenant_status` ON `freight_ocr_extractions` (`tenant_id`,`extraction_status`);--> statement-breakpoint
CREATE INDEX `idx_freight_ocr_carrier_invoice` ON `freight_ocr_extractions` (`carrier_invoice_number`);--> statement-breakpoint
CREATE INDEX `idx_freight_ocr_shipment_ref` ON `freight_ocr_extractions` (`shipment_reference`);--> statement-breakpoint
CREATE INDEX `idx_3way_audits_extraction` ON `three_way_match_audits` (`extraction_id`);--> statement-breakpoint
CREATE INDEX `idx_3way_audits_shipment` ON `three_way_match_audits` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `idx_3way_audits_verdict` ON `three_way_match_audits` (`audit_verdict`);