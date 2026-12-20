PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_file_milestone_corrections` (
	`id` text PRIMARY KEY,
	`milestone_id` text NOT NULL,
	`file_id` text NOT NULL,
	`field` text NOT NULL,
	`previous_at` integer,
	`new_at` integer,
	`previous_source` text,
	`previous_trust_rank` integer,
	`new_source` text,
	`new_trust_rank` integer,
	`reason` text,
	`user_id` text,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_file_milestone_corrections_milestone_id_file_milestones_id_fk` FOREIGN KEY (`milestone_id`) REFERENCES `file_milestones`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_file_milestone_corrections_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
INSERT INTO `__new_file_milestone_corrections`(`id`, `milestone_id`, `file_id`, `field`, `previous_at`, `new_at`, `previous_source`, `previous_trust_rank`, `new_source`, `new_trust_rank`, `reason`, `user_id`, `created_at`) SELECT `id`, `milestone_id`, `file_id`, `field`, `previous_at`, `new_at`, `previous_source`, `previous_trust_rank`, `new_source`, `new_trust_rank`, `reason`, `user_id`, `created_at` FROM `file_milestone_corrections`;--> statement-breakpoint
DROP TABLE `file_milestone_corrections`;--> statement-breakpoint
ALTER TABLE `__new_file_milestone_corrections` RENAME TO `file_milestone_corrections`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `file_milestone_corrections_milestone_created_idx` ON `file_milestone_corrections` (`milestone_id`,`created_at`);