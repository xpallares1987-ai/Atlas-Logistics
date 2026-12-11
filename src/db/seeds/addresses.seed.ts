/**
 * @file addresses.seed.ts
 * @description Master directory and demo bookings seeder covering enterprise company groups and the 25-code address taxonomy.
 * @module @atlas/backend/db/seeds/addresses
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { db } from "../index.js";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  companies,
  addresses,
  addressContacts,
  ENTERPRISE_COMPANY_GROUPS,
  normalizeAddressTypeCode,
  inferEnterpriseGroupId,
} from "../schema/core.js";
import { eq } from "drizzle-orm";
import type {
  AddressTypeInsert,
  ContactRoleInsert,
  SeedAddressEntity,
  VerificationStatusInsert,
} from "./addresses/types.js";
import { buildCoreAddressEntities } from "./addresses/core-entities.js";
import { buildEnterpriseAddressEntities } from "./addresses/enterprise-entities.js";
import { buildTaxonomyAddressEntities } from "./addresses/taxonomy-entities.js";
import { seedDemoBookings } from "./addresses/bookings.js";

/**
 * Seed enterprise company groups, 25-code canonical address directory, contacts, and demo bookings.
 */
export async function seedAddressesAndBookings(tenantCompanyId = "c-1") {
  for (const grp of ENTERPRISE_COMPANY_GROUPS) {
    await db
      .insert(companies)
      .values({
        id: grp.id,
        name: grp.name,
        groupCode: grp.groupCode,
        sector: grp.sector,
        headquartersCountry: grp.headquartersCountry,
        taxId: grp.taxId,
        creditLimit: grp.creditLimit,
      })
      .onConflictDoUpdate({
        target: companies.id,
        set: {
          name: grp.name,
          groupCode: grp.groupCode,
          sector: grp.sector,
          headquartersCountry: grp.headquartersCountry,
          taxId: grp.taxId,
        },
      });
  }

  if (tenantCompanyId !== "c-1") {
    await db
      .insert(companies)
      .values({
        id: tenantCompanyId,
        name: "Noatum Logistics Enterprise Group",
        taxId: "ES-A28219553",
        creditLimit: 5000000,
      })
      .onConflictDoNothing();
  }

  console.log(
    "🌱 [Seed:Addresses] Injecting realistic maritime & logistics master directory across all 25 canonical codes...",
  );

  const seedEntities: readonly SeedAddressEntity[] = [
    ...buildCoreAddressEntities(tenantCompanyId),
    ...buildEnterpriseAddressEntities(tenantCompanyId),
    ...buildTaxonomyAddressEntities(),
  ];

  for (const entity of seedEntities) {
    const { contacts, ...addressFields } = entity;
    const canonicalType = (
      entity.id === "addr_notify_atlas_desk"
        ? "FFC"
        : entity.id === "addr_port_bcn"
          ? "POL"
          : entity.id.startsWith("addr_icd_")
            ? "OIC"
            : normalizeAddressTypeCode(addressFields.addressType)
    ) as AddressTypeInsert;
    const corporateGroupId = inferEnterpriseGroupId(
      addressFields.companyName,
      canonicalType,
      addressFields.companyId,
    );
    const now = new Date();
    const verificationStatusVal = (addressFields.verificationStatus ||
      "NOT_CHECKED") as VerificationStatusInsert;

    await db
      .insert(addresses)
      .values({
        ...addressFields,
        companyId: corporateGroupId,
        addressType: canonicalType,
        verificationStatus: verificationStatusVal,
        createdAt: now,
        updatedAt: now,
      } as typeof addresses.$inferInsert)
      .onConflictDoUpdate({
        target: addresses.id,
        set: {
          companyId: corporateGroupId,
          addressType: canonicalType,
          companyName: addressFields.companyName,
          tradeName: addressFields.tradeName || null,
          taxId: addressFields.taxId || null,
          street1: addressFields.street1,
          street2: addressFields.street2 || null,
          zipCode: addressFields.zipCode,
          city: addressFields.city,
          federalState: addressFields.federalState || null,
          country: addressFields.country,
          unLocode: addressFields.unLocode || null,
          isDefaultShipper: Boolean(addressFields.isDefaultShipper),
          isDefaultConsignee: Boolean(addressFields.isDefaultConsignee),
          isDefaultNotify: Boolean(addressFields.isDefaultNotify),
          updatedAt: now,
        },
      });

    if (contacts && contacts.length > 0) {
      for (const contact of contacts) {
        const contactMobile =
          "mobile" in contact && typeof contact.mobile === "string"
            ? contact.mobile
            : null;
        await db
          .insert(addressContacts)
          .values({
            ...contact,
            addressId: entity.id,
            roleCategory: contact.roleCategory as ContactRoleInsert,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({
            target: addressContacts.id,
            set: {
              addressId: entity.id,
              fullName: contact.fullName,
              email: contact.email,
              phone: contact.phone || null,
              mobile: contactMobile,
              updatedAt: now,
            },
          });
      }
    }
  }

  const allExistingAddresses = await db.select().from(addresses);
  for (const row of allExistingAddresses) {
    const canonicalType = (
      row.id === "addr_notify_atlas_desk"
        ? "FFC"
        : row.id === "addr_port_bcn"
          ? "POL"
          : row.id.startsWith("addr_icd_")
            ? "OIC"
            : normalizeAddressTypeCode(row.addressType)
    ) as AddressTypeInsert;
    const corporateGroupId = inferEnterpriseGroupId(
      row.companyName,
      canonicalType,
      row.companyId,
    );
    if (
      row.addressType !== canonicalType ||
      row.companyId !== corporateGroupId
    ) {
      await db
        .update(addresses)
        .set({
          addressType: canonicalType,
          companyId: corporateGroupId,
          updatedAt: new Date(),
        })
        .where(eq(addresses.id, row.id));
    }
  }

  console.log(
    `✅ [Seed:Addresses] Insertadas ${seedEntities.length} entidades maestras y sus contactos.`,
  );

  await seedDemoBookings(tenantCompanyId, seedEntities);
}

const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
const isMain =
  invokedFile === fileURLToPath(import.meta.url) &&
  path.basename(invokedFile).startsWith("addresses.seed.");

if (isMain) {
  seedAddressesAndBookings()
    .then(() => {
      console.log("🏁 [Seed:Addresses] Seed finalizado con éxito.");
      process.exit(0);
    })
    .catch((err) => {
      console.error("❌ [Seed:Addresses] Error durante la inyección:", err);
      process.exit(1);
    });
}
