/**
 * @file shipment360.projector.ts
 * @description Barrel re-exporting Shipment360 read models, outbox projectors, and queries.
 * @module scm/contexts/operational-intelligence/shipment360
 * @see docs/architecture/README.md
 */

import { registerShipment360Projectors } from "./shipment360/projectors.js";

export type { Shipment360ReadModel } from "./shipment360/types.js";
export { registerShipment360Projectors } from "./shipment360/projectors.js";
export {
  enrichShipment360Model,
  getShipment360ReadModel,
} from "./shipment360/queries.js";

// Auto-register projectors on module load
registerShipment360Projectors();
