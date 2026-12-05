/**
 * @file master-handlers.ts
 * @description Handlers for UN/LOCODE lookup, geocoding, address types, and corporate group administration.
 * @module @atlas/api/routes/addresses/master-handlers
 * @see {@link docs/adr/0022-enterprise-freight-forwarding-organization-schema-and-governance.md}
 */

import { FastifyRequest, FastifyReply } from "fastify";
import { db } from "../../db/index.js";
import {
  addresses,
  addressTypes,
  companies,
  ADDRESS_TYPE_DEFINITIONS,
  normalizeAddressTypeCode,
  canManageCorporateGroups,
} from "../../db/schema/index.js";
import { eq } from "drizzle-orm";
import { escapeHTML } from "@atlas/shared";
import { addressGeocodingService } from "../../services/address-geocoding.service.js";
import { queryUnlocodeDirectory } from "../../services/unlocode-directory.service.js";
import { resolveCallerRole } from "./helpers.js";

// GET /api/addresses/groups (and /companies) - Corporate Groups (Restricted to ACCOUNTING, CONTROLLING, ADMIN)
export const listEnterpriseGroupsHandler = async (
  request: FastifyRequest,
  reply: FastifyReply,
) => {
  try {
    const callerRole = resolveCallerRole(request);
    if (!canManageCorporateGroups(callerRole)) {
      return reply.code(403).send({
        error:
          "Forbidden: Corporate Groups are restricted to Accounting, Controlling, and Admin users.",
      });
    }

    const [groupRows, addrRows] = await Promise.all([
      db.select().from(companies),
      db
        .select({
          id: addresses.id,
          companyId: addresses.companyId,
          companyName: addresses.companyName,
          addressType: addresses.addressType,
          country: addresses.country,
          city: addresses.city,
          unLocode: addresses.unLocode,
        })
        .from(addresses),
    ]);

    const enrichedGroups = groupRows.map((grp) => {
      const linked = addrRows.filter((a) => a.companyId === grp.id);
      const typeSet = Array.from(
        new Set(linked.map((a) => normalizeAddressTypeCode(a.addressType))),
      );
      const countries = Array.from(new Set(linked.map((a) => a.country)));
      return {
        ...grp,
        addressCount: linked.length,
        addressTypes: typeSet,
        countries,
        linkedAddresses: linked.map((a) => ({
          id: a.id,
          companyName: a.companyName,
          addressType: normalizeAddressTypeCode(a.addressType),
          city: a.city,
          country: a.country,
          unLocode: a.unLocode,
        })),
      };
    });

    return enrichedGroups.sort(
      (a, b) => b.addressCount - a.addressCount || a.name.localeCompare(b.name),
    );
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to list enterprise groups";
    return reply.code(500).send({ error: message });
  }
};

export async function handleUnlocodeLookup(
  request: FastifyRequest<{
    Querystring: { q?: string; country?: string; mode?: string };
  }>,
  reply: FastifyReply,
) {
  try {
    const rawQ = (request.query?.q || "").trim();
    const country = (request.query?.country || "").trim().toUpperCase();
    const rawMode = (request.query?.mode || "").trim().toLowerCase();
    const validModes = new Set(["port", "rail", "road", "airport", "icd"]);
    const mode = validModes.has(rawMode)
      ? (rawMode as "port" | "rail" | "road" | "airport" | "icd")
      : undefined;

    const { items } = await queryUnlocodeDirectory({
      q: rawQ,
      country: country || undefined,
      mode,
      limit: rawQ ? 20 : 15,
    });

    const sanitized = items.map((item) => ({
      location: escapeHTML(item.location),
      name: escapeHTML(item.name),
      country: escapeHTML(item.country),
      subdivision: item.subdivision ? escapeHTML(item.subdivision) : undefined,
      functionClassifier: item.functionClassifier
        ? escapeHTML(item.functionClassifier)
        : undefined,
      coordinates: item.coordinates ? escapeHTML(item.coordinates) : undefined,
      status: item.status ? escapeHTML(item.status) : undefined,
    }));
    return reply.type("application/json").send(sanitized);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to lookup UN/LOCODE";
    return reply.code(500).send({ error: message });
  }
}

export async function handleAddressAutocomplete(
  request: FastifyRequest<{
    Querystring: { q?: string; country?: string };
  }>,
  reply: FastifyReply,
) {
  try {
    const q = (request.query?.q || "").trim();
    const country = request.query?.country;
    if (!q || q.length < 2) {
      return [];
    }
    const results = await addressGeocodingService.searchAutocomplete(
      q,
      country,
    );
    return results;
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to autocomplete address";
    return reply.code(500).send({ error: message });
  }
}

