/**
 * @file user-profile-password-persistence.test.ts
 * @description Integration test for sovereign user profile and password rotation persistence in SQLite WAL.
 * Verifies that updating profile or password permanently updates the database and is never overwritten by seeds.
 */

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import app from "../src/app.js";
import { db } from "../src/db/index.js";
import { users, contacts, companies } from "../src/db/schema/core.js";
import { eq } from "drizzle-orm";
import {
  hashPassword,
  verifyPassword,
  createSession,
  createSessionCookie,
} from "../src/lib/auth.js";

describe("Sovereign User Profile & Password Persistence", () => {
  const masterUserId = "admin_user_id";
  const masterEmail = "admin@atlas.com";
  let originalPasswordHash: string | null = null;

  beforeAll(async () => {
    await app.ready();

    // Ensure holding company exists
    await db
      .insert(companies)
      .values({
        id: "comp_atlas_holding",
        name: "Atlas Logistics Group Holding S.A.",
        taxId: "ESA00000000",
      })
      .onConflictDoNothing();

    // Fetch existing admin user or seed baseline
    const existing = await db
      .select()
      .from(users)
      .where(eq(users.id, masterUserId))
      .limit(1);

    if (existing.length > 0) {
      originalPasswordHash = existing[0].hashedPassword;
    } else {
      const defaultHash = await hashPassword("InitialPassword2026!");
      await db.insert(users).values({
        id: masterUserId,
        email: masterEmail,
        hashedPassword: defaultHash,
        role: "ADMIN",
        companyId: "comp_atlas_holding",
      });
      originalPasswordHash = defaultHash;
    }
  });

  afterAll(async () => {
    // Restore initial password hash for consistency in other test runs
    if (originalPasswordHash) {
      await db
        .update(users)
        .set({ hashedPassword: originalPasswordHash })
        .where(eq(users.id, masterUserId));
    }
    await app.close();
  });

  it("updates personal contact profile and reflects changes in contacts table and /api/auth/me", async () => {
    const session = await createSession(masterUserId);
    const cookie = createSessionCookie(session.id);

    const updateRes = await app.inject({
      method: "PUT",
      url: "/api/settings/profile",
      payload: {
        firstName: "Master",
        lastName: "Administrator",
        phone: "+34 612 345 678",
        timezone: "Central European Time (CET)",
      },
      cookies: {
        [cookie.name]: cookie.value,
      },
    });

    expect(updateRes.statusCode).toBe(200);
    const updateBody = JSON.parse(updateRes.body);
    expect(updateBody.success).toBe(true);

    // Verify contact row exists in SQLite WAL
    const contactRows = await db
      .select()
      .from(contacts)
      .where(eq(contacts.id, `contact_${masterUserId}`))
      .limit(1);

    expect(contactRows.length).toBe(1);
    expect(contactRows[0].firstName).toBe("Master");
    expect(contactRows[0].lastName).toBe("Administrator");
    expect(contactRows[0].phone).toBe("+34 612 345 678");

    // Verify /api/auth/me returns the updated full name and contact data
    const meRes = await app.inject({
      method: "GET",
      url: "/api/auth/me",
      cookies: {
        [cookie.name]: cookie.value,
      },
    });

    expect(meRes.statusCode).toBe(200);
    const meBody = JSON.parse(meRes.body);
    expect(meBody.authenticated).toBe(true);
    expect(meBody.user.name).toBe("Master Administrator");
    expect(meBody.user.firstName).toBe("Master");
    expect(meBody.user.lastName).toBe("Administrator");
    expect(meBody.user.phone).toBe("+34 612 345 678");
  });

  it("updates password permanently and verifies authentication with the new password", async () => {
    // Setup known current password
    const currentPass = "MyCurrentSecret123!";
    const newPass = "MyNewSovereignPass2026!";
    const currentHash = await hashPassword(currentPass);

    await db
      .update(users)
      .set({ hashedPassword: currentHash })
      .where(eq(users.id, masterUserId));

    const session = await createSession(masterUserId);
    const cookie = createSessionCookie(session.id);

    // Attempt rotation with incorrect password
    const failRes = await app.inject({
      method: "PUT",
      url: "/api/settings/password",
      payload: {
        currentPassword: "WrongPassword!",
        newPassword: newPass,
      },
      cookies: {
        [cookie.name]: cookie.value,
      },
    });

    expect(failRes.statusCode).toBe(400);

    // Rotate with correct password
    const successRes = await app.inject({
      method: "PUT",
      url: "/api/settings/password",
      payload: {
        currentPassword: currentPass,
        newPassword: newPass,
      },
      cookies: {
        [cookie.name]: cookie.value,
      },
    });

    expect(successRes.statusCode).toBe(200);
    const successBody = JSON.parse(successRes.body);
    expect(successBody.success).toBe(true);

    // Verify database record has updated password hash and verifies with newPass
    const userRows = await db
      .select()
      .from(users)
      .where(eq(users.id, masterUserId))
      .limit(1);

    expect(userRows.length).toBe(1);
    const isNewPassValid = await verifyPassword(
      newPass,
      userRows[0].hashedPassword!,
    );
    expect(isNewPassValid).toBe(true);

    // Verify old password is completely invalid
    const isOldPassValid = await verifyPassword(
      currentPass,
      userRows[0].hashedPassword!,
    );
    expect(isOldPassValid).toBe(false);
  });
});
