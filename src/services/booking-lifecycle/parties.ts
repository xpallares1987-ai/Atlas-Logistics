/**
 * @file parties.ts
 * @description Bill of Lading party snapshot resolution and booking payload normalization helpers.
 * @module @atlas/api/services/booking-lifecycle/parties
 * @see {@link docs/adr/0014-rate-comparer-port-drayage-booking-dispatch.md}
 */

import { db } from "../../db/index.js";
import { bookings } from "../../db/schema/operations.js";
import { addresses, addressContacts } from "../../db/schema/core.js";
import {
  formatAllBlBoxes,
  type BlAddressInput,
  type BlContactInput,
} from "@atlas/shared";
import { eq } from "drizzle-orm";
import type {
  AddressContactRow,
  AddressRow,
  BlPartiesSnapshotInput,
  BookingCargoDetails,
  BookingCommodityItem,
} from "./types.js";

function toBlAddressInput(addr: AddressRow | null): BlAddressInput | undefined {
  if (!addr) return undefined;
  return {
    companyName: addr.companyName,
    tradeName: addr.tradeName ?? undefined,
    taxId: addr.taxId ?? undefined,
    street1: addr.street1,
    street2: addr.street2 ?? undefined,
    zipCode: addr.zipCode,
    city: addr.city,
    federalState: addr.federalState ?? undefined,
    country: addr.country,
    unLocode: addr.unLocode ?? undefined,
  };
}

function toBlContactInput(
  contact: AddressContactRow | null,
): BlContactInput | undefined {
  if (!contact) return undefined;
  return {
    fullName: contact.fullName,
    email: contact.email ?? undefined,
    phone: contact.phone ?? undefined,
    roleCategory: contact.roleCategory ?? undefined,
  };
}

// ============================================================================
// 2. SCHEMA GUARD & B/L PARTY RESOLUTION
// ============================================================================

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function resolveBlPartiesSnapshot(
  params: {
    shipperAddressId?: string;
    consigneeAddressId?: string;
    notifyAddressId?: string;
    dischargeAgentAddressId?: string;
    isToOrder?: boolean;
    orderOf?: string;
    fallbackShipperName?: string;
    fallbackConsigneeName?: string;
  },
  dbClient: typeof db | DbTransaction = db,
) {
  let shipperAddr: AddressRow | null = null;
  let shipperContact: AddressContactRow | null = null;
  let consigneeAddr: AddressRow | null = null;
  let consigneeContact: AddressContactRow | null = null;
  let notifyAddr: AddressRow | null = null;
  let notifyContact: AddressContactRow | null = null;
  let agentAddr: AddressRow | null = null;
  let agentContact: AddressContactRow | null = null;

  if (params.shipperAddressId) {
    const res = await dbClient
      .select()
      .from(addresses)
      .where(eq(addresses.id, params.shipperAddressId))
      .limit(1);
    if (res[0]) {
      shipperAddr = res[0];
      const contacts = await dbClient
        .select()
        .from(addressContacts)
        .where(eq(addressContacts.addressId, res[0].id));
      shipperContact = contacts.find((c) => c.isPrimary) || contacts[0] || null;
    }
  }

  if (params.consigneeAddressId) {
    const res = await dbClient
      .select()
      .from(addresses)
      .where(eq(addresses.id, params.consigneeAddressId))
      .limit(1);
    if (res[0]) {
      consigneeAddr = res[0];
      const contacts = await dbClient
        .select()
        .from(addressContacts)
        .where(eq(addressContacts.addressId, res[0].id));
      consigneeContact =
        contacts.find((c) => c.isPrimary) || contacts[0] || null;
    }
  }

  if (params.notifyAddressId) {
    const res = await dbClient
      .select()
      .from(addresses)
      .where(eq(addresses.id, params.notifyAddressId))
      .limit(1);
    if (res[0]) {
      notifyAddr = res[0];
      const contacts = await dbClient
        .select()
        .from(addressContacts)
        .where(eq(addressContacts.addressId, res[0].id));
      notifyContact = contacts.find((c) => c.isPrimary) || contacts[0] || null;
    }
  }

  if (params.dischargeAgentAddressId) {
    const res = await dbClient
      .select()
      .from(addresses)
      .where(eq(addresses.id, params.dischargeAgentAddressId))
      .limit(1);
    if (res[0]) {
      agentAddr = res[0];
      const contacts = await dbClient
        .select()
        .from(addressContacts)
        .where(eq(addressContacts.addressId, res[0].id));
      agentContact = contacts.find((c) => c.isPrimary) || contacts[0] || null;
    }
  }

  return formatAllBlBoxes({
    shipper:
      toBlAddressInput(shipperAddr) ||
      (params.fallbackShipperName
        ? {
            companyName: params.fallbackShipperName,
            street1: "",
            zipCode: "",
            city: "",
            country: "ES",
          }
        : undefined),
    shipperContact: toBlContactInput(shipperContact),
    consignee:
      toBlAddressInput(consigneeAddr) ||
      (params.fallbackConsigneeName
        ? {
            companyName: params.fallbackConsigneeName,
            street1: "",
            zipCode: "",
            city: "",
            country: "NL",
          }
        : undefined),
    consigneeContact: toBlContactInput(consigneeContact),
    isToOrder: params.isToOrder,
    orderOf: params.orderOf,
    notify: toBlAddressInput(notifyAddr),
    notifyContact: toBlContactInput(notifyContact),
    agent: toBlAddressInput(agentAddr),
    agentContact: toBlContactInput(agentContact),
  });
}

