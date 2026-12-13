ALTER TABLE `companies` ADD `credit_hold_status` text DEFAULT 'CLEAR' NOT NULL;--> statement-breakpoint
ALTER TABLE `companies` ADD `credit_hold_reason` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `credit_hold_override_by` text;--> statement-breakpoint
ALTER TABLE `companies` ADD `credit_hold_override_until` integer;