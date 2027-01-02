CREATE TABLE `einvoicing_outbox` (
	`id` text PRIMARY KEY,
	`company_id` text NOT NULL,
	`document_id` text NOT NULL,
	`unique_invoice_code` text NOT NULL,
	`message_kind` text NOT NULL,
	`channel` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`max_attempts` integer DEFAULT 8 NOT NULL,
	`next_attempt_at` text NOT NULL,
	`external_message_id` text,
	`ack_payload` text,
	`last_error` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	CONSTRAINT `fk_einvoicing_outbox_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT,
	CONSTRAINT `fk_einvoicing_outbox_document_id_einvoicing_documents_id_fk` FOREIGN KEY (`document_id`) REFERENCES `einvoicing_documents`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "einvoicing_outbox_message_kind_enum" CHECK("message_kind" IN ('ISSUE', 'FAITHFUL_COPY', 'STATUS_REPORT', 'PAYMENT_REPORT')),
	CONSTRAINT "einvoicing_outbox_channel_enum" CHECK("channel" IN ('SPFE', 'PRIVATE_PLATFORM')),
	CONSTRAINT "einvoicing_outbox_status_enum" CHECK("status" IN ('PENDING', 'SENDING', 'ACKED', 'REJECTED', 'FAILED_PERMANENT')),
	CONSTRAINT "einvoicing_outbox_attempts_nonnegative" CHECK("attempts" >= 0),
	CONSTRAINT "einvoicing_outbox_max_attempts_positive" CHECK("max_attempts" >= 1)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `einvoicing_outbox_company_code_kind_uq` ON `einvoicing_outbox` (`company_id`,`unique_invoice_code`,`message_kind`);--> statement-breakpoint
CREATE INDEX `einvoicing_outbox_status_next_idx` ON `einvoicing_outbox` (`status`,`next_attempt_at`);--> statement-breakpoint
CREATE INDEX `einvoicing_outbox_company_doc_idx` ON `einvoicing_outbox` (`company_id`,`document_id`);