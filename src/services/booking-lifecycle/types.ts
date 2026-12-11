/**
 * @file types.ts
 * @description Shared TypeScript interfaces and Drizzle row aliases for multimodal booking lifecycle management.
 * @module @atlas/api/services/booking-lifecycle/types
 * @see {@link docs/adr/0014-rate-comparer-port-drayage-booking-dispatch.md}
 */

import { addresses, addressContacts } from "../../db/schema/core.js";
import { customsDeclarations } from "../../db/schema/operations.js";
import { shipmentEventLogs } from "../../db/schema/audit.js";
import type {
  BlAddressInput,
  BlContactInput,
  FormattedBlBox,
} from "@atlas/shared";

export type { BlAddressInput, BlContactInput };

export type AddressRow = typeof addresses.$inferSelect;
export type AddressContactRow = typeof addressContacts.$inferSelect;
export type ShipmentEventLogRow = typeof shipmentEventLogs.$inferSelect;
export type CustomsDeclarationRow = typeof customsDeclarations.$inferSelect;

export interface BlPartiesBoxesSnapshot {
  shipper: FormattedBlBox;
  consignee: FormattedBlBox;
  notify: FormattedBlBox;
  agent: FormattedBlBox;
}

export type BlPartiesSnapshotInput =
  BlPartiesBoxesSnapshot | Record<string, unknown>;

export interface BookingCommodityItem {
  description: string;
  grossWeightKg: number;
}

export interface DrayageQuotePayload {
  destinationAddressId?: string | null;
  haulierAddressId?: string | null;
  distanceKm?: number;
  baseRate?: number;
  baseRateEuro?: number;
  fuelSurcharge?: number;
  fuelSurchargeEuro?: number;
  tollsCost?: number;
  tollsEurovignette?: number;
  extraSurcharges?: number;
  subtotalCost?: number;
  subtotalNet?: number;
  profitMargin?: number;
  totalGrossCost?: number;
  totalGross?: number;
  currency?: string;
  co2WtwKg?: number;
  conventionalDieselKgCO2e?: number;
  co2TtwKg?: number;
  co2WteKg?: number;
  emissionsIntensityFactor?: number;
  isDangerousGoods?: boolean;
  requiresGenset?: boolean;
  [key: string]: unknown;
}

export interface BookingCargoDetails {
  carrier?: string;
  commodity?: string;
  commodities?: BookingCommodityItem[];
  weightKg?: number;
  weight?: number;
  poNumber?: string;
  incoterm?: string;
  rateAmount?: number;
  currency?: string;
  transitDays?: number;
  customerName?: string;
  consigneeName?: string;
  carrierBookingNumber?: string | null;
  shipmentId?: string | null;
  trackingNumber?: string | null;
  blDocumentId?: string | null;
  blReference?: string | null;
  containerNumber?: string | null;
  sealNumber?: string | null;
  confirmedAt?: string | null;
  drayageQuote?: DrayageQuotePayload | null;
  drayageOrderId?: string | null;
  haulierAddressId?: string | null;
  drayageDestinationAddressId?: string | null;
  customsDeclarationId?: string | null;
  cancelReason?: string;
  cancelledAt?: string;
  [key: string]: unknown;
}

export interface MaterializedDrayageOrderSummary {
  id: string;
  orderNumber: string;
  status: string;
  originTerminal: string;
  destination: string;
  haulier: string;
  distanceKm: number;
  totalGrossCost: number;
  currency: string;
  co2WtwKg: number;
}

export interface MaterializedCustomsDeclarationSummary {
  id: string;
  shipmentId: string;
  duaNumber: string | null;
  blNumber: string;
  status: string;
  customsValue: number;
  totalPayable: number;
  brokerName: string;
}

export interface CreateBookingInput {
  referenceNumber?: string;
  bookingReference?: string;
  customerId?: string;
  quoteId?: string | null;
  customerName?: string;
  consigneeName?: string;
  origin: string;
  destination: string;
  carrier?: string;
  serviceType?: string;
  equipment?: string;
  vessel?: string;
  voyage?: string;
  commodity?: string;
  commodities?: BookingCommodityItem[];
  weight?: number;
  poNumber?: string;
  incoterm?: string;
  rateAmount?: number;
  currency?: string;
  transitDays?: number;
  estimatedDeparture?: string | number | Date;
  status?: string;

  // Addresses Hub Integration
  shipperAddressId?: string;
  consigneeAddressId?: string;
  notifyAddressId?: string;
  dischargeAgentAddressId?: string;
  isToOrder?: boolean;
  orderOf?: string;
  blPartiesSnapshot?: BlPartiesSnapshotInput | null;

  // Drayage Port-to-Door Integration
  drayageQuote?: DrayageQuotePayload | null;
  haulierAddressId?: string;
  drayageDestinationAddressId?: string;
}

export interface ConfirmBookingInput {
  carrierBookingNumber?: string;
  bookingNumber?: string;
  vesselName?: string;
  voyageNumber?: string;
  containerNumber?: string;
  sealNumber?: string;
  cutOffDate?: string;
  incoterm?: string;
  shipperName?: string;
  consigneeName?: string;

  // Addresses Hub Integration
  shipperAddressId?: string;
  consigneeAddressId?: string;
  notifyAddressId?: string;
  dischargeAgentAddressId?: string;
  isToOrder?: boolean;
  orderOf?: string;
  blPartiesSnapshot?: BlPartiesSnapshotInput | null;

  // Drayage Port-to-Door Integration
  haulierAddressId?: string;
  drayageDestinationAddressId?: string;
}
