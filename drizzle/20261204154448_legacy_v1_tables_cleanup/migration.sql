-- Drops the 22 superseded v1 tables (cargo_equip_*, party_crm_*,
-- shipment_exec_*, tracking_*, transport_plan_*, work_mgmt_*) that old
-- development databases may still hold. No migration creates them and no
-- schema module declares them; the remediation seed used to drop them on
-- every run. On any database built from migrations this does nothing.
PRAGMA foreign_keys=OFF;--> statement-breakpoint
DROP TABLE IF EXISTS `cargo_equip_equipment_allocations`;--> statement-breakpoint
DROP TABLE IF EXISTS `cargo_equip_equipment_seals`;--> statement-breakpoint
DROP TABLE IF EXISTS `cargo_equip_equipments`;--> statement-breakpoint
DROP TABLE IF EXISTS `cargo_equip_goods_items`;--> statement-breakpoint
DROP TABLE IF EXISTS `cargo_equip_packages`;--> statement-breakpoint
DROP TABLE IF EXISTS `party_crm_addresses`;--> statement-breakpoint
DROP TABLE IF EXISTS `party_crm_contacts`;--> statement-breakpoint
DROP TABLE IF EXISTS `party_crm_external_identifiers`;--> statement-breakpoint
DROP TABLE IF EXISTS `party_crm_parties`;--> statement-breakpoint
DROP TABLE IF EXISTS `party_crm_relationships`;--> statement-breakpoint
DROP TABLE IF EXISTS `party_crm_roles`;--> statement-breakpoint
DROP TABLE IF EXISTS `shipment_exec_assignments`;--> statement-breakpoint
DROP TABLE IF EXISTS `shipment_exec_party_roles`;--> statement-breakpoint
DROP TABLE IF EXISTS `shipment_exec_references`;--> statement-breakpoint
DROP TABLE IF EXISTS `tracking_estimate_revisions`;--> statement-breakpoint
DROP TABLE IF EXISTS `tracking_milestone_plans`;--> statement-breakpoint
DROP TABLE IF EXISTS `tracking_milestones`;--> statement-breakpoint
DROP TABLE IF EXISTS `tracking_operational_events`;--> statement-breakpoint
DROP TABLE IF EXISTS `transport_plan_route_stops`;--> statement-breakpoint
DROP TABLE IF EXISTS `transport_plan_transport_legs`;--> statement-breakpoint
DROP TABLE IF EXISTS `work_mgmt_task_dependencies`;--> statement-breakpoint
DROP TABLE IF EXISTS `work_mgmt_tasks`;--> statement-breakpoint
PRAGMA foreign_keys=ON;
