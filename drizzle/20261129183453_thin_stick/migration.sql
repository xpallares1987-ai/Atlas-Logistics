CREATE TABLE `barge_rotations` (
	`id` text PRIMARY KEY,
	`rotation_number` text NOT NULL UNIQUE,
	`barge_id` text NOT NULL,
	`corridor_id` text NOT NULL,
	`origin_terminal` text NOT NULL,
	`destination_terminal` text NOT NULL,
	`scheduled_departure` text NOT NULL,
	`scheduled_arrival` text NOT NULL,
	`current_water_gauge_reading_meters` real DEFAULT 2.1 NOT NULL,
	`is_low_water_restricted` integer DEFAULT false NOT NULL,
	`allocated_teu` integer DEFAULT 0 NOT NULL,
	`max_permissible_teu` integer NOT NULL,
	`status` text DEFAULT 'PLANNED' NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_barge_rotations_barge_id_inland_barges_id_fk` FOREIGN KEY (`barge_id`) REFERENCES `inland_barges`(`id`),
	CONSTRAINT `fk_barge_rotations_corridor_id_inland_waterway_corridors_id_fk` FOREIGN KEY (`corridor_id`) REFERENCES `inland_waterway_corridors`(`id`)
);
--> statement-breakpoint
CREATE TABLE `inland_barges` (
	`id` text PRIMARY KEY,
	`eni_number` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`barge_type` text NOT NULL,
	`max_teu_capacity` integer NOT NULL,
	`deadweight_tonnes` real NOT NULL,
	`empty_draught_meters` real DEFAULT 0.85 NOT NULL,
	`max_laden_draught_meters` real DEFAULT 3.2 NOT NULL,
	`air_draught_empty_meters` real DEFAULT 6.5 NOT NULL,
	`operating_corridor_id` text,
	`status` text DEFAULT 'AVAILABLE' NOT NULL,
	`created_at` text NOT NULL,
	CONSTRAINT `fk_inland_barges_operating_corridor_id_inland_waterway_corridors_id_fk` FOREIGN KEY (`operating_corridor_id`) REFERENCES `inland_waterway_corridors`(`id`)
);
--> statement-breakpoint
CREATE TABLE `inland_waterway_corridors` (
	`id` text PRIMARY KEY,
	`code` text NOT NULL UNIQUE,
	`name` text NOT NULL,
	`river_name` text NOT NULL,
	`origin_port_code` text NOT NULL,
	`destination_port_code` text NOT NULL,
	`reference_gauge_station` text NOT NULL,
	`normal_gauge_draught_meters` real DEFAULT 2.5 NOT NULL,
	`critical_low_water_draught_meters` real DEFAULT 1.5 NOT NULL,
	`max_barge_length_meters` integer DEFAULT 135 NOT NULL,
	`max_barge_beam_meters` real DEFAULT 11.45 NOT NULL,
	`distance_km` real NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `intermodal_dispatch_orders` (
	`id` text PRIMARY KEY,
	`dispatch_order_number` text NOT NULL UNIQUE,
	`tenant_id` text NOT NULL,
	`shipment_id` text NOT NULL,
	`shipment_reference` text NOT NULL,
	`selected_corridor_type` text NOT NULL,
	`origin_location` text NOT NULL,
	`destination_location` text NOT NULL,
	`container_number` text NOT NULL,
	`total_teu` integer DEFAULT 1 NOT NULL,
	`cargo_gross_weight_kg` real NOT NULL,
	`pre_carriage_drayage_distance_km` real DEFAULT 0 NOT NULL,
	`main_haul_distance_km` real NOT NULL,
	`on_carriage_drayage_distance_km` real DEFAULT 0 NOT NULL,
	`total_transit_time_hours` real NOT NULL,
	`total_freight_cost_eur` real NOT NULL,
	`total_co2e_emissions_kg` real NOT NULL,
	`co2e_savings_percent_vs_road` real DEFAULT 0 NOT NULL,
	`assigned_train_consist_id` text,
	`assigned_barge_rotation_id` text,
	`status` text DEFAULT 'CONFIRMED' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text,
	CONSTRAINT `fk_intermodal_dispatch_orders_tenant_id_companies_id_fk` FOREIGN KEY (`tenant_id`) REFERENCES `companies`(`id`),
	CONSTRAINT `fk_intermodal_dispatch_orders_assigned_train_consist_id_rail_train_consists_id_fk` FOREIGN KEY (`assigned_train_consist_id`) REFERENCES `rail_train_consists`(`id`),
	CONSTRAINT `fk_intermodal_dispatch_orders_assigned_barge_rotation_id_barge_rotations_id_fk` FOREIGN KEY (`assigned_barge_rotation_id`) REFERENCES `barge_rotations`(`id`)
);
