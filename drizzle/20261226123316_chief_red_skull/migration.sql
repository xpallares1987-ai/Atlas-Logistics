CREATE TABLE `einvoicing_profiles` (
	`company_id` text PRIMARY KEY,
	`prior_year_vat_turnover_eur` real,
	`entity_kind` text,
	`updated_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) NOT NULL,
	`updated_by` text,
	CONSTRAINT `fk_einvoicing_profiles_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE CASCADE,
	CONSTRAINT "einvoicing_profiles_turnover_nonnegative" CHECK("prior_year_vat_turnover_eur" IS NULL OR "prior_year_vat_turnover_eur" >= 0),
	CONSTRAINT "einvoicing_profiles_entity_kind_enum" CHECK("entity_kind" IS NULL OR "entity_kind" IN ('LEGAL_ENTITY', 'INDIVIDUAL', 'INCOME_ATTRIBUTION'))
);
