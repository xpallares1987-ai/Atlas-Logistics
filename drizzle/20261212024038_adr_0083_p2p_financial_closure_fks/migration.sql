ALTER TABLE `costs` ADD `cost_category` text;--> statement-breakpoint
ALTER TABLE `costs` ADD `source_type` text;--> statement-breakpoint
ALTER TABLE `costs` ADD `source_entity_id` text;--> statement-breakpoint
ALTER TABLE `costs` ADD `reconciled_ap_invoice_id` text REFERENCES invoices(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `invoices` ADD `match_status` text;--> statement-breakpoint
ALTER TABLE `invoices` ADD `source_extraction_id` text REFERENCES freight_ocr_extractions(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `invoices` ADD `expected_accrual_cents` integer;--> statement-breakpoint
ALTER TABLE `invoices` ADD `variance_cents` integer;--> statement-breakpoint
ALTER TABLE `invoices` ADD `approved_by_user_id` text REFERENCES users(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `invoices` ADD `approved_at` integer;--> statement-breakpoint
ALTER TABLE `invoices` ADD `payout_transmission_id` text;--> statement-breakpoint
ALTER TABLE `three_way_match_audits` ADD `ap_invoice_id` text;--> statement-breakpoint
ALTER TABLE `three_way_match_audits` ADD `tolerance_percent` real DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE `three_way_match_audits` ADD `variance_percent` real DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `three_way_match_audits` ADD `blocking_exception_id` text;--> statement-breakpoint
ALTER TABLE `three_way_match_audits` ADD `dispute_draft_json` text;--> statement-breakpoint
CREATE INDEX `idx_costs_shipment_category` ON `costs` (`shipment_id`,`cost_category`);--> statement-breakpoint
CREATE INDEX `idx_costs_source_entity` ON `costs` (`source_type`,`source_entity_id`);--> statement-breakpoint
CREATE INDEX `idx_costs_reconciled_ap_invoice` ON `costs` (`reconciled_ap_invoice_id`);--> statement-breakpoint
CREATE INDEX `idx_invoices_shipment_type` ON `invoices` (`shipment_id`,`type`);--> statement-breakpoint
CREATE INDEX `idx_invoices_match_status` ON `invoices` (`match_status`);--> statement-breakpoint
CREATE INDEX `idx_invoices_source_extraction` ON `invoices` (`source_extraction_id`);--> statement-breakpoint
CREATE INDEX `idx_3way_audits_ap_invoice` ON `three_way_match_audits` (`ap_invoice_id`);