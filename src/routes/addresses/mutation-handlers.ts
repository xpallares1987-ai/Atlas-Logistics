/**
 * @file mutation-handlers.ts
 * @description Handlers for creating and updating master directory entities, duplicate checks, and contacts.
 * @module @atlas/api/routes/addresses/mutation-handlers
 * @see {@link docs/adr/0022-enterprise-freight-forwarding-organization-schema-and-governance.md}
 */

import { FastifyRequest, FastifyReply } from "fastify";
import { v4 as uuidv4 } from "uuid";
import { db } from "../../db/index.js";
import {
  addresses,
  addressContacts,
  companies,
  AddressType,
  ENTERPRISE_COMPANY_GROUPS,
  inferEnterpriseGroupId,
  canManageCorporateGroups,
  ContactRoleCategory,
  AddressVerificationStatus,
  AddressVerificationProvider,
} from "../../db/schema/index.js";
import { eq } from "drizzle-orm";
import {
  isCanonicalAddressTypeCode,
  requiresUnLocodeForAddressType,
  CANONICAL_ADDRESS_TYPE_CODES,
} from "@atlas/shared";
import { getCurrentTenant } from "../../lib/tenancy/tenancy-context.js";
import { addressGeocodingService } from "../../services/address-geocoding.service.js";
import {
  resolveCallerRole,
  calculateSimilarity,
  isValidUnLocode,
} from "./helpers.js";

