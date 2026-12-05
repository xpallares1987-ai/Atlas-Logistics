/**
 * @file operational-core.context.ts
 * @description Barrel re-exporting Operational Core domain types, commands, subscribers,
 * and Shipment360 projections (`operational-core/core/`).
 * @module @atlas/scm/contexts/operational-core
 */

export type {
  OperationalShipmentRecord,
  OperationalRoutePlanRecord,
  Shipment360OperationalModel,
  OperationalAuditStep,
} from "./core/types.js";

export {
  createOperationalShipment,
  updateOperationalShipment,
  createInitialRoutePlan,
  registerOperationalSubscribers,
} from "./core/commands-and-subscribers.js";

export {
  getOperationalShipmentById,
  getShipment360OperationalModel,
  getOperationalAuditTrail,
} from "./core/projections-and-audit.js";
