CREATE TABLE `einvoicing_status_events` (
	`id` text PRIMARY KEY,
	`company_id` text NOT NULL,
	`document_id` text NOT NULL,
	`unique_invoice_code` text NOT NULL,
	`event_type` text NOT NULL,
	`effective_date` text NOT NULL,
	`due_date` text,
	`reason` text,
	`source` text NOT NULL,
	`actor_user_id` text,
	`external_event_id` text,
	`sequence_no` integer,
	`applied` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `fk_einvoicing_status_events_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_einvoicing_status_events_document_id_einvoicing_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `einvoicing_documents`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "einvoicing_status_events_type_enum" CHECK("event_type" IN ('ISSUED', 'ACCEPTED', 'REJECTED', 'DUE_DATE_SET', 'PAID_IN_FULL')),
	CONSTRAINT "einvoicing_status_events_source_enum" CHECK("source" IN ('MESSAGE', 'USER', 'SYSTEM')),
	CONSTRAINT "einvoicing_status_events_applied_bool" CHECK("applied" IN (0, 1))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `einvoicing_status_events_company_ext_id_uq` ON `einvoicing_status_events` (`company_id`,`external_event_id`) WHERE "einvoicing_status_events"."external_event_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX `einvoicing_status_events_company_doc_idx` ON `einvoicing_status_events` (`company_id`,`document_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `einvoicing_status_events_company_code_seq_idx` ON `einvoicing_status_events` (`company_id`,`unique_invoice_code`,`sequence_no`);