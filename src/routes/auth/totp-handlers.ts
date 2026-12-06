/**
 * @file totp-handlers.ts
 * @description Handlers for TOTP MFA enrollment, verification, login validation, and credential removal.
 * @module @atlas/api/routes/auth/totp-handlers
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import { FastifyReply, FastifyRequest } from "fastify";
import { db } from "../../db/index.js";
import {
  users,
  userTotpCredentials,
  authAuditLogs,
} from "../../db/schema/core.js";
import { eq, and } from "drizzle-orm";
import QRCode from "qrcode";
import jwt from "jsonwebtoken";
import { getJWTConfig } from "../../config/jwt.js";
import {
  verifyPassword,
  createSession,
  hashSessionToken,
  createSessionCookie,
} from "../../lib/auth.js";
import { encryptPII, decryptPII } from "../../lib/encryption.js";
import {
  generateTotpSecret,
  generateTotpUri,
  verifyTotpCode,
  generateBackupCodes,
  verifyAndConsumeBackupCode,
} from "../../lib/totp.js";
import { randomBytes } from "node:crypto";
import {
  claimTotpCode,
  isMfaTicketSpent,
  recordMfaFailure,
  spendMfaTicket,
  verifyMfaTicket,
} from "../../lib/mfa-ticket.js";
import { hashIp } from "./helpers.js";

export async function handleTotpSetup(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  // Re-running setup rotates the secret and clears `enabled`, which would
  // silently switch off an active second factor. Disabling goes through the
  // step-up DELETE /totp endpoint instead.
  const existing = await db
    .select({ enabled: userTotpCredentials.enabled })
    .from(userTotpCredentials)
    .where(eq(userTotpCredentials.userId, user.id))
    .limit(1);
  if (existing[0]?.enabled) {
    return reply.code(409).send({
      error: "TOTP MFA is already enabled; disable it before enrolling again",
    });
  }

  const secret = generateTotpSecret();
  const { plainCodes, hashedCodes } = await generateBackupCodes(8);
  const otpauthUri = generateTotpUri(user.email || "user@atlas.local", secret);

  const encrypted = encryptPII(secret);

  // Upsert in userTotpCredentials with enabled = false
  await db
    .insert(userTotpCredentials)
    .values({
      id: `totp_${randomBytes(12).toString("hex")}`,
      userId: user.id,
      encryptedSecret: encrypted.ciphertext,
      secretIv: encrypted.iv,
      secretAuthTag: encrypted.tag,
      backupCodes: JSON.stringify(hashedCodes),
      enabled: false,
    })
    .onConflictDoUpdate({
      target: userTotpCredentials.userId,
      set: {
        encryptedSecret: encrypted.ciphertext,
        secretIv: encrypted.iv,
        secretAuthTag: encrypted.tag,
        backupCodes: JSON.stringify(hashedCodes),
        enabled: false,
      },
    });

  let qrSvgDataUrl = "";
  try {
    const qrSvg = await QRCode.toString(otpauthUri, {
      type: "svg",
      margin: 1,
      width: 200,
      color: { dark: "#0f172a", light: "#ffffff" },
    });
    qrSvgDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent(qrSvg)}`;
  } catch (qrErr) {
    request.log.warn({ qrErr }, "Failed to generate QR SVG");
  }

  return reply.send({
    success: true,
    secret,
    otpauthUri,
    qrSvgDataUrl,
    backupCodes: plainCodes,
  });
}

export async function handleTotpVerify(
  request: FastifyRequest<{ Body: { code: string } }>,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  const { code } = request.body || {};
  if (!code) return reply.code(400).send({ error: "Code is required" });

  const rows = await db
    .select()
    .from(userTotpCredentials)
    .where(eq(userTotpCredentials.userId, user.id))
    .limit(1);

  if (rows.length === 0) {
    return reply.code(400).send({ error: "TOTP setup not initialized" });
  }

  const totpRecord = rows[0];
  const secret = decryptPII({
    ciphertext: totpRecord.encryptedSecret,
    iv: totpRecord.secretIv,
    tag: totpRecord.secretAuthTag,
  });

  const isValid = verifyTotpCode(secret, code.trim());
  if (!isValid) {
    return reply.code(400).send({ error: "Invalid TOTP code" });
  }

  await db
    .update(userTotpCredentials)
    .set({ enabled: true, verifiedAt: new Date() })
    .where(eq(userTotpCredentials.id, totpRecord.id));

  await db.insert(authAuditLogs).values({
    id: `audit_${randomBytes(12).toString("hex")}`,
    userId: user.id,
    email: user.email,
    eventType: "MFA_ENABLED",
    ipHash: hashIp(request.ip),
    userAgent: request.headers["user-agent"] || "",
    status: "SUCCESS",
  });

  return reply.send({ success: true, message: "MFA enabled successfully" });
}

/**
 * Reports the caller's TOTP enrolment state without exposing the secret.
 *
 * @returns `enabled` (verified second factor), `pendingSetup` (a secret was
 * issued but never verified) and the number of unused backup codes.
 */
