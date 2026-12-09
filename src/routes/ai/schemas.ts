/**
 * @file schemas.ts
 * @description Shared Zod validation schemas, BullMQ queue handle, and metadata helper for AI Copilot routes.
 * @module @atlas/api/routes/ai/schemas
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { z } from "zod";
import { Queue } from "bullmq";
import { redis, USE_MOCK } from "../../config/redis.js";

export const aiQueue = USE_MOCK
  ? null
  : new Queue("ai-tasks", { connection: redis });

export const taskSchema = z.object({
  prompt: z.string().min(1),
  shipmentId: z.string(),
  documentUrl: z.string(),
});

export const configureKeySchema = z.object({
  // Letters, digits, "-", "_" and "." only: the key is written as one line of
  // .env.local, so a newline or "=" would let the caller set other variables.
  apiKey: z
    .string()
    .trim()
    .min(10)
    .max(256)
    .regex(/^[A-Za-z0-9._-]+$/, "API key contains invalid characters"),
  persistToEnvLocal: z.boolean().default(true),
});

export const chatSchema = z.object({
  message: z.string().min(1),
  shipmentId: z.string().optional(),
  context: z
    .object({
      shipmentId: z.string().optional(),
    })
    .optional(),
  model: z.enum(["gemini-2.5-flash", "gemini-2.5-flash-lite"]).optional(),
  bypassCache: z.boolean().optional(),
});

export const fmcDisputeDraftSchema = z.object({
  invoiceId: z.string().optional(),
  shipmentId: z.string().default("sh_demo_01"),
  disputeReason: z.string().optional(),
  bypassCache: z.boolean().optional(),
});

export const stowageAuditSchema = z.object({
  containerId: z.string().default("cnt_msku_9284712"),
  shipmentId: z.string().default("sh_demo_01"),
  bypassCache: z.boolean().optional(),
});

export const dcsaCustomsCheckSchema = z.object({
  bookingId: z.string().optional(),
  shipmentId: z.string().default("sh_demo_01"),
  commodityDescription: z.string().optional(),
  bypassCache: z.boolean().optional(),
});

export const ucp600AuditSchema = z.object({
  instrumentId: z.string().optional(),
  shipmentId: z.string().default("sh_demo_01"),
  bypassCache: z.boolean().optional(),
});

export const extractDocumentSchema = z.object({
  docType: z
    .enum(["INVOICE", "PACKING_LIST", "TRANSPORT", "DECLARATION"])
    .optional(),
  shipmentId: z.string().default("sh_demo_01"),
  rawText: z.string().optional(),
  mimeType: z.string().optional(),
  base64Data: z.string().optional(),
  bypassCache: z.boolean().optional(),
});

export const executiveBriefingSchema = z.object({
  bypassCache: z.boolean().optional(),
});

export const semanticSearchSchema = z.object({
  query: z.string().min(2),
  candidates: z
    .array(
      z.object({
        id: z.string(),
        title: z.string(),
        category: z.string().optional(),
        text: z.string(),
      }),
    )
    .optional(),
  topK: z.number().min(1).max(20).default(5),
});

export function parseMetadataObj(raw: unknown): Record<string, unknown> {
  if (!raw) return {};
  if (typeof raw === "object") return { ...(raw as Record<string, unknown>) };
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  }
  return {};
}
