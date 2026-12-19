/**
 * @file shipments.schemas.ts
 * @description Zod request schemas for the operational shipment routes.
 * @module @atlas/api/routes/shipments.schemas
 * @see src/routes/shipments.routes.ts
 */
import { z } from "zod";

/**
 * Shipment id path parameter. Real ids come in several shapes (`s-<epoch>`
 * from the create route, `shp_*`, `sh-*`, `sh_demo_01`, UUIDs), so the
 * pattern accepts any id-safe token instead of a single prefix, and still
 * rejects separators, dots and encoded characters.
 */
export const ShipmentIdParamsSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
});
