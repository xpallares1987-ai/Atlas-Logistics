/**
 * @file types.ts
 * @description Shared Zod validation schemas and query contracts for EDI gateway handlers.
 * @module @atlas/routes/edi/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { z } from "zod";

export const inboundSchema = z.object({
  rawPayload: z.string().min(10, "EDI payload must be at least 10 characters"),
});

export const generateSchema = z.object({
  format: z.enum(["IFTMIN", "204", "304", "310", "315", "IFTSTA"]),
  bookingReference: z.string().min(1),
  partnerId: z.string().optional(),
  senderId: z.string().optional(),
  receiverId: z.string().optional(),
  instructionData: z.record(z.string(), z.unknown()),
});

export interface DesadvGenerateQuery {
  senderId?: string;
  receiverId?: string;
}
