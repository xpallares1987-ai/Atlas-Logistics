PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_einvoicing_profiles` (
	`company_id` text PRIMARY KEY,
	`prior_year_vat_turnover_eur` real,
	`entity_kind` text,
	`channel_mode` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_by` text,
	CONSTRAINT `fk_einvoicing_profiles_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE,
	CONSTRAINT "einvoicing_profiles_turnover_nonnegative" CHECK("prior_year_vat_turnover_eur" IS NULL OR "prior_year_vat_turnover_eur" >= 0),
	CONSTRAINT "einvoicing_profiles_entity_kind_enum" CHECK("entity_kind" IS NULL OR "entity_kind" IN ('LEGAL_ENTITY', 'INDIVIDUAL', 'INCOME_ATTRIBUTION')),
	CONSTRAINT "einvoicing_profiles_channel_mode_enum" CHECK("channel_mode" IS NULL OR "channel_mode" IN ('SPFE', 'PRIVATE_PLATFORM', 'BOTH'))
);
--> statement-breakpoint
INSERT INTO `__new_einvoicing_profiles`(`company_id`, `prior_year_vat_turnover_eur`, `entity_kind`, `updated_at`, `updated_by`) SELECT `company_id`, `prior_year_vat_turnover_eur`, `entity_kind`, `updated_at`, `updated_by` FROM `einvoicing_profiles`;--> statement-breakpoint
DROP TABLE `einvoicing_profiles`;--> statement-breakpoint
ALTER TABLE `__new_einvoicing_profiles` RENAME TO `einvoicing_profiles`;--> statement-breakpoint
PRAGMA foreign_keys=ON;