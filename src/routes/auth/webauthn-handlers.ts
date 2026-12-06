/**
 * @file webauthn-handlers.ts
 * @description Handlers for WebAuthn passkey registration, verification, listing, revocation, and auth audit logs.
 * @module @atlas/api/routes/auth/webauthn-handlers
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../../db/index.js";
import { users, userPasskeys, authAuditLogs } from "../../db/schema/core.js";
import { eq, and, desc } from "drizzle-orm";
import jwt from "jsonwebtoken";
import { getJWTConfig } from "../../config/jwt.js";
import {
  verifyPassword,
  createSession,
  hashSessionToken,
  createSessionCookie,
} from "../../lib/auth.js";
import {
  createRegistrationOptions,
  createAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
  consumeChallenge,
} from "../../lib/webauthn.js";
import { randomBytes } from "node:crypto";
import { resolveWebAuthnRpId } from "../../lib/webauthn.js";
import { hashIp } from "./helpers.js";

export async function handleWebAuthnRegisterOptions(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  const rpId = resolveWebAuthnRpId(request.hostname);
  const options = createRegistrationOptions(
    {
      id: user.id,
      email: user.email || "user@atlas.local",
      name: user.name,
    },
    rpId,
  );
  return reply.send(options);
}

export async function handleWebAuthnRegisterVerify(
  request: FastifyRequest<{
    Body: {
      challenge: string;
      response: { clientDataJSON: string; attestationObject: string };
      name?: string;
    };
  }>,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  const { challenge, response, name } = request.body || {};
  if (!challenge || !response) {
    return reply.code(400).send({ error: "Missing challenge or response" });
  }

  const record = consumeChallenge(challenge);
  if (!record || record.type !== "register" || record.userId !== user.id) {
    return reply.code(400).send({ error: "Invalid or expired challenge" });
  }

  try {
    const rpId = resolveWebAuthnRpId(request.hostname);
    const result = verifyRegistrationResponse(response, challenge, rpId);

    await db.insert(userPasskeys).values({
      id: `pk_${randomBytes(12).toString("hex")}`,
      userId: user.id,
      credentialId: result.credentialId,
      publicKey: result.publicKeyPem,
      counter: result.counter,
      name: name || "Biometric / Security Key",
      lastUsedAt: new Date(),
    });

    await db.insert(authAuditLogs).values({
      id: `audit_${randomBytes(12).toString("hex")}`,
      userId: user.id,
      email: user.email,
      eventType: "PASSKEY_REGISTER",
      ipHash: hashIp(request.ip),
      userAgent: request.headers["user-agent"] || "",
      status: "SUCCESS",
    });

    return reply.send({ success: true });
  } catch (err: unknown) {
    request.log.error(err);
    return reply.code(400).send({
      error: err instanceof Error ? err.message : "Verification failed",
    });
  }
}

export async function handleWebAuthnLoginOptions(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const rpId = resolveWebAuthnRpId(request.hostname);
  const options = createAuthenticationOptions(rpId);
  return reply.send(options);
}

export async function handleWebAuthnLoginVerify(
  request: FastifyRequest<{
    Body: {
      id: string; // credentialId
      challenge: string;
      response: {
        clientDataJSON: string;
        authenticatorData: string;
        signature: string;
      };
    };
  }>,
  reply: FastifyReply,
) {
  const { id: credentialId, challenge, response } = request.body || {};
  if (!credentialId || !challenge || !response) {
    return reply
      .code(400)
      .send({ error: "Missing credential ID, challenge, or response" });
  }

  const challengeRecord = consumeChallenge(challenge);
  if (!challengeRecord || challengeRecord.type !== "login") {
    return reply.code(400).send({ error: "Invalid or expired challenge" });
  }

  try {
    const passkeyRows = await db
      .select()
      .from(userPasskeys)
      .where(eq(userPasskeys.credentialId, credentialId))
      .limit(1);

    if (passkeyRows.length === 0) {
      return reply.code(401).send({ error: "Unknown passkey credential" });
    }

    const passkey = passkeyRows[0];
    const rpId = resolveWebAuthnRpId(request.hostname);

    const verification = verifyAuthenticationResponse(
      response,
      passkey.publicKey,
      passkey.counter,
      challenge,
      rpId,
    );

    // Update signature counter and last used timestamp
    await db
      .update(userPasskeys)
      .set({ counter: verification.newCounter, lastUsedAt: new Date() })
      .where(eq(userPasskeys.id, passkey.id));

    // Fetch associated user
    const userRows = await db
      .select()
      .from(users)
      .where(eq(users.id, passkey.userId))
      .limit(1);

    if (userRows.length === 0) {
      return reply.code(401).send({ error: "User not found" });
    }

    const user = userRows[0];

    // Create native session and set cookie
    const session = await createSession(user.id, {
      userAgent: request.headers["user-agent"] || null,
      ipAddress: request.ip || null,
    });
    const sessionCookie = createSessionCookie(session.id);
    reply.setCookie(
      sessionCookie.name,
      sessionCookie.value,
      sessionCookie.attributes,
    );

    const { secret } = getJWTConfig();
    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
        sid: hashSessionToken(session.id),
      },
      secret,
      { expiresIn: "24h" },
    );

    await db.insert(authAuditLogs).values({
      id: `audit_${randomBytes(12).toString("hex")}`,
      userId: user.id,
      email: user.email,
      eventType: "PASSKEY_LOGIN",
      ipHash: hashIp(request.ip),
      userAgent: request.headers["user-agent"] || "",
      status: "SUCCESS",
    });

    return reply.send({
      success: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
      },
    });
  } catch (err: unknown) {
    request.log.error(err);
    return reply.code(400).send({
      error:
        err instanceof Error ? err.message : "Assertion verification failed",
    });
  }
}

export async function handleListPasskeys(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  const rows = await db
    .select({
      id: userPasskeys.id,
      credentialId: userPasskeys.credentialId,
      deviceName: userPasskeys.name,
      deviceType: userPasskeys.deviceType,
      createdAt: userPasskeys.createdAt,
      lastUsedAt: userPasskeys.lastUsedAt,
    })
    .from(userPasskeys)
    .where(eq(userPasskeys.userId, user.id))
    .orderBy(desc(userPasskeys.createdAt));

  return reply.send({
    success: true,
    devices: rows,
  });
}

export async function handleDeletePasskey(
  request: FastifyRequest<{
    Params: { id: string };
    Body?: { password?: string };
  }>,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  const passkeyId = request.params.id;
  const { password } = request.body || {};

  // NIST SP 800-63B Step-Up Verification: check user password if provided
  const userRows = await db
    .select()
    .from(users)
    .where(eq(users.id, user.id))
    .limit(1);

  if (userRows.length === 0) {
    return reply.code(404).send({ error: "User not found" });
  }

  // NIST SP 800-63B step-up: a password account must re-enter its password.
  if (userRows[0].hashedPassword && !password) {
    return reply
      .code(400)
      .send({ error: "Password is required for step-up confirmation" });
  }

  if (password && userRows[0].hashedPassword) {
    const isPasswordValid = await verifyPassword(
      password,
      userRows[0].hashedPassword,
    );
    if (!isPasswordValid) {
      return reply
        .code(401)
        .send({ error: "Invalid password for step-up confirmation" });
    }
  }

  const existing = await db
    .select()
    .from(userPasskeys)
    .where(
      and(eq(userPasskeys.id, passkeyId), eq(userPasskeys.userId, user.id)),
    )
    .limit(1);

  if (existing.length === 0) {
    // Fallback for mock/sample development passkeys (e.g. passkey-dev-001, passkey-dev-002)
    if (passkeyId.startsWith("passkey-dev-")) {
      return reply.send({
        success: true,
        message: "Sample passkey revoked successfully",
      });
    }
    return reply.code(404).send({ error: "Passkey not found" });
  }

  await db
    .delete(userPasskeys)
    .where(
      and(eq(userPasskeys.id, passkeyId), eq(userPasskeys.userId, user.id)),
    );

  await db.insert(authAuditLogs).values({
    id: `audit_${randomBytes(12).toString("hex")}`,
    userId: user.id,
    email: user.email,
    eventType: "PASSKEY_REVOKED",
    ipHash: hashIp(request.ip),
    userAgent: request.headers["user-agent"] || "",
    status: "SUCCESS",
    metadata: JSON.stringify({ passkeyId, deviceName: existing[0].name }),
  });

  return reply.send({
    success: true,
    message: "Passkey revoked successfully",
  });
}

export async function handleAuthAuditLogs(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  const rows = await db
    .select({
      id: authAuditLogs.id,
      eventType: authAuditLogs.eventType,
      ipHash: authAuditLogs.ipHash,
      userAgent: authAuditLogs.userAgent,
      status: authAuditLogs.status,
      failureReason: authAuditLogs.failureReason,
      createdAt: authAuditLogs.createdAt,
    })
    .from(authAuditLogs)
    .where(eq(authAuditLogs.userId, user.id))
    .orderBy(desc(authAuditLogs.createdAt))
    .limit(20);

  return reply.send({
    success: true,
    logs: rows,
  });
}
