/**
 * @file settings.routes.ts
 * @description User profile, timezone, notification preferences, password rotation, and tenant company settings routes.
 * @module @atlas/api/routes/settings
 */

import { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../db/index.js";
import {
  users,
  companies,
  contacts,
  userNotificationPreferences,
} from "../db/schema/index.js";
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
  openApiObject,
} from "./openapi.schemas.js";

const SETTINGS_TAG = ["Account Settings"] as const;
const DEFAULT_TIMEZONE = "Central European Time (CET)";
const DEFAULT_NOTIFICATION_PREFERENCES = {
  shipmentUpdates: true,
  invoiceApprovals: true,
  systemAlerts: true,
  weeklyReports: false,
} as const;

const profileSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  phone: z.string().optional(),
  timezone: z.string().min(1).optional(),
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

const notificationsSchema = z.object({
  shipmentUpdates: z.boolean(),
  invoiceApprovals: z.boolean(),
  systemAlerts: z.boolean(),
  weeklyReports: z.boolean(),
});

interface AuthUserPayload {
  id?: string;
  email?: string;
  role?: string;
  companyId?: string;
}

async function resolveAuthPayload(
  request: FastifyRequest,
): Promise<AuthUserPayload | null> {
  const reqUser = (request.user as AuthUserPayload | null) || null;
  if (reqUser && (reqUser.id || reqUser.email)) {
    return reqUser;
  }

  const authHeader = request.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const jwt = await import("jsonwebtoken");
    const decoded = jwt.default.verify(
      authHeader.substring(7),
      getJWTConfig().secret,
    );
    if (typeof decoded === "object" && decoded !== null) {
      const candidate = decoded as AuthUserPayload;
      if (candidate.id || candidate.email) {
        return candidate;
      }
    }
  }

  return null;
}

async function resolveDbUser(
  request: FastifyRequest,
): Promise<typeof users.$inferSelect | null> {
  const payload = await resolveAuthPayload(request);
  if (!payload) return null;

  if (payload.id) {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.id, payload.id))
      .limit(1);
    if (rows[0]) return rows[0];
  }

  if (payload.email) {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.email, payload.email))
      .limit(1);
    if (rows[0]) return rows[0];
  }

  return null;
}

async function resolveCompanyIdForContact(
  preferredCompanyId: string | null | undefined,
): Promise<string> {
  const candidate = preferredCompanyId || "comp_atlas_holding";
  const exists = await db
    .select({ id: companies.id })
    .from(companies)
    .where(eq(companies.id, candidate))
    .limit(1);
  if (exists[0]) return exists[0].id;

  const anyComp = await db
    .select({ id: companies.id })
    .from(companies)
    .limit(1);
  if (anyComp[0]) return anyComp[0].id;

  await db
    .insert(companies)
    .values({
      id: candidate,
      name: "Atlas Logistics Group Holding S.A.",
      taxId: "ESA00000000",
    })
    .onConflictDoNothing();
  return candidate;
}

