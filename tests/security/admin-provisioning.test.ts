/**
 * @file admin-provisioning.test.ts
 * @description Root admin provisioning safeguards: a non-admin user whose email
 * matches ADMIN_EMAIL is never treated as the root account, and disabling or
 * resetting the root admin password revokes its open sessions.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  email: string;
  role: string;
  hashedPassword: string | null;
};

const state = vi.hoisted(() => ({
  rows: [] as Row[],
  updates: [] as Array<Record<string, unknown>>,
  inserts: [] as Array<Record<string, unknown>>,
}));

vi.mock("../../src/db/index.js", () => {
  const chain = (rows: () => Row[]) => ({
    from: () => ({ where: async () => rows() }),
  });
  return {
    db: {
      select: () => chain(() => state.rows),
      update: () => ({
        set: (values: Record<string, unknown>) => ({
          where: async () => {
            state.updates.push(values);
          },
        }),
      }),
      insert: () => ({
        values: (values: Record<string, unknown>) => {
          state.inserts.push(values);
          const done = Promise.resolve();
          return Object.assign(done, { onConflictDoNothing: async () => {} });
        },
      }),
    },
  };
});

const invalidateUserSessions = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("../../src/lib/auth.js", () => ({
  hashPassword: vi.fn(async (p: string) => `hashed:${p}`),
  verifyPassword: vi.fn(
    async (password: string, hash: string) => hash === `hashed:${password}`,
  ),
  invalidateUserSessions,
}));

const {
  createAdmin,
  disableLegacyDefaultAdmin,
  resetAdminPassword,
  RootAdminConflictError,
} = await import("../../src/admin/admin.service.js");

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  state.rows = [];
  state.updates = [];
  state.inserts = [];
  invalidateUserSessions.mockClear();
  process.env.ADMIN_EMAIL = "ops@example.com";
  process.env.ADMIN_PASSWORD = "a-long-enough-password";
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("root admin lookup by ADMIN_EMAIL", () => {
  it("refuses to reset the password of a non-admin user that owns ADMIN_EMAIL", async () => {
    state.rows = [
      {
        id: "user_ops",
        email: "ops@example.com",
        role: "OPERATIONS",
        hashedPassword: "hashed:secret",
      },
    ];
    await expect(resetAdminPassword()).rejects.toBeInstanceOf(
      RootAdminConflictError,
    );
    expect(state.updates).toEqual([]);
    expect(invalidateUserSessions).not.toHaveBeenCalled();
  });

  it("skips boot provisioning without crashing when ADMIN_EMAIL is taken by a non-admin", async () => {
    state.rows = [
      {
        id: "user_ops",
        email: "ops@example.com",
        role: "OPERATIONS",
        hashedPassword: "hashed:secret",
      },
    ];
    await expect(createAdmin()).resolves.toBeUndefined();
    expect(state.inserts).toEqual([]);
    expect(state.updates).toEqual([]);
  });

  it("accepts an existing ADMIN row found by email", async () => {
    state.rows = [
      {
        id: "user_admin2",
        email: "ops@example.com",
        role: "ADMIN",
        hashedPassword: "hashed:old",
      },
    ];
    const result = await resetAdminPassword();
    expect(result.email).toBe("ops@example.com");
    expect(state.updates).toHaveLength(1);
  });
});

describe("session revocation", () => {
  it("revokes sessions when the legacy default password is disabled in production", async () => {
    process.env.NODE_ENV = "production";
    state.rows = [
      {
        id: "admin_user_id",
        email: "admin@atlas.com",
        role: "ADMIN",
        hashedPassword: "hashed:admin",
      },
    ];
    await expect(disableLegacyDefaultAdmin()).resolves.toBe(true);
    expect(invalidateUserSessions).toHaveBeenCalledWith("admin_user_id");
  });

  it("never disables a non-admin user who owns ADMIN_EMAIL", async () => {
    process.env.NODE_ENV = "production";
    state.rows = [
      {
        id: "user_ops",
        email: "ops@example.com",
        role: "OPERATIONS",
        hashedPassword: "hashed:admin",
      },
    ];
    await expect(disableLegacyDefaultAdmin()).resolves.toBe(false);
    expect(state.updates).toEqual([]);
    expect(invalidateUserSessions).not.toHaveBeenCalled();
  });

  it("revokes sessions when the root admin password is reset", async () => {
    state.rows = [
      {
        id: "admin_user_id",
        email: "admin@atlas.com",
        role: "ADMIN",
        hashedPassword: "hashed:old",
      },
    ];
    await resetAdminPassword();
    expect(invalidateUserSessions).toHaveBeenCalledWith("admin_user_id");
  });
});
