-- Logs every shipment status change to audit_logs. The trigger used to be
-- created only by the seed (triggers.seed.ts), so a database that was migrated
-- but never seeded had no audit trail for status changes.
CREATE TRIGGER IF NOT EXISTS `trg_audit_shipment_status`
AFTER UPDATE OF `status` ON `shipments`
WHEN OLD.`status` != NEW.`status`
BEGIN
  INSERT INTO `audit_logs` (`table_name`, `record_id`, `action`, `old_data`, `new_data`)
  VALUES ('shipments', NEW.`id`, 'STATUS_CHANGE', OLD.`status`, NEW.`status`);
END;
