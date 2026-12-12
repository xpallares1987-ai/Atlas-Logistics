/**
 * @file types.ts
 * @description Shared TypeScript interfaces, Zod schemas, and currency mapper for Freight Quotes & Rates.
 * @module @atlas/routes/quotes/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { quotes } from "../../db/schema/index.js";
import { fromCents } from "../../lib/money.js";
import { z } from "zod";
import {
  previewRates,
  bulkImportRates,
} from "../../services/rate-ingestion.service.js";
import { type DrayageQuotePayload } from "../../services/booking-lifecycle.service.js";

/** Fields staff may change on an existing quote (audit finding M1). */
export const QuoteUpdateSchema = z
  .object({
    customerId: z.string().min(1),
    originLocationId: z.string().min(1).nullable(),
    destinationLocationId: z.string().min(1).nullable(),
    equipment: z.string().min(1),
    buyRateTotal: z.number().finite().nonnegative(),
    sellMargin: z.number().finite(),
    sellRateTotal: z.number().finite().nonnegative(),
    status: z.enum(["DRAFT", "SENT", "ACCEPTED", "REJECTED", "EXPIRED"]),
    validTo: z.union([z.string().datetime(), z.string().date()]),
  })
  .partial()
  .strict();

export interface RatesQuerystring {
  origin?: string;
  destination?: string;
  containerType?: string;
}

/**
 * Quotes store integer cents; the API keeps returning major units under the
 * original field names (buyRateTotal, sellMargin, sellRateTotal).
 */
export function quoteToApi(row: typeof quotes.$inferSelect) {
  const { buyRateTotalCents, sellMarginCents, sellRateTotalCents, ...rest } =
    row;
  return {
    ...rest,
    buyRateTotal: fromCents(buyRateTotalCents),
    sellMargin: fromCents(sellMarginCents),
    sellRateTotal: fromCents(sellRateTotalCents),
  };
}

export interface AnalyticsQuerystring {
  origin?: string;
  destination?: string;
}

export interface CompareBody {
  origin?: string;
  destination?: string;
  containerType?: string;
}

export interface CreateQuoteBody {
  customerId?: string;
  quoteNumber: string;
  originLocationId?: string;
  destinationLocationId?: string;
  equipment?: string;
  buyRateTotal?: number;
  sellMargin?: number;
  sellRateTotal?: number;
  status?: string;
  validTo: string | Date;
}

export interface QuoteParams {
  id: string;
}

export interface AcceptAndBookBody {
  quoteNumber?: string;
  customerId?: string;
  originLocationId?: string;
  destinationLocationId?: string;
  equipment?: string;
  buyRateTotal?: number;
  sellMargin?: number;
  sellRateTotal?: number;
  rateAmount?: number;
  validTo?: string | Date;
  origin?: string;
  destination?: string;
  carrier?: string;
  commodityDescription?: string;
  commodity?: string;
  grossWeightKg?: number;
  weight?: number;
  shipperName?: string;
  consigneeName?: string;
  currency?: string;
  paymentMode?: "ESCROW_SMART_CONTRACT" | "NET_30_CREDIT";
  transitDays?: number;
  drayageQuote?: DrayageQuotePayload | string | null;
  haulierAddressId?: string | null;
  drayageDestinationAddressId?: string | null;
  vesselName?: string;
  voyageNumber?: string;
  containerNumber?: string;
  sealNumber?: string;
}

export interface ConvertToBookingBody {
  origin?: string;
  destination?: string;
  carrier?: string;
  serviceType?: string;
  equipment?: string;
  commodity?: string;
  grossWeightKg?: number;
  weight?: number;
  shipperName?: string;
  consigneeName?: string;
  currency?: string;
  transitDays?: number;
  poId?: string;
  poNumber?: string;
  poLineItemIds?: string[];
  incoterm?: string;
}

export interface GeneratePdfBody {
  quoteNumber?: string;
  customer?: string;
  origin?: string;
  destination?: string;
  carrier?: string;
  equipment?: string;
  buyRateTotal?: number;
  sellMargin?: number;
  sellRateTotal?: number;
  currency?: string;
  validTo?: string;
  serviceLine?: string;
  transitDays?: number;
}

export interface PreviewRatesBody {
  rows?: Parameters<typeof previewRates>[0];
  defaultCarrier?: string;
}

export type BulkImportRatesBody = Partial<
  Parameters<typeof bulkImportRates>[0]
>;

export interface ImportBatchesQuery {
  limit?: string;
}

export interface UnlocodeLookupQuery {
  q?: string;
}
