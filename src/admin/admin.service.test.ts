import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import {
  createAdmin,
  disableLegacyDefaultAdmin,
  ROOT_ADMIN_ID,
} from "./admin.service.js";
import { db } from "../db/index.js";
import * as schema from "../db/schema/index.js";
import { hashPassword, verifyPassword } from "../lib/auth.js";

async function currentHash(): Promise<string | null> {
  const rows = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, ROOT_ADMIN_ID))
    .limit(1);
  return rows[0]?.hashedPassword ?? null;
}

async function setPassword(password: string): Promise<void> {
  await db
    .update(schema.users)
    .set({ hashedPassword: await hashPassword(password) })
    .where(eq(schema.users.id, ROOT_ADMIN_ID));
}

describe("root admin provisioning", () => {
  const originalEnv = process.env.NODE_ENV;
  let originalHash: string | null = null;

  beforeAll(async () => {
    await createAdmin();
    originalHash = await currentHash();
  });

  afterEach(() => {
    process.env.NODE_ENV = originalEnv;
  });

  afterAll(async () => {
    if (originalHash) {
      await db
        .update(schema.users)
        .set({ hashedPassword: originalHash })
        .where(eq(schema.users.id, ROOT_ADMIN_ID));
    }
  });

  it("never overwrites an existing admin password on boot", async () => {
    await setPassword("Rotated-Password-2026!");
    await createAdmin();
    const hash = await currentHash();
    expect(await verifyPassword("Rotated-Password-2026!", hash!)).toBe(true);
    expect(await verifyPassword("admin", hash!)).toBe(false);
  });

  it("disables the legacy default password in production", async () => {
    await setPassword("admin");
    process.env.NODE_ENV = "production";
    expect(await disableLegacyDefaultAdmin()).toBe(true);
    const hash = await currentHash();
    expect(await verifyPassword("admin", hash!)).toBe(false);
  });

  it("leaves a strong production password untouched", async () => {
    await setPassword("Strong-Production-Pass-1");
    process.env.NODE_ENV = "production";
    expect(await disableLegacyDefaultAdmin()).toBe(false);
    const hash = await currentHash();
    expect(await verifyPassword("Strong-Production-Pass-1", hash!)).toBe(true);
  });
});
