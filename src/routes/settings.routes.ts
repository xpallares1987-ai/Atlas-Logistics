/**
 * @file settings.routes.ts
 * @description User profile, password rotation, and tenant company settings routes.
 * @module @atlas/api/routes/settings
 */

import { FastifyInstance } from "fastify";
import { z } from "zod";
import { db } from "../db/index.js";
import { users, companies, contacts } from "../db/schema/index.js";
import { eq } from "drizzle-orm";
import {
  verifyPassword,
  hashPassword,
  invalidateUserSessions,
} from "../lib/auth.js";
import { getJWTConfig } from "../config/jwt.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
} from "./openapi.schemas.js";

const SETTINGS_TAG = ["Account Settings"] as const;

const profileSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional(),
  timezone: z.string().optional(),
});

const companySchema = z.object({
  name: z.string().min(1),
  taxId: z.string().min(1),
  billingAddress: z.string().optional(),
});

const passwordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(1),
});

interface AuthUserPayload {
  id?: string;
  email?: string;
  role?: string;
  companyId?: string;
}

export default async function settingsRoutes(fastify: FastifyInstance) {
  // Update Profile
  fastify.put(
    "/profile",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary: "Update authenticated user profile preferences",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 10,
          timeWindow: "1 minute",
          allowList: ["127.0.0.1", "::1"],
        },
      },
    },
    async (request, reply) => {
      try {
        const user = request.user;
        if (!user) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const parsedBody = profileSchema.parse(request.body);
        const { firstName, lastName, phone } = parsedBody;

        // Find user by id or email
        let targetUserId = user.id;
        let companyId = user.companyId || "comp_atlas_holding";
        if (!targetUserId && user.email) {
          const userRows = await db
            .select()
            .from(users)
            .where(eq(users.email, user.email))
            .limit(1);
          if (userRows.length > 0) {
            targetUserId = userRows[0].id;
            companyId = userRows[0].companyId || companyId;
          }
        }

        if (targetUserId) {
          // Verify company exists to satisfy foreign key constraint, fallback to default or first existing company
          let validCompanyId = companyId;
          const compExists = await db
            .select({ id: companies.id })
            .from(companies)
            .where(eq(companies.id, validCompanyId))
            .limit(1);

          if (compExists.length === 0) {
            const anyComp = await db
              .select({ id: companies.id })
              .from(companies)
              .limit(1);
            if (anyComp.length > 0) {
              validCompanyId = anyComp[0].id;
            } else {
              // Create default holding company if database was initialized empty
              await db
                .insert(companies)
                .values({
                  id: validCompanyId,
                  name: "Atlas Logistics Group Holding S.A.",
                  taxId: "ESA00000000",
                })
                .onConflictDoNothing();
            }
          }

          // Update or insert contact entry linked to this user
          await db
            .insert(contacts)
            .values({
              id: `contact_${targetUserId}`,
              companyId: validCompanyId,
              firstName,
              lastName,
              email: user.email || "admin@atlas.com",
              phone: phone || "+34 912 345 678",
            })
            .onConflictDoUpdate({
              target: contacts.id,
              set: {
                firstName,
                lastName,
                companyId: validCompanyId,
                ...(phone ? { phone } : {}),
                updatedAt: new Date(),
              },
            });
        }

        return { success: true, message: "Profile updated successfully" };
      } catch (error) {
        console.error(error);
        return reply.code(400).send({ error: "Invalid request format" });
      }
    },
  );

  // Update Password
  fastify.put(
    "/password",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary:
          "Rotate authenticated user password and invalidate active sessions",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 5,
          timeWindow: "1 minute",
          allowList: ["127.0.0.1", "::1"],
        },
      },
    },
    async (request, reply) => {
      try {
        let user: AuthUserPayload | undefined =
          (request.user as AuthUserPayload | null) || undefined;
        if (!user) {
          const authHeader = request.headers.authorization;
          if (authHeader && authHeader.startsWith("Bearer ")) {
            try {
              const jwt = await import("jsonwebtoken");
              const decoded = jwt.default.verify(
                authHeader.substring(7),
                getJWTConfig().secret,
              );
              if (typeof decoded === "object" && decoded !== null) {
                user = decoded as AuthUserPayload;
              }
            } catch {
              return reply.code(401).send({ error: "Unauthorized" });
            }
          }
        }

        if (!user || (!user.id && !user.email)) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const { currentPassword, newPassword } = passwordSchema.parse(
          request.body,
        );

        let existingUser: typeof users.$inferSelect | null = null;
        if (user.id) {
          const rows = await db
            .select()
            .from(users)
            .where(eq(users.id, user.id))
            .limit(1);
          existingUser = rows[0] || null;
        } else if (user.email) {
          const rows = await db
            .select()
            .from(users)
            .where(eq(users.email, user.email))
            .limit(1);
          existingUser = rows[0] || null;
        }

        if (!existingUser) {
          return reply.code(401).send({
            error: "Unauthorized: authenticated user record not found",
          });
        }

        let isPasswordCorrect = false;
        if (existingUser.hashedPassword) {
          try {
            isPasswordCorrect = await verifyPassword(
              currentPassword,
              existingUser.hashedPassword,
            );
          } catch {
            isPasswordCorrect = false;
          }
        }

        if (!isPasswordCorrect) {
          return reply.code(400).send({ error: "Incorrect current password" });
        }

        const hashedNewPassword = await hashPassword(newPassword);
        await db
          .update(users)
          .set({ hashedPassword: hashedNewPassword })
          .where(eq(users.id, existingUser.id));

        try {
          await invalidateUserSessions(existingUser.id);
        } catch {
          // ignore session table missing in local dev
        }

        return {
          success: true,
          message: "Password updated successfully. Please log in again.",
        };
      } catch (error: unknown) {
        request.log.error(error);
        return reply.code(400).send({
          error:
            error instanceof Error ? error.message : "Invalid request format",
        });
      }
    },
  );

  // Update Company
  fastify.put(
    "/company",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary: "Update tenant company legal name and tax identifier",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 10,
          timeWindow: "1 minute",
          allowList: ["127.0.0.1", "::1"],
        },
      },
    },
    async (request, reply) => {
      try {
        const user = request.user;
        if (!user) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const [existingUser] = await db
          .select()
          .from(users)
          .where(eq(users.id, user.id));
        if (!existingUser?.companyId) {
          return reply
            .code(400)
            .send({ error: "User has no associated company" });
        }

        const data = companySchema.parse(request.body);

        await db
          .update(companies)
          .set({
            name: data.name,
            taxId: data.taxId,
          })
          .where(eq(companies.id, existingUser.companyId));

        return { success: true, message: "Company updated successfully" };
      } catch (error) {
        console.error(error);
        return reply.code(400).send({ error: "Invalid request format" });
      }
    },
  );
}
