CREATE TABLE `engine_evaluations` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'c-1' NOT NULL,
	`station_id` text DEFAULT 'ALL' NOT NULL,
	`shipment_id` text,
	`engine_domain` text NOT NULL,
	`engine_action` text NOT NULL,
	`reference_code` text,
	`status` text DEFAULT 'EVALUATED' NOT NULL,
	`input_payload` text NOT NULL,
	`result_payload` text NOT NULL,
	`xml_envelope` text,
	`audit_seal_sha256` text,
	`linked_entity_table` text,
	`linked_entity_id` text,
	`created_by` text DEFAULT 'usr_ops_coordinator_01' NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_engine_evaluations_shipment_id_shipments_id_fk` FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
CREATE INDEX `idx_engine_eval_tenant_domain_created` ON `engine_evaluations` (`tenant_id`,`engine_domain`,`created_at`);--> statement-breakpoint
CREATE INDEX `idx_engine_eval_shipment_domain` ON `engine_evaluations` (`shipment_id`,`engine_domain`);--> statement-breakpoint
CREATE INDEX `idx_engine_eval_reference` ON `engine_evaluations` (`reference_code`);