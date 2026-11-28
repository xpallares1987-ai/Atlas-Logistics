CREATE TABLE `green_baf_surcharges` (
	`id` text PRIMARY KEY NOT NULL,
	`shipment_id` text NOT NULL,
	`voyage_id` text NOT NULL,
	`bbl_number` text,
	`teu_count` real DEFAULT 1 NOT NULL,
	`container_count_40ft` real DEFAULT 0 NOT NULL,
	`ets_phase_in_rate` real DEFAULT 1 NOT NULL,
	`eua_price_eur_per_tonne` real DEFAULT 75 NOT NULL,
	`ets_impact_per_teu_eur` real NOT NULL,
	`fueleu_impact_per_teu_eur` real NOT NULL,
	`total_green_baf_per_teu_eur` real NOT NULL,
	`total_surcharge_eur` real NOT NULL,
	`invoice_id` text,
	`invoice_item_id` text,
	`settlement_status` text DEFAULT 'CALCULATED_PENDING' NOT NULL,
	`audit_reference` text NOT NULL,
	`settled_at` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `shipments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`voyage_id`) REFERENCES `marine_voyages`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_item_id`) REFERENCES `invoice_items`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `green_baf_surcharges_audit_reference_unique` ON `green_baf_surcharges` (`audit_reference`);
