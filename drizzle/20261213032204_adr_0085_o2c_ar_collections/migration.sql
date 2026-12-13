CREATE TABLE `ar_dunning_notices` (
	`id` text PRIMARY KEY,
	`invoice_id` text NOT NULL,
	`company_id` text NOT NULL,
	`dunning_level` integer NOT NULL,
	`overdue_days` integer NOT NULL,
	`outstanding_cents` integer NOT NULL,
	`currency` text NOT NULL,
	`status` text DEFAULT 'SENT' NOT NULL,
	`sent_at` integer NOT NULL,
	`created_by` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_ar_dunning_notices_invoice_id_invoices_id_fk` FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_ar_dunning_notices_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `fk_ar_dunning_notices_created_by_users_id_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE SET NULL,
	CONSTRAINT "ar_dunning_level_check" CHECK("dunning_level" >= 1 AND "dunning_level" <= 3),
	CONSTRAINT "ar_dunning_outstanding_check" CHECK("outstanding_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE `payments` ADD `amount_cents` integer;--> statement-breakpoint
ALTER TABLE `payments` ADD `iso20022_ref` text;--> statement-breakpoint
ALTER TABLE `payments` ADD `reconciliation_status` text DEFAULT 'APPLIED' NOT NULL;--> statement-breakpoint
CREATE INDEX `idx_ar_dunning_invoice_level` ON `ar_dunning_notices` (`invoice_id`,`dunning_level`);--> statement-breakpoint
CREATE INDEX `idx_ar_dunning_company_status` ON `ar_dunning_notices` (`company_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_payments_invoice_id` ON `payments` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `idx_payments_iso20022_ref` ON `payments` (`iso20022_ref`);