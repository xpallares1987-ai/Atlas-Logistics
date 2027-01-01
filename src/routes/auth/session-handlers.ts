/**
 * @file session-handlers.ts
 * @description Handlers for password login, lockout checks, current-session lookup, and logout.
 * @module @atlas/api/routes/auth/session-handlers
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../../db/index.js";
import {
  users,
  contacts,
  userTotpCredentials,
  authAuditLogs,
} from "../../db/schema/core.js";
import { eq, and, sql } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { getJWTConfig } from "../../config/jwt.js";
import {
  verifyPassword,
  invalidateSession,
  createSession,
  hashSessionToken,
  createSessionCookie,
  createBlankSessionCookie,
  SESSION_COOKIE_NAME,
} from "../../lib/auth.js";
import { randomBytes } from "node:crypto";
import { issueMfaTicket } from "../../lib/mfa-ticket.js";
import { hashIp, getTimingDummyHash, type LoginBody } from "./helpers.js";

export async function handleLogin(
  request: FastifyRequest<{ Body: LoginBody }>,
  reply: FastifyReply,
) {
  const { email: rawEmail, password } = request.body || {};
  // Emails are matched case-insensitively ("Ana@x.com" is "ana@x.com").
  const email =
    typeof rawEmail === "string" ? rawEmail.trim().toLowerCase() : "";
  const ip = request.ip;
  const userAgent = request.headers["user-agent"] || "";

  if (!email || !password) {
    return reply.code(400).send({ error: "Email and password are required" });
  }

  try {
    const userResult = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);

    if (userResult.length === 0) {
      // Spend the same scrypt time as a real check so response timing
      // does not reveal which emails have accounts.
      await verifyPassword(password, await getTimingDummyHash());
      await db.insert(authAuditLogs).values({
        id: `audit_${randomBytes(12).toString("hex")}`,
        email,
        eventType: "LOGIN_FAILED",
        ipHash: hashIp(ip),
        userAgent,
        status: "FAILURE",
        failureReason: "User not found",
      });
      return reply.code(401).send({ error: "Invalid credentials" });
    }

    const user = userResult[0];

    // 1. Check account lockout state
    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > Date.now()) {
      await db.insert(authAuditLogs).values({
        id: `audit_${randomBytes(12).toString("hex")}`,
        userId: user.id,
        email,
        eventType: "ACCOUNT_LOCKED",
        ipHash: hashIp(ip),
        userAgent,
        status: "FAILURE",
        failureReason: "Account locked",
      });
      return reply.code(423).send({
        error:
          "Account is temporarily locked due to excessive failed attempts. Try again later.",
      });
    }

    if (!user.hashedPassword) {
      await verifyPassword(password, await getTimingDummyHash());
      return reply.code(401).send({ error: "Invalid credentials" });
    }

    // 2. Verify password with constant-time Scrypt
    const isPasswordValid = await verifyPassword(password, user.hashedPassword);

    if (!isPasswordValid) {
      const failed = (user.failedAttempts || 0) + 1;
      const lockedUntil =
        failed >= 5 ? new Date(Date.now() + 15 * 60 * 1000) : null;

      await db
        .update(users)
        .set({ failedAttempts: failed, lockedUntil })
        .where(eq(users.id, user.id));

      await db.insert(authAuditLogs).values({
        id: `audit_${randomBytes(12).toString("hex")}`,
        userId: user.id,
        email,
        eventType: failed >= 5 ? "ACCOUNT_LOCKED" : "LOGIN_FAILED",
        ipHash: hashIp(ip),
        userAgent,
        status: "FAILURE",
        failureReason:
          failed >= 5 ? "Max failed attempts reached" : "Invalid password",
      });

      return reply.code(401).send({ error: "Invalid credentials" });
    }

    // Reset failed attempts on success
    if (user.failedAttempts > 0 || user.lockedUntil) {
      await db
        .update(users)
        .set({ failedAttempts: 0, lockedUntil: null })
        .where(eq(users.id, user.id));
    }

    // 3. Check if user has TOTP MFA enabled
    const totpRecords = await db
      .select()
      .from(userTotpCredentials)
      .where(
        and(
          eq(userTotpCredentials.userId, user.id),
          eq(userTotpCredentials.enabled, true),
        ),
      )
      .limit(1);

    const { secret } = getJWTConfig();

    if (totpRecords.length > 0) {
      // Require second factor
      const mfaTicket = issueMfaTicket(user.id);

      await db.insert(authAuditLogs).values({
        id: `audit_${randomBytes(12).toString("hex")}`,
        userId: user.id,
        email,
        eventType: "MFA_CHALLENGE",
        ipHash: hashIp(ip),
        userAgent,
        status: "SUCCESS",
      });

      return reply.send({
        success: true,
        mfaRequired: true,
        mfaTicket,
      });
    }

    // 4. Issue session and JWT
    const userRecord = user as unknown as Record<string, unknown>;
    const firstName =
      typeof userRecord.firstName === "string"
        ? userRecord.firstName
        : undefined;
    const lastName =
      typeof userRecord.lastName === "string" ? userRecord.lastName : undefined;
    const userName =
      firstName && lastName
        ? `${firstName} ${lastName}`
        : user.email.split("@")[0];

    const session = await createSession(user.id, {
      userAgent: userAgent || null,
      ipAddress: ip || null,
    });
    const sessionCookie = createSessionCookie(session.id);
    reply.setCookie(
      sessionCookie.name,
      sessionCookie.value,
      sessionCookie.attributes,
    );

    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        name: userName,
        companyId: user.companyId,
        sid: hashSessionToken(session.id),
      },
      secret,
      { expiresIn: "24h" },
    );

    await db.insert(authAuditLogs).values({
      id: `audit_${randomBytes(12).toString("hex")}`,
      userId: user.id,
      email,
      eventType: "LOGIN_SUCCESS",
      ipHash: hashIp(ip),
      userAgent,
      status: "SUCCESS",
    });

    return reply.send({
      success: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        name: userName,
        role: user.role,
        companyId: user.companyId,
      },
    });
  } catch (error: unknown) {
    request.log.error(error);
    return reply.code(500).send({ error: "Internal server error" });
  }
}

export async function handleGetMe(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      const token = authHeader.split(" ")[1];
      const decoded = jwt.verify(token, getJWTConfig().secret, {
        algorithms: ["HS256"],
      }) as {
        id?: string;
        email?: string;
        role?: string;
        companyId?: string;
        sid?: string;
        step?: unknown;
        aud?: unknown;
        [key: string]: unknown;
      };

      if (decoded.step !== undefined || decoded.aud !== undefined) {
        return reply.code(401).send({
          success: false,
          authenticated: false,
          error: "Invalid token type",
        });
      }

      let resolvedUser: {
        id: string;
        email: string;
        role: string;
        companyId: string | null;
      };
      if (typeof decoded.sid === "string" && decoded.sid.length > 0) {
        const { resolveTokenSession } = await import("../../lib/auth.js");
        const resolved = await resolveTokenSession(decoded.sid);
        if (!resolved || resolved.userId !== decoded.id) {
          return reply.code(401).send({
            success: false,
            authenticated: false,
            error: "Session revoked or expired",
          });
        }
        resolvedUser = {
          id: resolved.userId,
          email: resolved.email,
          role: resolved.role,
          companyId: resolved.companyId,
        };
      } else if (process.env.NODE_ENV !== "test") {
        // Exact parity with src/middleware/auth.ts: refuse sessionless tokens outside test.
        return reply.code(401).send({
          success: false,
          authenticated: false,
          error: "Invalid or expired authorization token",
        });
      } else {
        resolvedUser = {
          id: String(decoded.id || ""),
          email: String(decoded.email || ""),
          role: String(decoded.role || ""),
          companyId:
            typeof decoded.companyId === "string" ? decoded.companyId : null,
        };
      }

      let name = "";
      let firstName = "";
      let lastName = "";
      let phone = "";
      const targetId = resolvedUser.id;
      if (targetId) {
        const contactRows = await db
          .select()
          .from(contacts)
          .where(eq(contacts.id, `contact_${targetId}`))
          .limit(1);
        if (contactRows.length > 0) {
          firstName = contactRows[0].firstName || "";
          lastName = contactRows[0].lastName || "";
          phone = contactRows[0].phone || "";
          name = `${firstName} ${lastName}`.trim();
        }
      }

      return reply.send({
        success: true,
        authenticated: true,
        user: {
          id: resolvedUser.id,
          email: resolvedUser.email,
          role: resolvedUser.role,
          companyId: resolvedUser.companyId,
          name: name || resolvedUser.email || "User",
          firstName,
          lastName,
          phone,
        },
      });
    }

    // Fall back to native session cookie
    const sessionId = request.cookies?.[SESSION_COOKIE_NAME];
    if (sessionId) {
      const { validateSession } = await import("../../lib/auth.js");
      const { session, user } = await validateSession(sessionId);
      if (session && user) {
        let name = "";
        let firstName = "";
        let lastName = "";
        let phone = "";
        if (user.id) {
          const contactRows = await db
            .select()
            .from(contacts)
            .where(eq(contacts.id, `contact_${user.id}`))
            .limit(1);
          if (contactRows.length > 0) {
            firstName = contactRows[0].firstName || "";
            lastName = contactRows[0].lastName || "";
            phone = contactRows[0].phone || "";
            name = `${firstName} ${lastName}`.trim();
          }
        }

        return reply.send({
          success: true,
          authenticated: true,
          user: {
            id: user.id,
            email: user.email,
            role: user.role,
            companyId: user.companyId,
            name: name || user.email || "User",
            firstName,
            lastName,
            phone,
          },
        });
      }
    }

    return reply.code(200).send({
      success: true,
      authenticated: false,
      user: null,
    });
  } catch (err: unknown) {
    request.log.warn({ err }, "Failed to authenticate in /me");
    return reply.code(401).send({ error: "Invalid token" });
  }
}

export async function handleLogout(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  try {
    const sessionToken = request.cookies?.[SESSION_COOKIE_NAME];
    if (sessionToken) {
      await invalidateSession(sessionToken);
    }
    // A Bearer token bound to a session ends with it (see authMiddleware).
    const authHeader = request.headers.authorization;
    if (authHeader?.startsWith("Bearer ")) {
      try {
        const claims = jwt.verify(
          authHeader.substring(7),
          getJWTConfig().secret,
          { algorithms: ["HS256"] },
        ) as { sid?: unknown };
        if (typeof claims.sid === "string") {
          await invalidateSession(claims.sid);
        }
      } catch {
        // an invalid or expired token has nothing left to revoke
      }
    }
    const blank = createBlankSessionCookie();
    reply.setCookie(blank.name, blank.value, blank.attributes);

    const replyWithCookie = reply as FastifyReply & {
      clearCookie?: (name: string) => void;
    };
    if (typeof replyWithCookie.clearCookie === "function") {
      replyWithCookie.clearCookie("token");
      replyWithCookie.clearCookie("auth_session");
    }
    return reply.send({
      success: true,
      message: "Logged out successfully",
    });
  } catch {
    return reply.send({ success: true });
  }
}