export async function handleTotpStatus(
  request: FastifyRequest,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  const rows = await db
    .select({
      enabled: userTotpCredentials.enabled,
      verifiedAt: userTotpCredentials.verifiedAt,
      backupCodes: userTotpCredentials.backupCodes,
    })
    .from(userTotpCredentials)
    .where(eq(userTotpCredentials.userId, user.id))
    .limit(1);

  const record = rows[0];
  return reply.send({
    success: true,
    enabled: Boolean(record?.enabled),
    pendingSetup: Boolean(record && !record.enabled),
    verifiedAt: record?.verifiedAt ? record.verifiedAt.toISOString() : null,
    backupCodesRemaining: record?.enabled
      ? countBackupCodes(record.backupCodes)
      : 0,
  });
}

/**
 * Replaces the caller's backup codes with a fresh set (NIST SP 800-63B
 * step-up: password accounts must re-enter their password). The plain codes
 * are returned once; only their hashes are stored.
 */
export async function handleTotpRegenerateBackupCodes(
  request: FastifyRequest<{ Body?: { password?: string } }>,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  const stepUp = await verifyStepUpPassword(user.id, request.body?.password);
  if (!stepUp.ok) {
    return reply.code(stepUp.code).send({ error: stepUp.error });
  }

  const rows = await db
    .select({
      id: userTotpCredentials.id,
      enabled: userTotpCredentials.enabled,
    })
    .from(userTotpCredentials)
    .where(eq(userTotpCredentials.userId, user.id))
    .limit(1);
  if (!rows[0]?.enabled) {
    return reply.code(404).send({ error: "TOTP MFA is not enabled" });
  }

  const { plainCodes, hashedCodes } = await generateBackupCodes(8);
  await db
    .update(userTotpCredentials)
    .set({ backupCodes: JSON.stringify(hashedCodes) })
    .where(eq(userTotpCredentials.id, rows[0].id));

  await db.insert(authAuditLogs).values({
    id: `audit_${randomBytes(12).toString("hex")}`,
    userId: user.id,
    email: user.email,
    eventType: "MFA_BACKUP_CODES_REGENERATED",
    ipHash: hashIp(request.ip),
    userAgent: request.headers["user-agent"] || "",
    status: "SUCCESS",
  });

  return reply.send({ success: true, backupCodes: plainCodes });
}

/** Counts stored backup-code hashes; a malformed column counts as zero. */
function countBackupCodes(serialized: string): number {
  try {
    const parsed: unknown = JSON.parse(serialized);
    return Array.isArray(parsed) ? parsed.length : 0;
  } catch {
    return 0;
  }
}

type StepUpResult =
  { ok: true } | { ok: false; code: 400 | 401 | 404; error: string };

/**
 * NIST SP 800-63B step-up check shared by sensitive MFA mutations: an account
 * with a password must re-enter it; a passwordless (passkey-only) account
 * proceeds on its authenticated session.
 */
