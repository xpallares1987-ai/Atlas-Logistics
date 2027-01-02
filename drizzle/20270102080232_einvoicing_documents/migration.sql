CREATE TABLE `einvoicing_documents` (
	`id` text PRIMARY KEY,
	`company_id` text NOT NULL,
	`invoice_id` text,
	`direction` text NOT NULL,
	`unique_invoice_code` text NOT NULL,
	`replaces_invoice_code` text,
	`document_type` text NOT NULL,
	`syntax` text NOT NULL,
	`schema_version` text NOT NULL,
	`ruleset_version` text NOT NULL,
	`object_key` text NOT NULL,
	`sha256` text NOT NULL,
	`byte_size` integer NOT NULL,
	`pdf_companion_object_key` text,
	`pdf_companion_sha256` text,
	`validation_status` text NOT NULL,
	`validation_errors` text,
	`created_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`created_by` text,
	`deleted_at` text,
	CONSTRAINT `fk_einvoicing_documents_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE RESTRICT,
	CONSTRAINT "einvoicing_documents_direction_enum" CHECK("direction" IN ('OUTBOUND', 'INBOUND')),
	CONSTRAINT "einvoicing_documents_type_enum" CHECK("document_type" IN ('INVOICE', 'CREDIT_NOTE')),
	CONSTRAINT "einvoicing_documents_syntax_enum" CHECK("syntax" IN ('UBL_2_1')),
	CONSTRAINT "einvoicing_documents_validation_status_enum" CHECK("validation_status" IN ('VALID', 'INVALID')),
	CONSTRAINT "einvoicing_documents_byte_size_nonnegative" CHECK("byte_size" >= 0),
	CONSTRAINT "einvoicing_documents_sha256_len" CHECK(length("sha256") = 64)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `einvoicing_documents_company_code_dir_uq` ON `einvoicing_documents` (`company_id`,`unique_invoice_code`,`direction`);--> statement-breakpoint
CREATE INDEX `einvoicing_documents_company_status_idx` ON `einvoicing_documents` (`company_id`,`validation_status`);