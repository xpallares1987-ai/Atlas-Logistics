-- The control tower seed used to drop these four tables and recreate them
-- from its own DDL on every run, which left databases without their foreign
-- keys (shipments, tracked_assets, users, carrier invoices) and without seven
-- indexes. The seed now only inserts rows, so this migration rebuilds the
-- tables in the shape the earlier migrations define, keeping their rows.
-- On a database the seed never touched, this is a plain copy.
PRAGMA foreign_keys=OFF;
--> statement-breakpoint
DROP TABLE IF EXISTS `__new_control_tower_incidents`;
--> statement-breakpoint
CREATE TABLE `__new_control_tower_incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`incident_number` text NOT NULL,
	`shipment_id` text,
	`asset_id` text,
	`incident_type` text NOT NULL,
	`severity` text NOT NULL,
	`title` text NOT NULL,
	`description` text NOT NULL,
	`location_name` text,
	`location_lat` real,
	`location_lng` real,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`auto_resolved` integer DEFAULT false NOT NULL,
	`impact_amount_eur` real DEFAULT 0 NOT NULL,
	`delay_hours` real DEFAULT 0 NOT NULL,
	`sla_deadline` text,
	`assigned_to` text,
	`resolution_action` text,
	`resolved_at` text,
	`resolved_by` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`asset_id`) REFERENCES `tracked_assets`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`assigned_to`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_control_tower_incidents`(`id`, `incident_number`, `shipment_id`, `asset_id`, `incident_type`, `severity`, `title`, `description`, `location_name`, `location_lat`, `location_lng`, `status`, `auto_resolved`, `impact_amount_eur`, `delay_hours`, `sla_deadline`, `assigned_to`, `resolution_action`, `resolved_at`, `resolved_by`, `created_at`, `updated_at`) SELECT `id`, `incident_number`, `shipment_id`, `asset_id`, `incident_type`, `severity`, `title`, `description`, `location_name`, `location_lat`, `location_lng`, `status`, `auto_resolved`, `impact_amount_eur`, `delay_hours`, `sla_deadline`, `assigned_to`, `resolution_action`, `resolved_at`, `resolved_by`, `created_at`, `updated_at` FROM `control_tower_incidents`;
--> statement-breakpoint
DROP TABLE `control_tower_incidents`;
--> statement-breakpoint
ALTER TABLE `__new_control_tower_incidents` RENAME TO `control_tower_incidents`;
--> statement-breakpoint
CREATE UNIQUE INDEX `control_tower_incidents_incident_number_unique` ON `control_tower_incidents` (`incident_number`);
--> statement-breakpoint
CREATE INDEX `idx_ct_incidents_severity` ON `control_tower_incidents` (`severity`);
--> statement-breakpoint
CREATE INDEX `idx_ct_incidents_status` ON `control_tower_incidents` (`status`);
--> statement-breakpoint
DROP TABLE IF EXISTS `__new_incident_reroute_options`;
--> statement-breakpoint
CREATE TABLE `__new_incident_reroute_options` (
	`id` text PRIMARY KEY NOT NULL,
	`incident_id` text NOT NULL,
	`option_name` text NOT NULL,
	`transport_mode` text NOT NULL,
	`corridor_description` text NOT NULL,
	`eta_delta_hours` real NOT NULL,
	`cost_delta_eur` real NOT NULL,
	`co2_delta_kg` real NOT NULL,
	`feasibility_score` integer DEFAULT 85 NOT NULL,
	`is_recommended` integer DEFAULT false NOT NULL,
	`execution_status` text DEFAULT 'PROPOSED' NOT NULL,
	`legs_json` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`incident_id`) REFERENCES `control_tower_incidents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_incident_reroute_options`(`id`, `incident_id`, `option_name`, `transport_mode`, `corridor_description`, `eta_delta_hours`, `cost_delta_eur`, `co2_delta_kg`, `feasibility_score`, `is_recommended`, `execution_status`, `legs_json`, `created_at`) SELECT `id`, `incident_id`, `option_name`, `transport_mode`, `corridor_description`, `eta_delta_hours`, `cost_delta_eur`, `co2_delta_kg`, `feasibility_score`, `is_recommended`, `execution_status`, `legs_json`, `created_at` FROM `incident_reroute_options`;
