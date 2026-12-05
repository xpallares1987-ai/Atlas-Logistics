/**
 * @file query-handlers.ts
 * @description Handlers for querying master directory addresses, details, and soft-deletion.
 * @module @atlas/api/routes/addresses/query-handlers
 * @see {@link docs/adr/0022-enterprise-freight-forwarding-organization-schema-and-governance.md}
 */

import { resolveCallerRole } from "./helpers.js";
import { FastifyRequest, FastifyReply } from "fastify";
import { db } from "../../db/index.js";
import {
  addresses,
  addressContacts,
  addressTypes,
  companies,
  AddressType,
  normalizeAddressTypeCode,
  canManageCorporateGroups,
} from "../../db/schema/index.js";
import { eq, and, or, like, desc, inArray, SQL } from "drizzle-orm";
import { formatAllBlBoxes, expandAddressTypeFilter } from "@atlas/shared";

export async function handleListAddresses(
  request: FastifyRequest<{
    Querystring: {
      companyId?: string;
      groupId?: string;
      type?: string;
      addressType?: string;
      search?: string;
      unLocode?: string;
      isDefaultShipper?: string;
      isDefaultConsignee?: string;
      isDefaultNotify?: string;
      limit?: string;
    };
  }>,
  reply: FastifyReply,
) {
  try {
    const query = request.query || {};

    const conditions: SQL[] = [];
    const groupFilter = query.companyId || query.groupId;
    if (groupFilter && groupFilter !== "ALL") {
      conditions.push(eq(addresses.companyId, groupFilter));
    }

    const rawTypeFilter = query.type || query.addressType;
    if (rawTypeFilter && rawTypeFilter !== "ALL") {
      const expanded = expandAddressTypeFilter(String(rawTypeFilter));
      if (expanded.length > 0) {
        conditions.push(
          inArray(addresses.addressType, expanded as AddressType[]),
        );
      }
    }

    if (query.unLocode) {
      conditions.push(eq(addresses.unLocode, query.unLocode.toUpperCase()));
    }
    if (query.search) {
      const term = `%${query.search}%`;
      const searchOr = or(
        like(addresses.companyName, term),
        like(addresses.tradeName, term),
        like(addresses.city, term),
        like(addresses.taxId, term),
        like(addresses.unLocode, term),
      );
      if (searchOr) {
        conditions.push(searchOr);
      }
    }

    const boundedLimit = Math.min(
      Math.max(Number.parseInt(query.limit || "100", 10) || 100, 1),
      500,
    );

    const [rows, allGroups, allTypes] = await Promise.all([
      db
        .select()
        .from(addresses)
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(addresses.createdAt))
        .limit(boundedLimit),
      db.select().from(companies),
      db.select().from(addressTypes),
    ]);

    const groupMap = new Map(allGroups.map((g) => [g.id, g]));
    const typeMap = new Map(allTypes.map((t) => [t.code, t]));
    const includeCorporateGroup = canManageCorporateGroups(
      resolveCallerRole(request),
    );

    const addressIds = rows.map((r) => r.id);
    const allContacts =
      addressIds.length > 0
        ? await db
            .select()
            .from(addressContacts)
            .where(inArray(addressContacts.addressId, addressIds))
        : [];
    const contactsByAddressId = new Map<
      string,
      (typeof addressContacts.$inferSelect)[]
    >();
    for (const contact of allContacts) {
      const list = contactsByAddressId.get(contact.addressId) || [];
      list.push(contact);
      contactsByAddressId.set(contact.addressId, list);
    }

    // Enrich with batched contacts and Address Type definition
    // Corporate Group metadata is only exposed to ACCOUNTING, CONTROLLING, and ADMIN roles
    const results = rows.map((addr) => {
      const contacts = contactsByAddressId.get(addr.id) || [];
      const canonicalCode = normalizeAddressTypeCode(addr.addressType);
      const group = groupMap.get(addr.companyId);
      const typeDef = typeMap.get(canonicalCode);
      return {
        ...addr,
        addressType: canonicalCode,
        addressTypeName: typeDef?.name || canonicalCode,
        ...(includeCorporateGroup
          ? {
              companyGroupName: group?.name || addr.companyId,
              companyGroupCode: group?.groupCode || null,
            }
          : {}),
        contacts,
      };
    });

    return results;
  } catch (err: unknown) {
    request.log.error(err, "Failed to list addresses");
    const message =
      err instanceof Error ? err.message : "Failed to list addresses";
    return reply.code(500).send({ error: message });
  }
}

