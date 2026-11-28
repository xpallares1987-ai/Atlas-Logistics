CREATE TABLE `rail_terminal_slots` (
	`id` text PRIMARY KEY NOT NULL,
	`slot_reference` text NOT NULL,
	`terminal_id` text NOT NULL,
	`train_consist_id` text,
	`transport_mode` text DEFAULT 'DRAYAGE_TRUCK' NOT NULL,
	`direction` text DEFAULT 'GATE_IN' NOT NULL,
	`slot_time` text NOT NULL,
	`status` text DEFAULT 'RESERVED' NOT NULL,
	`container_iso_code` text NOT NULL,
	`booking_reference` text NOT NULL,
	`drayage_haulier` text,
	`tractor_plate` text,
	`trailer_plate` text,
	`driver_name` text,
	`driver_license` text,
	`assigned_track_or_lane` text,
	`gross_mass_kg` real DEFAULT 0 NOT NULL,
	`seal_number` text,
	`actual_gate_in_time` text,
	`actual_gate_out_time` text,
	`remarks` text,
	`created_at` text NOT NULL,
	`updated_at` text,
	FOREIGN KEY (`terminal_id`) REFERENCES `rail_terminals`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`train_consist_id`) REFERENCES `rail_train_consists`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rail_terminal_slots_slot_reference_unique` ON `rail_terminal_slots` (`slot_reference`);
--> statement-breakpoint
ALTER TABLE `road_consignments` ADD `ecmr_signatures_data` text;
--> statement-breakpoint
ALTER TABLE `road_consignments` ADD `signature_chain_sha256` text;
--> statement-breakpoint
ALTER TABLE `road_consignments` ADD `inspection_qr_token` text;
--> statement-breakpoint
ALTER TABLE `road_consignments` ADD `carrier_reservations` text;
--> statement-breakpoint
ALTER TABLE `road_consignments` ADD `consignee_remarks` text;