async function verifyStepUpPassword(
  userId: string,
  password: string | undefined,
): Promise<StepUpResult> {
  const userRows = await db
    .select({ hashedPassword: users.hashedPassword })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (userRows.length === 0) {
    return { ok: false, code: 404, error: "User not found" };
  }

  const { hashedPassword } = userRows[0];
  if (!hashedPassword) return { ok: true };

  if (!password) {
    return {
      ok: false,
      code: 400,
      error: "Password is required for step-up confirmation",
    };
  }

  const isPasswordValid = await verifyPassword(password, hashedPassword);
  return isPasswordValid
    ? { ok: true }
    : {
        ok: false,
        code: 401,
        error: "Invalid password for step-up confirmation",
      };
}

export async function handleTotpValidate(
  request: FastifyRequest<{ Body: { mfaTicket: string; code: string } }>,
  reply: FastifyReply,
) {
  const { mfaTicket, code } = request.body || {};
  if (!mfaTicket || !code) {
    return reply.code(400).send({ error: "mfaTicket and code are required" });
  }

  try {
    const decoded = verifyMfaTicket(mfaTicket);
    if (!decoded || isMfaTicketSpent(mfaTicket)) {
      return reply.code(401).send({ error: "Invalid MFA ticket" });
    }

    const totpRows = await db
      .select()
      .from(userTotpCredentials)
      .where(
        and(
          eq(userTotpCredentials.userId, decoded.id),
          eq(userTotpCredentials.enabled, true),
        ),
      )
      .limit(1);

    if (totpRows.length === 0) {
      return reply.code(400).send({ error: "MFA not configured" });
    }

    const totp = totpRows[0];
    const plainSecret = decryptPII({
      ciphertext: totp.encryptedSecret,
      iv: totp.secretIv,
      tag: totp.secretAuthTag,
    });

    const cleanCode = code.trim();
    let valid =
      verifyTotpCode(plainSecret, cleanCode) &&
      claimTotpCode(decoded.id, cleanCode);

    if (!valid) {
      // Check emergency backup recovery code
      const hashedCodes = JSON.parse(totp.backupCodes || "[]") as string[];
      const backupCheck = await verifyAndConsumeBackupCode(
        cleanCode,
        hashedCodes,
      );
      if (backupCheck.valid) {
        valid = true;
        await db
          .update(userTotpCredentials)
          .set({
            backupCodes: JSON.stringify(backupCheck.remainingHashedCodes),
          })
          .where(eq(userTotpCredentials.id, totp.id));
      }
    }

    if (!valid) {
      const attemptsLeft = recordMfaFailure(mfaTicket);
      return reply
        .code(401)
        .send({ error: "Invalid verification code", attemptsLeft });
    }
    spendMfaTicket(mfaTicket);

    // Issue full session
    const userRows = await db
      .select()
      .from(users)
      .where(eq(users.id, decoded.id))
      .limit(1);

    if (userRows.length === 0) {
      return reply.code(401).send({ error: "User not found" });
    }

    const user = userRows[0];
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

    const token = jwt.sign(
      {
        id: user.id,
        email: user.email,
        role: user.role,
        companyId: user.companyId,
        sid: hashSessionToken(session.id),
      },
      getJWTConfig().secret,
      { expiresIn: "24h" },
    );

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
    return reply.code(401).send({ error: "Invalid or expired MFA ticket" });
  }
}

export async function handleTotpDisable(
  request: FastifyRequest<{ Body?: { password?: string } }>,
  reply: FastifyReply,
) {
  const user = request.user;
  if (!user) return reply.code(401).send({ error: "Unauthorized" });

  // NIST SP 800-63B step-up: a password account must re-enter its password.
  const stepUp = await verifyStepUpPassword(user.id, request.body?.password);
  if (!stepUp.ok) {
    return reply.code(stepUp.code).send({ error: stepUp.error });
  }

  await db
    .update(userTotpCredentials)
    .set({ enabled: false, verifiedAt: null })
    .where(eq(userTotpCredentials.userId, user.id));

  await db.insert(authAuditLogs).values({
    id: `audit_${randomBytes(12).toString("hex")}`,
    userId: user.id,
    email: user.email,
    eventType: "MFA_DISABLED",
    ipHash: hashIp(request.ip),
    userAgent: request.headers["user-agent"] || "",
    status: "SUCCESS",
  });

  return reply.send({
    success: true,
    message: "TOTP MFA disabled successfully",
  });
}