export function parseCargoDetails(
  raw: string | null | undefined,
): BookingCargoDetails {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const items: BookingCommodityItem[] = parsed.map((entry) => {
        const record =
          entry && typeof entry === "object"
            ? (entry as Record<string, unknown>)
            : {};
        return {
          description:
            typeof record.description === "string"
              ? record.description
              : "General Cargo",
          grossWeightKg: Number(record.grossWeightKg) || 0,
        };
      });
      const first = items[0];
      return {
        commodities: items,
        commodity: first?.description || "General Cargo",
        weightKg: items.reduce(
          (acc: number, item) => acc + (Number(item.grossWeightKg) || 0),
          0,
        ),
      };
    }
    if (parsed && typeof parsed === "object") {
      return parsed as BookingCargoDetails;
    }
    return {};
  } catch {
    return {};
  }
}

export function formatBookingRecord(b: typeof bookings.$inferSelect) {
  const details = parseCargoDetails(b.cargoDetails);
  const commodities =
    details.commodities ||
    (details.commodity
      ? [
          {
            description: details.commodity,
            grossWeightKg: details.weightKg || 12000,
          },
        ]
      : []);

  const weightVal =
    details.weightKg ||
    details.weight ||
    commodities[0]?.grossWeightKg ||
    12000;

  const parsedSnapshot = b.blPartiesSnapshot
    ? typeof b.blPartiesSnapshot === "string"
      ? JSON.parse(b.blPartiesSnapshot)
      : b.blPartiesSnapshot
    : null;

  return {
    ...b,
    shipperAddressId: b.shipperAddressId || null,
    consigneeAddressId: b.consigneeAddressId || null,
    notifyAddressId: b.notifyAddressId || null,
    dischargeAgentAddressId: b.dischargeAgentAddressId || null,
    isToOrder: !!b.isToOrder,
    orderOf: b.orderOf || null,
    blPartiesSnapshot: parsedSnapshot,
    customer:
      details.customerName ||
      (b.customerId === "c-1" ? "Demo Customer Ltd" : b.customerId),
    consignee: details.consigneeName || "Global Imports Consignee",
    carrier: details.carrier || "Maersk",
    commodity:
      details.commodity || commodities[0]?.description || "General Cargo",
    weightKg: weightVal,
    weight: weightVal,
    poNumber: details.poNumber || "",
    incoterm: details.incoterm || "FOB",
    rateAmount: details.rateAmount ?? 2450,
    currency: details.currency || "USD",
    transitDays: details.transitDays ?? 25,
    bookingNumber: details.carrierBookingNumber || b.referenceNumber,
    carrierBookingNumber: details.carrierBookingNumber || null,
    quoteId: b.quoteId || null,
    shipmentId: b.shipmentId || details.shipmentId || null,
    trackingNumber: details.trackingNumber || null,
    blDocumentId: details.blDocumentId || null,
    blReference: details.blReference || null,
    containerNumber: details.containerNumber || null,
    confirmedAt: details.confirmedAt || null,
    drayageQuote: details.drayageQuote || null,
    drayageOrderId: details.drayageOrderId || null,
    commodities,
    parsedCargoDetails: {
      ...details,
      carrier: details.carrier || "Maersk",
      incoterm: details.incoterm || "FOB",
      weight: weightVal,
      weightKg: weightVal,
      commodity:
        details.commodity || commodities[0]?.description || "General Cargo",
      shipmentTrackingNumber: details.trackingNumber || null,
      blReference: details.blReference || null,
      drayageQuote: details.drayageQuote || null,
    },
    containers: details.containerNumber
      ? [
          {
            containerNumber: details.containerNumber,
            sealNumber: details.sealNumber || "SL-99281",
            equipment: b.equipment || "40HC",
          },
        ]
      : [],
  };
}
