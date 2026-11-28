CREATE TABLE `union_registry_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`account_identifier` text NOT NULL,
	`account_type` text DEFAULT 'MARITIME_OPERATOR_HOLDING_ACCOUNT' NOT NULL,
	`operator_company_id` text NOT NULL,
	`administering_member_state` text NOT NULL,
	`administering_authority_name` text DEFAULT 'Oficina Española del Cambio Climático (MITECO)' NOT NULL,
	`authorized_representative_name` text NOT NULL,
	`authorized_representative_email` text NOT NULL,
	`eua_active_balance_tonnes` real DEFAULT 0 NOT NULL,
	`eua_reserved_balance_tonnes` real DEFAULT 0 NOT NULL,
	`eua_surrendered_total_tonnes` real DEFAULT 0 NOT NULL,
	`compliance_status` text DEFAULT 'COMPLIANT' NOT NULL,
	`registry_status` text DEFAULT 'ACTIVE_OPEN' NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`operator_company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `union_registry_accounts_account_identifier_unique` ON `union_registry_accounts` (`account_identifier`);
--> statement-breakpoint
CREATE TABLE `union_registry_transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_reference` text NOT NULL,
	`transaction_type` text NOT NULL,
	`source_account_id` text NOT NULL,
	`destination_account_id` text NOT NULL,
	`voyage_id` text,
	`reporting_year` integer NOT NULL,
	`eua_amount_tonnes` real NOT NULL,
	`eua_unit_price_eur` real DEFAULT 75 NOT NULL,
	`total_financial_value_eur` real NOT NULL,
	`execution_status` text DEFAULT 'EXECUTED_SETTLED' NOT NULL,
	`xml_audit_digest_sha256` text NOT NULL,
	`xml_payload_content` text,
	`settled_at` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`source_account_id`) REFERENCES `union_registry_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`voyage_id`) REFERENCES `marine_voyages`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `union_registry_transactions_transaction_reference_unique` ON `union_registry_transactions` (`transaction_reference`);
