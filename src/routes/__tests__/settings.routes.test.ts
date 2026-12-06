/**
 * @file settings.routes.test.ts
 * @description Integration tests for persistent Company GET/PUT billingAddress, Profile timezone, per-user Notification preferences, and per-tenant Step-Up Security Policy DB isolation (T-122).
 * @module @atlas/tests/routes/settings
 */

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { eq, inArray } from "drizzle-orm";
import app from "../../app.js";
import { db } from "../../db/index.js";
import {
  companies,
  contacts,
  tenantSecurityPolicies,
  userNotificationPreferences,
  users,
} from "../../db/schema/index.js";
import { DEFAULT_STEP_UP_POLICY } from "@atlas/shared";

const JWT_SECRET =
  process.env.JWT_SECRET || "atlas-logistics-jwt-secret-key-super-secure";

function signUserToken(payload: {
  id: string;
  email: string;
  role: string;
  companyId?: string;
}): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "1h" });
}

describe("Account Settings & Per-Tenant Step-Up Policy APIs (T-122)", () => {
  const suffix = crypto.randomUUID().slice(0, 8);
  const companyAId = `comp_t122_a_${suffix}`;
  const companyBId = `comp_t122_b_${suffix}`;
  const userAId = `usr_t122_a_${suffix}`;
  const userBId = `usr_t122_b_${suffix}`;
  const userNoCompanyId = `usr_t122_none_${suffix}`;

  const createdCompanyIds = [companyAId, companyBId];
  const createdUserIds = [userAId, userBId, userNoCompanyId];
  const createdContactIds = [
    `contact_${userAId}`,
    `contact_${userBId}`,
    `contact_${userNoCompanyId}`,
  ];

  let headersA: { authorization: string };
  let headersB: { authorization: string };
  let headersNoCompany: { authorization: string };

  beforeAll(async () => {
    await app.ready();

    await db.insert(companies).values([
      {
        id: companyAId,
        name: "Alpha Maritime S.L.",
        taxId: "ESB11111111",
        billingAddress: "Muelle de Poniente 10, Barcelona",
      },
      {
        id: companyBId,
        name: "Beta Cargo GmbH",
        taxId: "DE222222222",
        billingAddress: "Hafenstrasse 4, Hamburg",
      },
    ]);

    await db.insert(users).values([
      {
        id: userAId,
        email: `t122_a_${suffix}@atlas.local`,
        role: "ADMIN",
        companyId: companyAId,
      },
      {
        id: userBId,
        email: `t122_b_${suffix}@atlas.local`,
        role: "ADMIN",
        companyId: companyBId,
      },
      {
        id: userNoCompanyId,
        email: `t122_none_${suffix}@atlas.local`,
        role: "ADMIN",
        companyId: null,
      },
    ]);

    headersA = {
      authorization: `Bearer ${signUserToken({
        id: userAId,
        email: `t122_a_${suffix}@atlas.local`,
        role: "ADMIN",
        companyId: companyAId,
      })}`,
    };
    headersB = {
      authorization: `Bearer ${signUserToken({
        id: userBId,
        email: `t122_b_${suffix}@atlas.local`,
        role: "CUSTOMER",
        companyId: companyBId,
      })}`,
    };
    headersNoCompany = {
      authorization: `Bearer ${signUserToken({
        id: userNoCompanyId,
        email: `t122_none_${suffix}@atlas.local`,
        role: "ADMIN",
      })}`,
    };
  }, 30_000);

  afterAll(async () => {
    await db
      .delete(tenantSecurityPolicies)
      .where(inArray(tenantSecurityPolicies.companyId, createdCompanyIds));
    await db
      .delete(userNotificationPreferences)
      .where(inArray(userNotificationPreferences.userId, createdUserIds));
    await db.delete(contacts).where(inArray(contacts.id, createdContactIds));
    await db.delete(users).where(inArray(users.id, createdUserIds));
    await db.delete(companies).where(inArray(companies.id, createdCompanyIds));
    await app.close();
  });

  it("GET & PUT /api/settings/company prefill and persist billingAddress, and handle unassigned companyId cleanly", async () => {
    const emptyGet = await app.inject({
      method: "GET",
      url: "/api/settings/company",
      headers: headersNoCompany,
    });
    expect(emptyGet.statusCode).toBe(200);
    expect(emptyGet.json()).toMatchObject({
      success: true,
      hasCompany: false,
      company: null,
    });

    const deniedPut = await app.inject({
      method: "PUT",
      url: "/api/settings/company",
      headers: headersNoCompany,
      payload: {
        name: "Orphan Co",
        taxId: "ES0000",
        billingAddress: "Nowhere",
      },
    });
    expect(deniedPut.statusCode).toBe(400);

    const getA = await app.inject({
      method: "GET",
      url: "/api/settings/company",
      headers: headersA,
    });
    expect(getA.statusCode).toBe(200);
    expect(getA.json()).toMatchObject({
      success: true,
      hasCompany: true,
      company: {
        id: companyAId,
        name: "Alpha Maritime S.L.",
        taxId: "ESB11111111",
        billingAddress: "Muelle de Poniente 10, Barcelona",
      },
    });

    const putA = await app.inject({
      method: "PUT",
      url: "/api/settings/company",
      headers: headersA,
      payload: {
        name: "Alpha Maritime Global S.A.",
        taxId: "ESA99999999",
        billingAddress: "World Trade Center 2, 08039 Barcelona",
      },
    });
    expect(putA.statusCode).toBe(200);
    expect(putA.json().company.billingAddress).toBe(
      "World Trade Center 2, 08039 Barcelona",
    );

    const verifyGetA = await app.inject({
      method: "GET",
      url: "/api/settings/company",
      headers: headersA,
    });
    expect(verifyGetA.statusCode).toBe(200);
    expect(verifyGetA.json().company).toMatchObject({
      name: "Alpha Maritime Global S.A.",
      taxId: "ESA99999999",
      billingAddress: "World Trade Center 2, 08039 Barcelona",
    });
  });

  it("GET & PUT /api/settings/profile persist and prefill timezone and contact fields", async () => {
    const putProfile = await app.inject({
      method: "PUT",
      url: "/api/settings/profile",
      headers: headersA,
      payload: {
        firstName: "Elena",
        lastName: "Navarro",
        phone: "+34 611 222 333",
        timezone: "Eastern Time (ET) - US & Canada",
      },
    });
    expect(putProfile.statusCode).toBe(200);
    expect(putProfile.json().profile.timezone).toBe(
      "Eastern Time (ET) - US & Canada",
    );

    const getProfile = await app.inject({
      method: "GET",
      url: "/api/settings/profile",
      headers: headersA,
    });
    expect(getProfile.statusCode).toBe(200);
    expect(getProfile.json().profile).toMatchObject({
      firstName: "Elena",
      lastName: "Navarro",
      phone: "+34 611 222 333",
      timezone: "Eastern Time (ET) - US & Canada",
    });

    const [dbUser] = await db
      .select()
      .from(users)
      .where(eq(users.id, userAId))
      .limit(1);
    expect(dbUser?.timezone).toBe("Eastern Time (ET) - US & Canada");
  });

  it("GET & PUT /api/settings/notifications persist per-user preferences cleanly", async () => {
    const initialGet = await app.inject({
      method: "GET",
      url: "/api/settings/notifications",
      headers: headersA,
    });
    expect(initialGet.statusCode).toBe(200);
    expect(initialGet.json().preferences).toEqual({
      shipmentUpdates: true,
      invoiceApprovals: true,
      systemAlerts: true,
      weeklyReports: false,
    });

    const putRes = await app.inject({
      method: "PUT",
      url: "/api/settings/notifications",
      headers: headersA,
      payload: {
        shipmentUpdates: false,
        invoiceApprovals: true,
        systemAlerts: false,
        weeklyReports: true,
      },
    });
    expect(putRes.statusCode).toBe(200);

    const getUpdatedA = await app.inject({
      method: "GET",
      url: "/api/settings/notifications",
      headers: headersA,
    });
    expect(getUpdatedA.json().preferences).toEqual({
      shipmentUpdates: false,
      invoiceApprovals: true,
      systemAlerts: false,
      weeklyReports: true,
    });

    // User B (CUSTOMER self-service role) keeps defaults unaffected and can persist own preferences
    const getB = await app.inject({
      method: "GET",
      url: "/api/settings/notifications",
      headers: headersB,
    });
    expect(getB.json().preferences).toEqual({
      shipmentUpdates: true,
      invoiceApprovals: true,
      systemAlerts: true,
      weeklyReports: false,
    });

    const putB = await app.inject({
      method: "PUT",
      url: "/api/settings/notifications",
      headers: headersB,
      payload: {
        shipmentUpdates: false,
        invoiceApprovals: false,
        systemAlerts: true,
        weeklyReports: true,
      },
    });
    expect(putB.statusCode).toBe(200);
  });

  it("GET & PUT /api/passkeys/policy persist isolated step-up security policies per tenant company", async () => {
    const putA = await app.inject({
      method: "PUT",
      url: "/api/passkeys/policy",
      headers: headersA,
      payload: {
        requirePasskeyForCustomsClearance: false,
        requirePasskeyForEblRelease: true,
        requirePasskeyForHighValuePayouts: false,
        payoutThresholdEur: 125000,
      },
    });
    expect(putA.statusCode).toBe(200);
    expect(putA.json().policy.payoutThresholdEur).toBe(125000);

    // Tenant A reads back its saved policy from SQLite
    const getA = await app.inject({
      method: "GET",
      url: "/api/passkeys/policy",
      headers: headersA,
    });
    expect(getA.statusCode).toBe(200);
    expect(getA.json().policy).toEqual({
      requirePasskeyForCustomsClearance: false,
      requirePasskeyForEblRelease: true,
      requirePasskeyForHighValuePayouts: false,
      payoutThresholdEur: 125000,
    });

    // Tenant B remains at default policy without cross-tenant contamination
    const getB = await app.inject({
      method: "GET",
      url: "/api/passkeys/policy",
      headers: headersB,
    });
    expect(getB.statusCode).toBe(200);
    expect(getB.json().policy).toEqual(DEFAULT_STEP_UP_POLICY);

    // Non-ADMIN roles (external CUSTOMER and internal OPERATIONS) are rejected with 403
    const forbiddenCustomer = await app.inject({
      method: "PUT",
      url: "/api/passkeys/policy",
      headers: headersB,
      payload: {
        requirePasskeyForCustomsClearance: false,
        requirePasskeyForEblRelease: false,
        requirePasskeyForHighValuePayouts: false,
        payoutThresholdEur: 1000,
      },
    });
    expect(forbiddenCustomer.statusCode).toBe(403);

    const opsHeaders = {
      authorization: `Bearer ${signUserToken({
        id: userAId,
        email: `t122_a_${suffix}@atlas.local`,
        role: "OPERATIONS",
        companyId: companyAId,
      })}`,
    };
    const forbiddenOps = await app.inject({
      method: "PUT",
      url: "/api/passkeys/policy",
      headers: opsHeaders,
      payload: {
        requirePasskeyForCustomsClearance: false,
        requirePasskeyForEblRelease: false,
        requirePasskeyForHighValuePayouts: false,
        payoutThresholdEur: 1000,
      },
    });
    expect(forbiddenOps.statusCode).toBe(403);

    // ADMIN without assigned companyId gets clean 200 default on GET and 400 (no FK 500) on PUT
    const getNoCompany = await app.inject({
      method: "GET",
      url: "/api/passkeys/policy",
      headers: headersNoCompany,
    });
    expect(getNoCompany.statusCode).toBe(200);
    expect(getNoCompany.json().policy).toEqual(DEFAULT_STEP_UP_POLICY);

    const putNoCompany = await app.inject({
      method: "PUT",
      url: "/api/passkeys/policy",
      headers: headersNoCompany,
      payload: {
        requirePasskeyForCustomsClearance: true,
        requirePasskeyForEblRelease: true,
        requirePasskeyForHighValuePayouts: true,
        payoutThresholdEur: 50000,
      },
    });
    expect(putNoCompany.statusCode).toBe(400);
    expect(putNoCompany.json().error).toContain(
      "Asocia tu usuario a una compañía",
    );
  });
});
