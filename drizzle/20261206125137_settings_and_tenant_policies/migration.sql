CREATE TABLE `tenant_security_policies` (
	`id` text PRIMARY KEY,
	`company_id` text NOT NULL UNIQUE,
	`require_passkey_for_customs_clearance` integer DEFAULT true NOT NULL,
	`require_passkey_for_ebl_release` integer DEFAULT true NOT NULL,
	`require_passkey_for_high_value_payouts` integer DEFAULT true NOT NULL,
	`payout_threshold_eur` real DEFAULT 50000 NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_tenant_security_policies_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `user_notification_preferences` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL UNIQUE,
	`shipment_updates` integer DEFAULT true NOT NULL,
	`invoice_approvals` integer DEFAULT true NOT NULL,
	`system_alerts` integer DEFAULT true NOT NULL,
	`weekly_reports` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_user_notification_preferences_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `companies` ADD `billing_address` text;--> statement-breakpoint
ALTER TABLE `users` ADD `timezone` text DEFAULT 'Central European Time (CET)';