export async function handleAddressGeocode(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const body = (request.body as Record<string, unknown>) || {};
    const result = await addressGeocodingService.geocodeAddress(body);
    return result || { error: "Address could not be geocoded", found: false };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to geocode address";
    return reply.code(500).send({ error: message });
  }
}

export async function handleListAddressTypes(
  _request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const rows = await db.select().from(addressTypes);
    if (rows.length === 0) {
      return ADDRESS_TYPE_DEFINITIONS;
    }
    return rows;
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch address types";
    return reply.code(500).send({ error: message });
  }
}

export async function handleCreateCorporateGroup(
  request: FastifyRequest<{
    Body: {
      name?: string;
      id?: string;
      groupCode?: string;
      sector?: string;
      headquartersCountry?: string;
      taxId?: string;
      creditLimit?: number | string;
    };
  }>,
  reply: FastifyReply,
) {
  try {
    const callerRole = resolveCallerRole(request);
    if (!canManageCorporateGroups(callerRole)) {
      return reply.code(403).send({
        error:
          "Forbidden: Corporate Groups are restricted to Accounting, Controlling, and Admin users.",
      });
    }

    const body = request.body || {};
    if (!body.name || !body.name.trim()) {
      return reply
        .code(400)
        .send({ error: "Corporate group name is required" });
    }
    const slug = body.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_|_$/g, "");
    const groupId = body.id || `grp_${slug.substring(0, 24)}`;
    const now = new Date();

    await db
      .insert(companies)
      .values({
        id: groupId,
        name: body.name.trim(),
        groupCode:
          body.groupCode?.trim().toUpperCase() ||
          slug.substring(0, 6).toUpperCase(),
        sector: body.sector || "Global Logistics & Maritime",
        headquartersCountry:
          body.headquartersCountry?.trim().toUpperCase() || "ES",
        taxId: body.taxId?.trim().toUpperCase() || null,
        creditLimit:
          body.creditLimit !== undefined ? Number(body.creditLimit) : 1000000,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: companies.id,
        set: {
          name: body.name.trim(),
          groupCode:
            body.groupCode?.trim().toUpperCase() ||
            slug.substring(0, 6).toUpperCase(),
          sector: body.sector || "Global Logistics & Maritime",
          headquartersCountry:
            body.headquartersCountry?.trim().toUpperCase() || "ES",
          taxId: body.taxId?.trim().toUpperCase() || undefined,
          creditLimit:
            body.creditLimit !== undefined
              ? Number(body.creditLimit)
              : undefined,
          updatedAt: now,
        },
      });

    const created = await db
      .select()
      .from(companies)
      .where(eq(companies.id, groupId))
      .limit(1);
    return reply.code(201).send(created[0]);
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to create corporate group";
    return reply.code(500).send({ error: message });
  }
}

export async function handleAssignCorporateGroup(
  request: FastifyRequest<{
    Params: { id: string };
    Body: { companyId?: string; groupId?: string };
  }>,
  reply: FastifyReply,
) {
  try {
    const callerRole = resolveCallerRole(request);
    if (!canManageCorporateGroups(callerRole)) {
      return reply.code(403).send({
        error:
          "Forbidden: Linking addresses to a Corporate Group requires Accounting, Controlling, or Admin permissions.",
      });
    }

    const { id } = request.params;
    const body = request.body || {};
    const targetGroupId = body.companyId || body.groupId;
    if (!targetGroupId) {
      return reply
        .code(400)
        .send({ error: "companyId (Corporate Group ID) is required" });
    }

    const groupRow = await db
      .select()
      .from(companies)
      .where(eq(companies.id, targetGroupId))
      .limit(1);
    if (groupRow.length === 0) {
      return reply.code(404).send({ error: "Corporate Group not found" });
    }

    const updated = await db
      .update(addresses)
      .set({
        companyId: targetGroupId,
        updatedAt: new Date(),
      })
      .where(eq(addresses.id, id))
      .returning();

    if (updated.length === 0) {
      return reply.code(404).send({ error: "Address not found" });
    }

    return {
      ...updated[0],
      addressType: normalizeAddressTypeCode(updated[0].addressType),
      companyGroupName: groupRow[0].name,
      companyGroupCode: groupRow[0].groupCode,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to link corporate group";
    return reply.code(500).send({ error: message });
  }
}