export default async function settingsRoutes(fastify: FastifyInstance) {
  // Get Profile
  fastify.get(
    "/profile",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary: "Retrieve authenticated user profile and timezone preferences",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const existingUser = await resolveDbUser(request);
        if (!existingUser) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const [contactRow] = await db
          .select()
          .from(contacts)
          .where(eq(contacts.id, `contact_${existingUser.id}`))
          .limit(1);

        return reply.send({
          success: true,
          profile: {
            id: existingUser.id,
            email: existingUser.email,
            role: existingUser.role,
            companyId: existingUser.companyId ?? null,
            firstName: contactRow?.firstName ?? "",
            lastName: contactRow?.lastName ?? "",
            phone: contactRow?.phone ?? "",
            timezone: existingUser.timezone || DEFAULT_TIMEZONE,
          },
        });
      } catch (error) {
        request.log.error(error);
        return reply.code(500).send({ error: "Failed to load user profile" });
      }
    },
  );

  // Update Profile
  fastify.put(
    "/profile",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary: "Update authenticated user profile and timezone preferences",
        body: openApiObject({
          firstName: { type: "string" },
          lastName: { type: "string" },
          phone: { type: "string" },
          timezone: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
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
        const authPayload = await resolveAuthPayload(request);
        if (!authPayload) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const parsedBody = profileSchema.parse(request.body);
        const { firstName, lastName, phone, timezone } = parsedBody;
        const dbUser = await resolveDbUser(request);

        const targetUserId = dbUser?.id ?? authPayload.id;
        const nextTimezone =
          timezone !== undefined
            ? timezone.trim() || DEFAULT_TIMEZONE
            : (dbUser?.timezone ?? DEFAULT_TIMEZONE);

        if (dbUser && timezone !== undefined) {
          await db
            .update(users)
            .set({
              timezone: nextTimezone,
              updatedAt: new Date(),
            })
            .where(eq(users.id, dbUser.id));
        }

        if (targetUserId) {
          const validCompanyId = await resolveCompanyIdForContact(
            dbUser?.companyId ?? authPayload.companyId,
          );

          await db
            .insert(contacts)
            .values({
              id: `contact_${targetUserId}`,
              companyId: validCompanyId,
              firstName,
              lastName,
              email: dbUser?.email || authPayload.email || "admin@atlas.com",
              phone: phone || "+34 912 345 678",
            })
            .onConflictDoUpdate({
              target: contacts.id,
              set: {
                firstName,
                lastName,
                companyId: validCompanyId,
                ...(phone !== undefined ? { phone } : {}),
                updatedAt: new Date(),
              },
            });
        }

        return reply.send({
          success: true,
          message: "Profile updated successfully",
          profile: {
            id: targetUserId ?? null,
            email: dbUser?.email || authPayload.email || "",
            role: dbUser?.role || authPayload.role || "",
            companyId: dbUser?.companyId ?? authPayload.companyId ?? null,
            firstName,
            lastName,
            phone: phone ?? "",
            timezone: nextTimezone,
          },
        });
      } catch (error) {
        request.log.error(error);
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
        let existingUser: typeof users.$inferSelect | null = null;
        try {
          existingUser = await resolveDbUser(request);
        } catch {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        if (!existingUser) {
          return reply.code(401).send({
            error: "Unauthorized: authenticated user record not found",
          });
        }

        const { currentPassword, newPassword } = passwordSchema.parse(
          request.body,
        );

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
          .set({ hashedPassword: hashedNewPassword, updatedAt: new Date() })
          .where(eq(users.id, existingUser.id));

        try {
          await invalidateUserSessions(existingUser.id);
        } catch {
          // ignore session table missing in local dev
        }

        return reply.send({
          success: true,
          message: "Password updated successfully. Please log in again.",
        });
      } catch (error: unknown) {
        request.log.error(error);
        return reply.code(400).send({
          error:
            error instanceof Error ? error.message : "Invalid request format",
        });
      }
    },
  );

  // Get Company
  fastify.get(
    "/company",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary:
          "Retrieve authenticated user's associated company details and billing address",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const existingUser = await resolveDbUser(request);
        if (!existingUser) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        if (!existingUser.companyId) {
          return reply.send({
            success: true,
            hasCompany: false,
            company: null,
            message: "No company is currently associated with your account.",
          });
        }

        const [company] = await db
          .select()
          .from(companies)
          .where(eq(companies.id, existingUser.companyId))
          .limit(1);

        if (!company) {
          return reply.send({
            success: true,
            hasCompany: false,
            company: null,
            message: "Associated company record could not be found.",
          });
        }

        return reply.send({
          success: true,
          hasCompany: true,
          company: {
            id: company.id,
            name: company.name,
            taxId: company.taxId ?? "",
            billingAddress: company.billingAddress ?? "",
          },
        });
      } catch (error) {
        request.log.error(error);
        return reply
          .code(500)
          .send({ error: "Failed to load company settings" });
      }
    },
  );

  // Update Company
  fastify.put(
    "/company",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary:
          "Update tenant company legal name, tax identifier, and corporate billing address",
        body: openApiObject({
          name: { type: "string" },
          taxId: { type: "string" },
          billingAddress: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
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
        const existingUser = await resolveDbUser(request);
        if (!existingUser) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        if (!existingUser.companyId) {
          return reply.code(400).send({
            error: "User has no associated company",
            code: "NO_ASSOCIATED_COMPANY",
          });
        }

        const data = companySchema.parse(request.body);
        const billingAddress = data.billingAddress?.trim() ?? "";

        await db
          .update(companies)
          .set({
            name: data.name.trim(),
            taxId: data.taxId.trim(),
            billingAddress: billingAddress || null,
            updatedAt: new Date(),
          })
          .where(eq(companies.id, existingUser.companyId));

        return reply.send({
          success: true,
          message: "Company updated successfully",
          company: {
            id: existingUser.companyId,
            name: data.name.trim(),
            taxId: data.taxId.trim(),
            billingAddress,
          },
        });
      } catch (error) {
        request.log.error(error);
        return reply.code(400).send({ error: "Invalid request format" });
      }
    },
  );

  // Get Notification Preferences
  fastify.get(
    "/notifications",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary:
          "Retrieve persisted notification channel preferences for the authenticated user",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    async (request, reply) => {
      try {
        const existingUser = await resolveDbUser(request);
        if (!existingUser) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const [row] = await db
          .select()
          .from(userNotificationPreferences)
          .where(eq(userNotificationPreferences.userId, existingUser.id))
          .limit(1);

        return reply.send({
          success: true,
          preferences: row
            ? {
                shipmentUpdates: row.shipmentUpdates,
                invoiceApprovals: row.invoiceApprovals,
                systemAlerts: row.systemAlerts,
                weeklyReports: row.weeklyReports,
              }
            : { ...DEFAULT_NOTIFICATION_PREFERENCES },
        });
      } catch (error) {
        request.log.error(error);
        return reply
          .code(500)
          .send({ error: "Failed to load notification preferences" });
      }
    },
  );

  // Update Notification Preferences
  fastify.put(
    "/notifications",
    {
      schema: {
        tags: [...SETTINGS_TAG],
        summary:
          "Persist notification channel preferences for the authenticated user",
        body: openApiObject({
          shipmentUpdates: { type: "boolean" },
          invoiceApprovals: { type: "boolean" },
          systemAlerts: { type: "boolean" },
          weeklyReports: { type: "boolean" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.CI ? 10000 : 20,
          timeWindow: "1 minute",
          allowList: ["127.0.0.1", "::1"],
        },
      },
    },
    async (request, reply) => {
      try {
        const existingUser = await resolveDbUser(request);
        if (!existingUser) {
          return reply.code(401).send({ error: "Unauthorized" });
        }

        const parsed = notificationsSchema.safeParse(request.body);
        if (!parsed.success) {
          return reply.code(400).send({
            error: "Invalid notification preferences payload",
            issues: parsed.error.issues,
          });
        }

        const prefs = parsed.data;
        await db
          .insert(userNotificationPreferences)
          .values({
            id: `notif_${existingUser.id}`,
            userId: existingUser.id,
            shipmentUpdates: prefs.shipmentUpdates,
            invoiceApprovals: prefs.invoiceApprovals,
            systemAlerts: prefs.systemAlerts,
            weeklyReports: prefs.weeklyReports,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: userNotificationPreferences.userId,
            set: {
              shipmentUpdates: prefs.shipmentUpdates,
              invoiceApprovals: prefs.invoiceApprovals,
              systemAlerts: prefs.systemAlerts,
              weeklyReports: prefs.weeklyReports,
              updatedAt: new Date(),
            },
          });

        return reply.send({
          success: true,
          message: "Notification preferences saved",
          preferences: prefs,
        });
      } catch (error) {
        request.log.error(error);
        return reply.code(400).send({ error: "Invalid request format" });
      }
    },
  );
}
