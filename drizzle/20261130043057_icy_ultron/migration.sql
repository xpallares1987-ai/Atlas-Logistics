CREATE TABLE `dynamic_fuel_indexes` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`index_code` text NOT NULL,
	`index_name` text NOT NULL,
	`fuel_type` text NOT NULL,
	`benchmark_source` text NOT NULL,
	`effective_date` text NOT NULL,
	`expiration_date` text,
	`index_value` text NOT NULL,
	`unit` text DEFAULT 'USD_PER_MT' NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `spot_carrier_bids` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`request_id` text NOT NULL,
	`carrier_id` text NOT NULL,
	`carrier_name` text NOT NULL,
	`carrier_scac` text,
	`total_buy_amount` text NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`exchange_rate` text DEFAULT '1.000000' NOT NULL,
	`transit_time_hours` integer NOT NULL,
	`reliability_score` text DEFAULT '0.9500' NOT NULL,
	`dynamic_surcharges_json` text,
	`valid_until` text NOT NULL,
	`status` text DEFAULT 'SUBMITTED' NOT NULL,
	`submitted_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	CONSTRAINT `fk_spot_carrier_bids_request_id_spot_rate_requests_id_fk` FOREIGN KEY (`request_id`) REFERENCES `spot_rate_requests`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `spot_rate_requests` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`station_code` text NOT NULL,
	`request_number` text NOT NULL UNIQUE,
	`shipper_id` text NOT NULL,
	`transport_mode` text NOT NULL,
	`origin_unlocode` text NOT NULL,
	`destination_unlocode` text NOT NULL,
	`equipment_type` text NOT NULL,
	`cargo_weight_kg` text NOT NULL,
	`cargo_volume_cbm` text NOT NULL,
	`commodity_desc` text,
	`hs_code` text,
	`etd_window_start` text NOT NULL,
	`etd_window_end` text NOT NULL,
	`bidding_expires_at` text NOT NULL,
	`target_rate_amount` text,
	`target_currency` text DEFAULT 'USD' NOT NULL,
	`max_budget_amount` text,
	`status` text DEFAULT 'OPEN_FOR_BIDS' NOT NULL,
	`awarded_bid_id` text,
	`awarded_at` text,
	`notes` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE TABLE `spot_rate_surcharges` (
	`id` text PRIMARY KEY,
	`tenant_id` text DEFAULT 'tenant-default' NOT NULL,
	`parent_type` text NOT NULL,
	`parent_id` text NOT NULL,
	`charge_code` text NOT NULL,
	`calculation_method` text NOT NULL,
	`rate_amount` text NOT NULL,
	`currency` text DEFAULT 'USD' NOT NULL,
	`dynamic_rules_json` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE INDEX `idx_fuel_indexes_code` ON `dynamic_fuel_indexes` (`tenant_id`,`index_code`);--> statement-breakpoint
CREATE INDEX `idx_fuel_indexes_dates` ON `dynamic_fuel_indexes` (`effective_date`,`expiration_date`);--> statement-breakpoint
CREATE INDEX `idx_fuel_indexes_type` ON `dynamic_fuel_indexes` (`fuel_type`);--> statement-breakpoint
CREATE INDEX `idx_spot_bids_request` ON `spot_carrier_bids` (`request_id`);--> statement-breakpoint
CREATE INDEX `idx_spot_bids_carrier` ON `spot_carrier_bids` (`tenant_id`,`carrier_id`);--> statement-breakpoint
CREATE INDEX `idx_spot_bids_status` ON `spot_carrier_bids` (`status`);--> statement-breakpoint
CREATE INDEX `idx_spot_bids_validity` ON `spot_carrier_bids` (`valid_until`);--> statement-breakpoint
CREATE INDEX `idx_spot_requests_tenant_station` ON `spot_rate_requests` (`tenant_id`,`station_code`);--> statement-breakpoint
CREATE INDEX `idx_spot_requests_status` ON `spot_rate_requests` (`tenant_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_spot_requests_lane` ON `spot_rate_requests` (`origin_unlocode`,`destination_unlocode`);--> statement-breakpoint
CREATE INDEX `idx_spot_requests_bidding_expiry` ON `spot_rate_requests` (`bidding_expires_at`);--> statement-breakpoint
CREATE INDEX `idx_spot_surcharges_parent` ON `spot_rate_surcharges` (`parent_type`,`parent_id`);--> statement-breakpoint
CREATE INDEX `idx_spot_surcharges_charge` ON `spot_rate_surcharges` (`charge_code`);