--> statement-breakpoint
DROP TABLE `incident_reroute_options`;
--> statement-breakpoint
ALTER TABLE `__new_incident_reroute_options` RENAME TO `incident_reroute_options`;
--> statement-breakpoint
CREATE INDEX `idx_reroute_incident_id` ON `incident_reroute_options` (`incident_id`);
--> statement-breakpoint
DROP TABLE IF EXISTS `__new_customs_ics2_declarations`;
--> statement-breakpoint
CREATE TABLE `__new_customs_ics2_declarations` (
	`id` text PRIMARY KEY NOT NULL,
	`mrn` text NOT NULL,
	`shipment_id` text,
	`declaration_type` text DEFAULT 'ENS' NOT NULL,
	`filing_status` text DEFAULT 'SUBMITTED' NOT NULL,
	`risk_circuit` text DEFAULT 'GREEN' NOT NULL,
	`declarant_eori` text NOT NULL,
	`customs_office_code` text NOT NULL,
	`security_assessment_score` integer DEFAULT 98 NOT NULL,
	`submitted_at` text NOT NULL,
	`cleared_at` text,
	`notes` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_customs_ics2_declarations`(`id`, `mrn`, `shipment_id`, `declaration_type`, `filing_status`, `risk_circuit`, `declarant_eori`, `customs_office_code`, `security_assessment_score`, `submitted_at`, `cleared_at`, `notes`, `created_at`) SELECT `id`, `mrn`, `shipment_id`, `declaration_type`, `filing_status`, `risk_circuit`, `declarant_eori`, `customs_office_code`, `security_assessment_score`, `submitted_at`, `cleared_at`, `notes`, `created_at` FROM `customs_ics2_declarations`;
--> statement-breakpoint
DROP TABLE `customs_ics2_declarations`;
--> statement-breakpoint
ALTER TABLE `__new_customs_ics2_declarations` RENAME TO `customs_ics2_declarations`;
--> statement-breakpoint
CREATE UNIQUE INDEX `customs_ics2_declarations_mrn_unique` ON `customs_ics2_declarations` (`mrn`);
--> statement-breakpoint
CREATE INDEX `idx_ics2_circuit` ON `customs_ics2_declarations` (`risk_circuit`);
--> statement-breakpoint
CREATE INDEX `idx_ics2_mrn` ON `customs_ics2_declarations` (`mrn`);
--> statement-breakpoint
DROP TABLE IF EXISTS `__new_freight_audit_disputes`;
--> statement-breakpoint
CREATE TABLE `__new_freight_audit_disputes` (
	`id` text PRIMARY KEY NOT NULL,
	`dispute_code` text NOT NULL,
	`invoice_line_id` text,
	`carrier_invoice_id` text,
	`shipment_id` text,
	`claimed_amount` real NOT NULL,
	`expected_amount` real NOT NULL,
	`disputed_amount` real NOT NULL,
	`reason` text NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`carrier_response_date` text,
	`resolution_note` text,
	`debit_note_number` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`invoice_line_id`) REFERENCES `carrier_invoice_lines`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`carrier_invoice_id`) REFERENCES `carrier_invoices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_freight_audit_disputes`(`id`, `dispute_code`, `invoice_line_id`, `carrier_invoice_id`, `shipment_id`, `claimed_amount`, `expected_amount`, `disputed_amount`, `reason`, `status`, `carrier_response_date`, `resolution_note`, `debit_note_number`, `created_at`) SELECT `id`, `dispute_code`, `invoice_line_id`, `carrier_invoice_id`, `shipment_id`, `claimed_amount`, `expected_amount`, `disputed_amount`, `reason`, `status`, `carrier_response_date`, `resolution_note`, `debit_note_number`, `created_at` FROM `freight_audit_disputes`;
--> statement-breakpoint
DROP TABLE `freight_audit_disputes`;
--> statement-breakpoint
ALTER TABLE `__new_freight_audit_disputes` RENAME TO `freight_audit_disputes`;
--> statement-breakpoint
CREATE UNIQUE INDEX `freight_audit_disputes_dispute_code_unique` ON `freight_audit_disputes` (`dispute_code`);
--> statement-breakpoint
CREATE INDEX `idx_dispute_status` ON `freight_audit_disputes` (`status`);
--> statement-breakpoint
PRAGMA foreign_keys=ON;
