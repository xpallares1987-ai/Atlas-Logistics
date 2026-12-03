-- Bring freshly migrated databases in line with src/db/schema/.
-- These columns and indexes were declared in the Drizzle schema (and so in the
-- snapshots) but no migration ever created them. Until now the app patched
-- them in at runtime (ensureBookingsColumns, ensureAddressesTables) or not at
-- all (the *_v2 SCM indexes). Existing databases that already got the columns
-- from that runtime code skip them: the migrator ignores "duplicate column".
ALTER TABLE `bookings` ADD `shipper_address_id` text REFERENCES `addresses`(`id`);
--> statement-breakpoint
ALTER TABLE `bookings` ADD `consignee_address_id` text REFERENCES `addresses`(`id`);
--> statement-breakpoint
ALTER TABLE `bookings` ADD `notify_address_id` text REFERENCES `addresses`(`id`);
--> statement-breakpoint
ALTER TABLE `bookings` ADD `discharge_agent_address_id` text REFERENCES `addresses`(`id`);
--> statement-breakpoint
ALTER TABLE `bookings` ADD `is_to_order` integer DEFAULT false;
--> statement-breakpoint
ALTER TABLE `bookings` ADD `order_of` text;
--> statement-breakpoint
ALTER TABLE `bookings` ADD `bl_parties_snapshot` text;
--> statement-breakpoint
ALTER TABLE `customs_facilities` ADD `address_id` text REFERENCES `addresses`(`id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `dcsa_subs_carrier_idx` ON `dcsa_event_subscriptions` (`carrier_code`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `dcsa_subs_status_idx` ON `dcsa_event_subscriptions` (`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `dcsa_events_type_idx` ON `dcsa_events_log` (`event_type`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `dcsa_events_bkg_idx` ON `dcsa_events_log` (`carrier_booking_reference`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `dcsa_events_eq_idx` ON `dcsa_events_log` (`equipment_reference`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `dcsa_events_scm_shp_idx` ON `dcsa_events_log` (`scm_linked_shipment_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_cargo_equip_cargos_shipment_id` ON `cargo_equip_cargos_v2` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_cargo_equip_alloc_cargo_id` ON `cargo_equip_equipment_allocations_v2` (`cargo_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_cargo_equip_alloc_equipment_id` ON `cargo_equip_equipment_allocations_v2` (`equipment_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_cargo_equip_seals_equipment_id` ON `cargo_equip_equipment_seals_v2` (`equipment_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_cargo_equip_equipments_number` ON `cargo_equip_equipments_v2` (`equipment_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracking_estimate_revisions_milestone` ON `tracking_estimate_revisions_v2` (`milestone_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_cargo_equip_goods_items_package_id` ON `cargo_equip_goods_items_v2` (`package_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_cargo_equip_goods_items_hs_code` ON `cargo_equip_goods_items_v2` (`hs_code`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracking_milestone_plans_subject` ON `tracking_milestone_plans_v2` (`subject_type`,`subject_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_tracking_milestones_plan_seq` ON `tracking_milestones_v2` (`milestone_plan_id`,`sequence`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracking_milestones_plan_type` ON `tracking_milestones_v2` (`milestone_plan_id`,`milestone_type`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracking_op_events_subject` ON `tracking_operational_events_v2` (`subject_type`,`subject_id`,`occurred_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_tracking_op_events_correlation` ON `tracking_operational_events_v2` (`correlation_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_cargo_equip_packages_cargo_id` ON `cargo_equip_packages_v2` (`cargo_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_transport_plan_route_plans_shipment_id` ON `transport_plan_route_plans_v2` (`shipment_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_transport_plan_route_stops_ver_seq` ON `transport_plan_route_stops_v2` (`route_version_id`,`sequence`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_transport_plan_route_versions_plan_ver` ON `transport_plan_route_versions_v2` (`route_plan_id`,`version_number`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_shipment_exec_shipments_org_lifecycle` ON `shipment_exec_shipments_v2` (`owning_organization_id`,`lifecycle`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_work_mgmt_task_dep_pred_succ` ON `work_mgmt_task_dependencies_v2` (`predecessor_task_id`,`successor_task_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_work_mgmt_tasks_subject` ON `work_mgmt_tasks_v2` (`subject_type`,`subject_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_work_mgmt_tasks_status_priority` ON `work_mgmt_tasks_v2` (`status`,`priority`,`deadline`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_work_mgmt_tasks_owner` ON `work_mgmt_tasks_v2` (`owner_team_id`,`owner_user_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_transport_plan_legs_ver_seq` ON `transport_plan_transport_legs_v2` (`route_version_id`,`sequence`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_transport_plan_legs_provider_party` ON `transport_plan_transport_legs_v2` (`provider_party_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_party_crm_parties_status` ON `party_crm_parties_v2` (`status`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_party_crm_parties_display_name` ON `party_crm_parties_v2` (`display_name`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_party_crm_addresses_party_id` ON `party_crm_addresses_v2` (`party_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_party_crm_addresses_location_id` ON `party_crm_addresses_v2` (`location_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_party_crm_contacts_party_id` ON `party_crm_contacts_v2` (`party_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_party_crm_ext_id_source_ext_ctx` ON `party_crm_external_identifiers_v2` (`source_system`,`external_id`,`context_scope`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_party_crm_ext_id_party_id` ON `party_crm_external_identifiers_v2` (`party_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_party_crm_rel_from_party` ON `party_crm_relationships_v2` (`from_party_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_party_crm_rel_to_party` ON `party_crm_relationships_v2` (`to_party_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_party_crm_roles_party_role` ON `party_crm_roles_v2` (`party_id`,`role`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_shipment_exec_assignments_shipment_id` ON `shipment_exec_assignments_v2` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_shipment_exec_assignments_team_user` ON `shipment_exec_assignments_v2` (`team_id`,`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_shipment_exec_party_roles_shipment_id` ON `shipment_exec_party_roles_v2` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_shipment_exec_party_roles_party_id` ON `shipment_exec_party_roles_v2` (`party_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_shipment_exec_refs_shipment_id` ON `shipment_exec_references_v2` (`shipment_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_shipment_exec_refs_type_value` ON `shipment_exec_references_v2` (`type`,`value`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_wf_engine_def_ver_num` ON `wf_engine_definition_versions_v2` (`workflow_definition_id`,`version_number`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_wf_engine_dep_def_pred_succ` ON `wf_engine_dependency_definitions_v2` (`workflow_version_id`,`predecessor_task_type_code`,`successor_task_type_code`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_wf_engine_inst_subject` ON `wf_engine_instances_v2` (`subject_type`,`subject_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_wf_engine_inst_status` ON `wf_engine_instances_v2` (`status`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_wf_engine_task_def_type` ON `wf_engine_task_definitions_v2` (`workflow_version_id`,`task_type_code`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_wf_engine_task_inst_wf_task` ON `wf_engine_task_instances_v2` (`workflow_instance_id`,`task_type_code`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_wf_engine_task_inst_task_id` ON `wf_engine_task_instances_v2` (`task_id`);
