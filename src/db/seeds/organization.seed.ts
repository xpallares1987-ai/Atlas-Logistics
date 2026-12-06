/**
 * @file organization.seed.ts
 * @description Deterministic Master Seed Injection for Global Freight Forwarding
 * Stations, Departments, RBAC Roles/Permissions, Alliances, and MQC Contracts.
 * @module @atlas/db/seeds/organization
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { eq } from "drizzle-orm";
import { db } from "../index.js";
import {
  addresses,
  branchOffices,
  carrierAllocationContracts,
  companies,
  departments,
  forwardingAgentNetworks,
  permissions,
  rolePermissions,
  roles,
  userStationAssignments,
  users,
} from "../schema/index.js";
import {
  ENTERPRISE_PERMISSIONS,
  ENTERPRISE_ROLES,
  FORWARDING_NETWORKS,
} from "./organization/rbac.js";
import {
  GLOBAL_STATION_ADDRESSES,
  GLOBAL_STATIONS,
} from "./organization/stations.js";

// ============================================================================
// 1. MASTER ORGANIZATION SEED RUNNER
// ============================================================================

/**
 * Seeds global station addresses, branch offices, departments, RBAC roles/permissions,
 * alliance networks, and carrier MQC contracts idempotently.
 */
export async function seedOrganization(): Promise<void> {
  console.log(
    "🏢 [Seed:Organization] Seeding Global Stations, Departments, Granular RBAC & MQC Contracts...",
  );
  const now = new Date();

  // 1. Ensure Tenant Holding Group exists in companies
  await db
    .insert(companies)
    .values({
      id: "c-1",
      name: "Noatum Logistics Enterprise Group",
      groupCode: "NOATUM-HQ",
      sector: "FREIGHT_FORWARDING_3PL",
      headquartersCountry: "ES",
      taxId: "ES-A28219553",
      creditLimit: 10000000,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoUpdate({
      target: companies.id,
      set: {
        name: "Noatum Logistics Enterprise Group",
        groupCode: "NOATUM-HQ",
        sector: "FREIGHT_FORWARDING_3PL",
        headquartersCountry: "ES",
        taxId: "ES-A28219553",
        updatedAt: now,
      },
    });

  // 2. Ensure Physical Station Addresses exist in addresses
  type AddressTypeInsert = (typeof addresses.$inferInsert)["addressType"];
  type VerificationStatusInsert =
    (typeof addresses.$inferInsert)["verificationStatus"];
  for (const addr of GLOBAL_STATION_ADDRESSES) {
    const addressTypeVal = addr.addressType as AddressTypeInsert;
    const verificationStatusVal =
      addr.verificationStatus as VerificationStatusInsert;
    await db
      .insert(addresses)
      .values({
        id: addr.id,
        companyId: addr.companyId,
        addressType: addressTypeVal,
        companyName: addr.companyName,
        tradeName: addr.tradeName,
        taxId: addr.taxId,
        street1: addr.street1,
        street2: addr.street2,
        zipCode: addr.zipCode,
        city: addr.city,
        federalState: addr.federalState,
        country: addr.country,
        unLocode: addr.unLocode,
        lat: addr.lat,
        lon: addr.lon,
        formattedAddress: addr.formattedAddress,
        verificationStatus: verificationStatusVal,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: addresses.id,
        set: {
          addressType: addressTypeVal,
          companyName: addr.companyName,
          tradeName: addr.tradeName,
          unLocode: addr.unLocode,
          lat: addr.lat,
          lon: addr.lon,
          updatedAt: now,
        },
      });
  }

  // 3. Seed Roles
  for (const r of ENTERPRISE_ROLES) {
    await db
      .insert(roles)
      .values({
        id: r.id,
        name: r.name,
        description: r.description,
        isSystemRole: r.isSystemRole,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: roles.name,
        set: { description: r.description, updatedAt: now },
      });
  }

  // 4. Seed Permissions
  for (const p of ENTERPRISE_PERMISSIONS) {
    await db
      .insert(permissions)
      .values({
        id: p.id,
        code: p.code,
        category: p.category,
        description: p.description,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: permissions.code,
        set: {
          description: p.description,
          category: p.category,
          updatedAt: now,
        },
      });
  }

  // 5. Seed Role Permissions Linkages
  // Grant all permissions to Branch Director
  for (const p of ENTERPRISE_PERMISSIONS) {
    await db
      .insert(rolePermissions)
      .values({
        id: `rp_bd_${p.id}`,
        roleId: "role_branch_director",
        permissionId: p.id,
        createdAt: now,
      })
      .onConflictDoNothing();
  }

  // Grant specialized permissions to Ocean Operator
  const oceanPerms = [
    "perm_shp_create",
    "perm_shp_confirm",
    "perm_trk_milestones",
    "perm_stw_approve",
    "perm_doc_hbl",
  ];
  for (const pid of oceanPerms) {
    await db
      .insert(rolePermissions)
      .values({
        id: `rp_ocean_${pid}`,
        roleId: "role_ocean_operator",
        permissionId: pid,
        createdAt: now,
      })
      .onConflictDoNothing();
  }

  // Grant customs permissions to Customs Declarant
  const customsPerms = [
    "perm_cst_submit",
    "perm_cst_t1",
    "perm_cst_inspect",
    "perm_cmp_aeo",
  ];
  for (const pid of customsPerms) {
    await db
      .insert(rolePermissions)
      .values({
        id: `rp_cst_${pid}`,
        roleId: "role_customs_declarant",
        permissionId: pid,
        createdAt: now,
      })
      .onConflictDoNothing();
  }

  // 6. Seed Global Stations (branch_offices)
  // Fetch existing admin user for assignment as initial station manager
  const adminUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, "ADMIN"))
    .limit(1);
  const defaultManagerId = adminUsers[0]?.id || null;

  type StationTypeInsert = (typeof branchOffices.$inferInsert)["stationType"];
  type DepartmentCodeInsert = (typeof departments.$inferInsert)["code"];
  for (const stn of GLOBAL_STATIONS) {
    await db
      .insert(branchOffices)
      .values({
        id: stn.id,
        companyId: stn.companyId,
        addressId: stn.addressId,
        stationCode: stn.stationCode,
        name: stn.name,
        stationType: stn.stationType as StationTypeInsert,
        unLocode: stn.unLocode,
        iataCode: stn.iataCode,
        primaryCurrency: stn.primaryCurrency,
        timezone: stn.timezone,
        fmcOtiNumber: stn.fmcOtiNumber,
        iataNumericCode: stn.iataNumericCode,
        managerUserId: defaultManagerId,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: branchOffices.stationCode,
        set: {
          name: stn.name,
          unLocode: stn.unLocode,
          primaryCurrency: stn.primaryCurrency,
          timezone: stn.timezone,
          updatedAt: now,
        },
      });

    // 7. Seed Departments per Station
    const depts = [
      {
        code: "OCEAN_EXPORT",
        name: `${stn.stationCode} - Ocean Export Operations`,
        costCenter: `CC-${stn.unLocode}-01`,
      },
      {
        code: "OCEAN_IMPORT",
        name: `${stn.stationCode} - Ocean Import & Deconsolidation`,
        costCenter: `CC-${stn.unLocode}-02`,
      },
      {
        code: "CUSTOMS_BROKERAGE",
        name: `${stn.stationCode} - Customs Brokerage & AEO Clearance`,
        costCenter: `CC-${stn.unLocode}-03`,
      },
      {
        code: "ROAD_DRAYAGE",
        name: `${stn.stationCode} - Port Haulage & Intermodal Dispatch`,
        costCenter: `CC-${stn.unLocode}-04`,
      },
      {
        code: "FINANCE_CONTROLLING",
        name: `${stn.stationCode} - Freight Audit & Financial Controlling`,
        costCenter: `CC-${stn.unLocode}-05`,
      },
    ];

    if (stn.iataCode) {
      depts.push({
        code: "AIR_LOGISTICS",
        name: `${stn.stationCode} - Air Freight Logistics & CASS Netting`,
        costCenter: `CC-${stn.unLocode}-06`,
      });
    }

    for (const d of depts) {
      const deptId = `dept_${stn.stationCode.toLowerCase()}_${d.code.toLowerCase()}`;
      await db
        .insert(departments)
        .values({
          id: deptId,
          branchId: stn.id,
          code: d.code as DepartmentCodeInsert,
          name: d.name,
          costCenter: d.costCenter,
          emailAlias: `${d.code.toLowerCase()}.${stn.stationCode.toLowerCase()}@noatumlogistics.com`,
          managerUserId: defaultManagerId,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: departments.id,
          set: {
            name: d.name,
            costCenter: d.costCenter,
            updatedAt: now,
          },
        });
    }
  }

  // 8. Seed Forwarding Agent Networks
  for (const net of FORWARDING_NETWORKS) {
    await db
      .insert(forwardingAgentNetworks)
      .values({
        id: net.id,
        networkCode: net.networkCode,
        name: net.name,
        secretarialBody: net.secretarialBody,
        financialProtectionCoverageUsd: net.financialProtectionCoverageUsd,
        arbitrationJurisdiction: net.arbitrationJurisdiction,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: forwardingAgentNetworks.networkCode,
        set: {
          name: net.name,
          secretarialBody: net.secretarialBody,
          updatedAt: now,
        },
      });
  }

  // 9. Seed Carrier Allocation Contracts (MQC / BSA)
  const carrierMaersk = await db
    .select({ id: addresses.id })
    .from(addresses)
    .where(eq(addresses.id, "addr_carr_maersk"))
    .limit(1);
  const carrierMaerskAddress = carrierMaersk[0] || null;

  if (carrierMaerskAddress) {
    await db
      .insert(carrierAllocationContracts)
      .values({
        id: "alloc_msk_fewb_2026",
        carrierAddressId: "addr_carr_maersk",
        branchId: "stn_esbcn_01",
        contractReference: "SC-MSK-2026-FEWB-001",
        tradeLaneName:
          "FEWB - Far East Westbound (Shanghai -> Barcelona/Rotterdam)",
        effectiveFrom: new Date("2026-01-01"),
        effectiveTo: new Date("2026-12-31"),
        monthlyTeuMqc: 450, // 450 TEU monthly commitment
        committedTeuTiers: {
          fclStandard: 350,
          fclReefer: 60,
          specialCargo: 40,
        },
        deadfreightPenaltyRatePerTeu: 280, // $280 per unfulfilled slot
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: carrierAllocationContracts.id,
        set: {
          monthlyTeuMqc: 450,
          updatedAt: now,
        },
      });
  }

  // 10. Seed User Station & Department Assignments
  const opsUsers = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.role, "OPERATIONS"))
    .limit(1);
  const opsUser = opsUsers[0] || null;

  if (opsUser) {
    await db
      .insert(userStationAssignments)
      .values({
        id: `assign_${opsUser.id}_esbcn_ocean`,
        userId: opsUser.id,
        branchId: "stn_esbcn_01",
        departmentId: "dept_bcn-ocean_ocean_export",
        roleId: "role_ocean_operator",
        isPrimary: true,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoNothing();
  }

  console.log(
    "✅ [Seed:Organization] 10 Global Stations, 52 Departments, 8 RBAC Roles & MQC Contracts seeded successfully.",
  );
}
