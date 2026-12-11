ALTER TABLE `quotes` ADD `converted_booking_id` text;--> statement-breakpoint
ALTER TABLE `quotes` ADD `converted_at` integer;--> statement-breakpoint
ALTER TABLE `quotes` ADD `locked_rate_snapshot_json` text;--> statement-breakpoint
ALTER TABLE `bookings` ADD `quote_id` text REFERENCES quotes(id) ON DELETE RESTRICT;--> statement-breakpoint
ALTER TABLE `bookings` ADD `shipment_id` text REFERENCES shipments(id) ON DELETE RESTRICT;--> statement-breakpoint
CREATE INDEX `idx_quotes_converted_booking_id` ON `quotes` (`converted_booking_id`);--> statement-breakpoint
CREATE INDEX `idx_bookings_quote_id` ON `bookings` (`quote_id`);--> statement-breakpoint
CREATE INDEX `idx_bookings_shipment_id` ON `bookings` (`shipment_id`);