CREATE TABLE `file_legs` (
	`id` text PRIMARY KEY,
	`file_id` text NOT NULL,
	`segment_id` text NOT NULL,
	`sequence` integer NOT NULL,
	`mode` text NOT NULL,
	`from_address_id` text,
	`to_address_id` text,
	`contracting_carrier_address_id` text,
	`performing_carrier_address_id` text,
	`transport_means_name` text,
	`transport_ref` text,
	`imo_number` text,
	`load_type` text,
	`proposed_from_link_id` text,
	`created_at` integer DEFAULT (strftime('%s', 'now')) NOT NULL,
	`updated_at` integer,
	`is_deleted` integer DEFAULT false NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`metadata` text,
	`tags` text,
	CONSTRAINT `fk_file_legs_file_id_shipment_files_id_fk` FOREIGN KEY (`file_id`) REFERENCES `shipment_files`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_file_legs_segment_id_file_phase_segments_id_fk` FOREIGN KEY (`segment_id`) REFERENCES `file_phase_segments`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_file_legs_from_address_id_addresses_id_fk` FOREIGN KEY (`from_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_file_legs_to_address_id_addresses_id_fk` FOREIGN KEY (`to_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_file_legs_contracting_carrier_address_id_addresses_id_fk` FOREIGN KEY (`contracting_carrier_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_file_legs_performing_carrier_address_id_addresses_id_fk` FOREIGN KEY (`performing_carrier_address_id`) REFERENCES `addresses`(`id`),
	CONSTRAINT `fk_file_legs_proposed_from_link_id_file_links_id_fk` FOREIGN KEY (`proposed_from_link_id`) REFERENCES `file_links`(`id`) ON DELETE SET NULL,
	CONSTRAINT "file_legs_mode" CHECK(mode IN ('SEA', 'AIR', 'ROAD', 'RAIL', 'BARGE')),
	CONSTRAINT "file_legs_load_type" CHECK(load_type IS NULL OR load_type IN ('FCL', 'LCL')),
	CONSTRAINT "file_legs_vessel_fields" CHECK(mode IN ('SEA','BARGE') OR (imo_number IS NULL AND load_type IS NULL))
);
--> statement-breakpoint
CREATE UNIQUE INDEX `idx_file_legs_file_sequence` ON `file_legs` (`file_id`,`sequence`);--> statement-breakpoint
CREATE INDEX `idx_file_legs_segment` ON `file_legs` (`segment_id`);--> statement-breakpoint
DROP TABLE `route_segments`;