export async function handleGetAddressById(
  request: FastifyRequest<{
    Params: { id: string };
  }>,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params;
    const rows = await db
      .select()
      .from(addresses)
      .where(eq(addresses.id, id))
      .limit(1);

    if (rows.length === 0) {
      return reply.code(404).send({ error: "Address not found" });
    }

    const addr = rows[0];
    const canonicalCode = normalizeAddressTypeCode(addr.addressType);
    const [contacts, groupRows, typeRows] = await Promise.all([
      db
        .select()
        .from(addressContacts)
        .where(eq(addressContacts.addressId, id)),
      db
        .select()
        .from(companies)
        .where(eq(companies.id, addr.companyId))
        .limit(1),
      db
        .select()
        .from(addressTypes)
        .where(eq(addressTypes.code, canonicalCode))
        .limit(1),
    ]);

    const primaryContact = contacts.find((c) => c.isPrimary) || contacts[0];

    // Generate pre-rendered Maritime B/L party shape boxes
    const blBoxes = formatAllBlBoxes({
      shipper: {
        companyName: addr.companyName,
        tradeName: addr.tradeName || undefined,
        taxId: addr.taxId || undefined,
        street1: addr.street1,
        street2: addr.street2 || undefined,
        zipCode: addr.zipCode,
        city: addr.city,
        country: addr.country,
        unLocode: addr.unLocode || undefined,
      },
      shipperContact: primaryContact
        ? {
            fullName: primaryContact.fullName,
            email: primaryContact.email,
            phone: primaryContact.phone || undefined,
          }
        : undefined,
      consignee: {
        companyName: addr.companyName,
        tradeName: addr.tradeName || undefined,
        taxId: addr.taxId || undefined,
        street1: addr.street1,
        street2: addr.street2 || undefined,
        zipCode: addr.zipCode,
        city: addr.city,
        country: addr.country,
        unLocode: addr.unLocode || undefined,
      },
      notify: {
        companyName: addr.companyName,
        taxId: addr.taxId || undefined,
        street1: addr.street1,
        street2: addr.street2 || undefined,
        zipCode: addr.zipCode,
        city: addr.city,
        country: addr.country,
        unLocode: addr.unLocode || undefined,
      },
      notifyContact: primaryContact
        ? {
            fullName: primaryContact.fullName,
            email: primaryContact.email,
            phone: primaryContact.phone || undefined,
          }
        : undefined,
      agent: {
        companyName: addr.companyName,
        street1: addr.street1,
        zipCode: addr.zipCode,
        city: addr.city,
        country: addr.country,
        unLocode: addr.unLocode || undefined,
      },
      agentContact: primaryContact
        ? {
            fullName: primaryContact.fullName,
            phone: primaryContact.phone || undefined,
          }
        : undefined,
    });

    const includeCorporateGroup = canManageCorporateGroups(
      resolveCallerRole(request),
    );
    return {
      ...addr,
      addressType: canonicalCode,
      addressTypeName: typeRows[0]?.name || canonicalCode,
      ...(includeCorporateGroup
        ? {
            companyGroupName: groupRows[0]?.name || addr.companyId,
            companyGroupCode: groupRows[0]?.groupCode || null,
          }
        : {}),
      contacts,
      blBoxes,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to fetch address";
    return reply.code(500).send({ error: message });
  }
}

export async function handleDeleteAddress(
  request: FastifyRequest<{
    Params: { id: string };
  }>,
  reply: FastifyReply,
) {
  try {
    const { id } = request.params;

    const deleted = await db.transaction(async (tx) => {
      await tx.delete(addressContacts).where(eq(addressContacts.addressId, id));

      return await tx.delete(addresses).where(eq(addresses.id, id)).returning();
    });

    if (deleted.length === 0) {
      return reply.code(404).send({ error: "Address not found" });
    }

    return {
      success: true,
      message: "Address and contacts successfully deleted",
      id,
    };
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Failed to delete address";
    return reply.code(500).send({ error: message });
  }
}