export async function handleCreateAddress(
  request: FastifyRequest<{
    Body: Record<string, unknown>;
  }>,
  reply: FastifyReply,
) {
  try {
    const tenant = getCurrentTenant();
    const body = request.body || {};
    const rawAddressType = String(body.addressType || "")
      .trim()
      .toUpperCase();
    if (!isCanonicalAddressTypeCode(rawAddressType)) {
      return reply.code(400).send({
        error: "INVALID_ADDRESS_TYPE",
        message: `Invalid or legacy addressType '${String(body.addressType || "")}'. Must be one of the 25 canonical 3-letter taxonomy codes.`,
        allowedCodes: CANONICAL_ADDRESS_TYPE_CODES,
      });
    }
    const normalizedType = rawAddressType;

    if (requiresUnLocodeForAddressType(normalizedType)) {
      const unLocodeOk = await isValidUnLocode(
        body.unLocode as string | undefined,
      );
      if (!unLocodeOk) {
        return reply.code(400).send({
          error: "INVALID_UNLOCODE",
          message: `Address type '${normalizedType}' requires a valid 5-character UN/LOCODE present in the UNECE catalog.`,
        });
      }
    }

    const tenantId =
      (body.companyId as string) ||
      inferEnterpriseGroupId(
        body.companyName as string,
        normalizedType,
        tenant?.organizationId,
      );

    // Defensive guarantee that parent Enterprise Group exists in companies
    const existingGroup = await db
      .select()
      .from(companies)
      .where(eq(companies.id, tenantId))
      .limit(1);
    if (existingGroup.length === 0) {
      if (!canManageCorporateGroups(resolveCallerRole(request))) {
        return reply.code(403).send({
          error: "FORBIDDEN",
          message:
            "Creating a new Corporate Group requires Accounting, Controlling, or Admin permissions.",
        });
      }
      const knownDef = ENTERPRISE_COMPANY_GROUPS.find((g) => g.id === tenantId);
      await db
        .insert(companies)
        .values({
          id: tenantId,
          name:
            knownDef?.name ||
            (body.companyGroupName as string) ||
            (body.companyName as string) ||
            tenantId,
          groupCode:
            knownDef?.groupCode ||
            tenantId.replace(/^grp_/, "").substring(0, 6).toUpperCase(),
          sector: knownDef?.sector || "Global Logistics & Supply Chain",
          headquartersCountry:
            knownDef?.headquartersCountry || (body.country as string) || "ES",
          taxId: knownDef?.taxId || null,
          creditLimit: knownDef?.creditLimit || 1000000,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .onConflictDoNothing();
    }

    // Check existing addresses for duplicate detection
    const existing = await db
      .select()
      .from(addresses)
      .where(eq(addresses.companyId, tenantId));

    let matchedDuplicate: typeof addresses.$inferSelect | null = null;
    let highestScore = 0;

    for (const item of existing) {
      // 1. Tax ID Exact match
      if (
        typeof body.taxId === "string" &&
        item.taxId &&
        body.taxId.trim().toUpperCase() === item.taxId.trim().toUpperCase()
      ) {
        matchedDuplicate = item;
        highestScore = 1.0;
        break;
      }

      // 2. Fuzzy text similarity match
      const proposedCombined = `${(body.companyName as string) || ""} ${(body.street1 as string) || ""} ${(body.city as string) || ""}`;
      const existingCombined = `${item.companyName || ""} ${item.street1 || ""} ${item.city || ""}`;
      const score = calculateSimilarity(proposedCombined, existingCombined);

      if (score > highestScore) {
        highestScore = score;
        if (score >= 0.8) {
          matchedDuplicate = item;
        }
      }
    }

    // If duplicate detected and overrideWarning is NOT confirmed:
    if (highestScore >= 0.8 && matchedDuplicate && !body.overrideWarning) {
      return reply.code(409).send({
        duplicateWarning: true,
        message: "A similar registered address was detected for this company.",
        matchScore: Math.round(highestScore * 100) / 100,
        matchedAddress: {
          id: matchedDuplicate.id,
          companyName: matchedDuplicate.companyName,
          addressType: matchedDuplicate.addressType,
          street1: matchedDuplicate.street1,
          city: matchedDuplicate.city,
          unLocode: matchedDuplicate.unLocode,
          taxId: matchedDuplicate.taxId,
        },
      });
    }

    const addressId =
      typeof body.id === "string" && body.id
        ? body.id
        : `addr_${uuidv4().substring(0, 8)}`;
    const now = new Date();

    // Geocoding & Verification Handling
    let lat =
      body.lat !== undefined && body.lat !== null && body.lat !== ""
        ? Number(body.lat)
        : null;
    let lon =
      body.lon !== undefined && body.lon !== null && body.lon !== ""
        ? Number(body.lon)
        : null;
    let formattedAddress = (body.formattedAddress as string) || null;
    let verificationStatus: AddressVerificationStatus =
      (body.verificationStatus as AddressVerificationStatus) || "NOT_CHECKED";
    let verificationProvider: AddressVerificationProvider | null =
      (body.verificationProvider as AddressVerificationProvider) || null;

    // If coordinates not already supplied from UI, attempt backend geocoding (with strict timeout)
    if (lat === null || lon === null || isNaN(lat) || isNaN(lon)) {
      if (process.env.NODE_ENV === "test") {
        verificationStatus = "MANUAL_UNVERIFIED";
        verificationProvider = "MANUAL";
      } else {
        try {
          const timeoutPromise = new Promise<null>((_, reject) =>
            setTimeout(() => reject(new Error("Geocode timeout")), 1200),
          );
          const geo = await Promise.race([
            addressGeocodingService.geocodeAddress({
              street1: (body.street1 as string) || "",
              zipCode: (body.zipCode as string) || "",
              city: (body.city as string) || "",
              federalState: (body.federalState as string) || undefined,
              country: (body.country as string) || "ES",
            }),
            timeoutPromise,
          ]);
          if (geo && !isNaN(geo.lat) && !isNaN(geo.lon)) {
            lat = geo.lat;
            lon = geo.lon;
            formattedAddress = formattedAddress || geo.formattedAddress;
            verificationStatus = "VERIFIED";
            verificationProvider = geo.provider as AddressVerificationProvider;
          } else {
            verificationStatus = "MANUAL_UNVERIFIED";
            verificationProvider = "MANUAL";
          }
        } catch {
          verificationStatus = "MANUAL_UNVERIFIED";
          verificationProvider = "MANUAL";
        }
      }
    } else {
      if (!verificationStatus || verificationStatus === "NOT_CHECKED") {
        verificationStatus = "VERIFIED";
      }
      if (!verificationProvider) {
        verificationProvider = "MANUAL";
      }
    }

    const txCreated = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(addresses)
        .values({
          id: addressId,
          companyId: tenantId,
          addressType: normalizedType as AddressType,
          companyName: (body.companyName as string) || "",
          tradeName: (body.tradeName as string) || null,
          taxId:
            typeof body.taxId === "string"
              ? body.taxId.trim().toUpperCase()
              : null,
          street1: (body.street1 as string) || "",
          street2: (body.street2 as string) || null,
          zipCode: (body.zipCode as string) || "",
          city: (body.city as string) || "",
          federalState: (body.federalState as string) || null,
          country: (body.country as string) || "ES",
          unLocode:
            typeof body.unLocode === "string"
              ? body.unLocode.trim().toUpperCase()
              : null,
          isDefaultShipper: Boolean(body.isDefaultShipper),
          isDefaultConsignee: Boolean(body.isDefaultConsignee),
          isDefaultNotify: Boolean(body.isDefaultNotify),
          notes: (body.notes as string) || null,
          lat,
          lon,
          formattedAddress,
          verificationStatus,
          verificationProvider,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const createdAddress = inserted[0];
      const createdContacts: (typeof addressContacts.$inferSelect)[] = [];

      if (Array.isArray(body.contacts) && body.contacts.length > 0) {
        for (const c of body.contacts as Record<string, unknown>[]) {
          const contactId = `ct_${uuidv4().substring(0, 8)}`;
          const insertedContact = await tx
            .insert(addressContacts)
            .values({
              id: contactId,
              addressId: createdAddress.id,
              fullName: c.fullName as string,
              email: c.email as string,
              phone: (c.phone as string) || null,
              mobile: (c.mobile as string) || null,
              roleCategory: ((c.roleCategory as string) ||
                "OPERATIONS") as ContactRoleCategory,
              jobTitle: (c.jobTitle as string) || null,
              isPrimary: Boolean(c.isPrimary),
              createdAt: now,
              updatedAt: now,
            })
            .returning();
          createdContacts.push(insertedContact[0]);
        }
      }

      return {
        ...createdAddress,
        contacts: createdContacts,
      };
    });

    return reply.code(201).send(txCreated);
  } catch (err: unknown) {
    request.log.error(err, "Failed to create address");
    const message =
      err instanceof Error ? err.message : "Failed to create address";
    return reply.code(500).send({ error: message });
  }
}

export async function handleUpdateAddress(
  request: FastifyRequest<{
    Params: { id: string };
    Body: Record<string, unknown>;
  }>,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params;
    const body = request.body || {};
    let normalizedType: string | undefined = undefined;
    if (body.addressType !== undefined && body.addressType !== null) {
      const rawAddressType = String(body.addressType).trim().toUpperCase();
      if (!isCanonicalAddressTypeCode(rawAddressType)) {
        return reply.code(400).send({
          error: "INVALID_ADDRESS_TYPE",
          message: `Invalid or legacy addressType '${String(body.addressType)}'. Must be one of the 25 canonical 3-letter taxonomy codes.`,
          allowedCodes: CANONICAL_ADDRESS_TYPE_CODES,
        });
      }
      normalizedType = rawAddressType;
    }

    if (
      normalizedType &&
      requiresUnLocodeForAddressType(normalizedType) &&
      body.unLocode !== undefined
    ) {
      const unLocodeOk = await isValidUnLocode(
        body.unLocode as string | undefined,
      );
      if (!unLocodeOk) {
        return reply.code(400).send({
          error: "INVALID_UNLOCODE",
          message: `Address type '${normalizedType}' requires a valid 5-character UN/LOCODE present in the UNECE catalog.`,
        });
      }
    }

    if (typeof body.companyId === "string") {
      const existingGroup = await db
        .select()
        .from(companies)
        .where(eq(companies.id, body.companyId))
        .limit(1);
      if (existingGroup.length === 0) {
        if (!canManageCorporateGroups(resolveCallerRole(request))) {
          return reply.code(403).send({
            error: "FORBIDDEN",
            message:
              "Creating a new Corporate Group requires Accounting, Controlling, or Admin permissions.",
          });
        }
        const knownDef = ENTERPRISE_COMPANY_GROUPS.find(
          (g) => g.id === body.companyId,
        );
        await db
          .insert(companies)
          .values({
            id: body.companyId,
            name:
              knownDef?.name ||
              (body.companyGroupName as string) ||
              (body.companyName as string) ||
              body.companyId,
            groupCode:
              knownDef?.groupCode ||
              body.companyId.replace(/^grp_/, "").substring(0, 6).toUpperCase(),
            sector: knownDef?.sector || "Global Logistics & Supply Chain",
            headquartersCountry:
              knownDef?.headquartersCountry || (body.country as string) || "ES",
            taxId: knownDef?.taxId || null,
            creditLimit: knownDef?.creditLimit || 1000000,
            createdAt: new Date(),
            updatedAt: new Date(),
          })
          .onConflictDoNothing();
      }
    }

    const txResult = await db.transaction(async (tx) => {
      const updated = await tx
        .update(addresses)
        .set({
          companyId: (body.companyId as string) || undefined,
          addressType: normalizedType as AddressType | undefined,
          companyName: body.companyName as string,
          tradeName: (body.tradeName as string) || null,
          taxId: body.taxId
            ? (body.taxId as string).trim().toUpperCase()
            : null,
          street1: body.street1 as string,
          street2: (body.street2 as string) || null,
          zipCode: body.zipCode as string,
          city: body.city as string,
          federalState: (body.federalState as string) || null,
          country: body.country as string,
          unLocode: body.unLocode
            ? (body.unLocode as string).trim().toUpperCase()
            : null,
          isDefaultShipper: Boolean(body.isDefaultShipper),
          isDefaultConsignee: Boolean(body.isDefaultConsignee),
          isDefaultNotify: Boolean(body.isDefaultNotify),
          notes: (body.notes as string) || null,
          lat:
            body.lat !== undefined
              ? body.lat !== null && body.lat !== ""
                ? Number(body.lat)
                : null
              : undefined,
          lon:
            body.lon !== undefined
              ? body.lon !== null && body.lon !== ""
                ? Number(body.lon)
                : null
              : undefined,
          formattedAddress:
            body.formattedAddress !== undefined
              ? (body.formattedAddress as string)
              : undefined,
          verificationStatus:
            (body.verificationStatus as AddressVerificationStatus) || undefined,
          verificationProvider:
            (body.verificationProvider as AddressVerificationProvider) ||
            undefined,
          updatedAt: new Date(),
        })
        .where(eq(addresses.id, id))
        .returning();

      if (updated.length === 0) {
        return null;
      }

      // If contacts array provided, refresh contacts atomically inside the transaction
      if (Array.isArray(body.contacts)) {
        await tx
          .delete(addressContacts)
          .where(eq(addressContacts.addressId, id));
        for (const c of body.contacts as Record<string, unknown>[]) {
          await tx.insert(addressContacts).values({
            id: (c.id as string) || `ct_${uuidv4().substring(0, 8)}`,
            addressId: id,
            fullName: c.fullName as string,
            email: c.email as string,
            phone: (c.phone as string) || null,
            mobile: (c.mobile as string) || null,
            roleCategory: ((c.roleCategory as string) ||
              "OPERATIONS") as ContactRoleCategory,
            jobTitle: (c.jobTitle as string) || null,
            isPrimary: Boolean(c.isPrimary),
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }
      }

      const finalContacts = await tx
        .select()
        .from(addressContacts)
        .where(eq(addressContacts.addressId, id));

      return {
        ...updated[0],
        contacts: finalContacts,
      };
    });

    if (!txResult) {
      return reply.code(404).send({ error: "Address not found" });
    }

    return txResult;
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to update address";
    return reply.code(500).send({ error: message });
  }
}
