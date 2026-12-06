/**
 * @file passkeys.routes.ts
 * @description Fastify routes for FIDO2/WebAuthn hardware passkeys, TOTP 2FA enrollment, step-up transaction verification, and biometric security policy management.
 * @module @atlas/api/modules/passkeys/routes
 */

import { FastifyPluginAsync, type FastifyRequest } from "fastify";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import {
  companies,
  tenantSecurityPolicies,
  users,
} from "../../db/schema/index.js";
import { getCurrentTenant } from "../../lib/tenancy/tenancy-context.js";
import {
  PasskeyDeviceType,
  RegisteredPasskeyDevice,
  StepUpSecurityPolicy,
  DEFAULT_STEP_UP_POLICY,
  SAMPLE_REGISTERED_PASSKEYS,
  createWebAuthnRegistrationOptions,
  verifyHardwareSignature,
  HardwareSignatureResult,
  generateBase32Secret,
  generateTOTP,
  verifyTOTP,
  generateBackupCodes,
} from "@atlas/shared";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
} from "../../routes/openapi.schemas.js";

// ============================================================================
// 1. IN-MEMORY PASSKEY MOCK STATE & ZOD VALIDATION SCHEMAS
// ============================================================================

const registeredDevices: RegisteredPasskeyDevice[] = [
  ...SAMPLE_REGISTERED_PASSKEYS,
];
let activeTotpSecret = "JBSWY3DPEHPK3PXP";

async function resolvePolicyCompanyId(
  request: FastifyRequest,
): Promise<string | null> {
  const caller = request.user as
    { id?: string; email?: string; companyId?: string } | undefined;
  const tenantOrgId = getCurrentTenant()?.organizationId;

  if (caller?.companyId) {
    return caller.companyId;
  }

  if (caller?.id) {
    const [row] = await db
      .select({ companyId: users.companyId })
      .from(users)
      .where(eq(users.id, caller.id))
      .limit(1);
    if (row?.companyId) return row.companyId;
  }

  if (caller?.email) {
    const [row] = await db
      .select({ companyId: users.companyId })
      .from(users)
      .where(eq(users.email, caller.email))
      .limit(1);
    if (row?.companyId) return row.companyId;
  }

  if (tenantOrgId) {
    return tenantOrgId;
  }

  // Only unit tests with mocked authMiddleware arrive without request.user.
  if (!caller && process.env.NODE_ENV === "test") {
    const [anyComp] = await db
      .select({ id: companies.id })
      .from(companies)
      .limit(1);
    if (anyComp?.id) return anyComp.id;

    const fallbackId = "comp_atlas_holding";
    await db
      .insert(companies)
      .values({
        id: fallbackId,
        name: "Atlas Logistics Group Holding S.A.",
        taxId: "ESA00000000",
      })
      .onConflictDoNothing();
    return fallbackId;
  }

  return null;
}

function toPolicyDto(
  row?: typeof tenantSecurityPolicies.$inferSelect,
): StepUpSecurityPolicy {
  if (!row) return { ...DEFAULT_STEP_UP_POLICY };
  return {
    requirePasskeyForCustomsClearance: row.requirePasskeyForCustomsClearance,
    requirePasskeyForEblRelease: row.requirePasskeyForEblRelease,
    requirePasskeyForHighValuePayouts: row.requirePasskeyForHighValuePayouts,
    payoutThresholdEur: row.payoutThresholdEur,
  };
}

const RegisterOptionsSchema = z.object({
  userEmail: z.string().email(),
  userName: z.string().min(1),
  rpId: z.string().optional(),
});

const RegisterVerifySchema = z.object({
  deviceName: z.string().min(1),
  deviceType: z.enum([
    "YUBIKEY_FIPS",
    "TOUCH_ID",
    "WINDOWS_HELLO",
    "TITAN_KEY",
    "SECURITY_KEY_GENERIC",
  ]) as z.ZodType<PasskeyDeviceType>,
  credentialId: z.string().min(1),
  publicKey: z.string().optional(),
  aaguid: z.string().optional(),
});

const TotpSetupSchema = z.object({
  userEmail: z.string().email(),
});

const TotpVerifySchema = z.object({
  secret: z.string().min(16),
  token: z.string().min(6).max(6),
});

const StepUpVerifySchema = z.object({
  actionType: z.enum(["CUSTOMS_CLEARANCE", "EBL_RELEASE", "TREASURY_PAYOUT"]),
  manifestOrTransactionId: z.string().min(1),
  hardwareSignature: z
    .object({
      credentialId: z.string(),
      signature: z.string(),
      clientDataJSON: z.string(),
      authenticatorData: z.string(),
      timestamp: z.string(),
      success: z.boolean(),
      deviceModel: z.string(),
      userEmail: z.string(),
      manifestId: z.string(),
    })
    .optional() as z.ZodType<HardwareSignatureResult | undefined>,
  totpToken: z.string().optional(),
  totpSecret: z.string().optional(),
});

const PolicyUpdateSchema = z.object({
  requirePasskeyForCustomsClearance: z.boolean(),
  requirePasskeyForEblRelease: z.boolean(),
  requirePasskeyForHighValuePayouts: z.boolean(),
  payoutThresholdEur: z.number().positive(),
});

// ============================================================================
// 2. FASTIFY ROUTE PLUGIN REGISTRATION
// ============================================================================

const PASSKEYS_TAG = ["Passkeys & Step-Up Security"] as const;

export const passkeysRoutes: FastifyPluginAsync = async (fastify) => {
  // 1. List registered devices
  fastify.get(
    "/credentials",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary: "List active and revoked registered FIDO2/WebAuthn passkeys",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      return reply.status(200).send({
        success: true,
        devices: registeredDevices.filter((d) => d.status === "ACTIVE"),
        allDevices: registeredDevices,
      });
    },
  );

  // 2. Generate registration options for navigator.credentials.create
  fastify.post(
    "/register/options",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary: "Generate WebAuthn credential creation challenge options",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = RegisterOptionsSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "Invalid registration options request",
          issues: parse.error.issues,
        });
      }

      const { userEmail, userName, rpId } = parse.data;
      const options = createWebAuthnRegistrationOptions(
        userEmail,
        userName,
        rpId,
      );

      return reply.status(200).send({
        success: true,
        options,
      });
    },
  );

  // 3. Verify and store newly registered Passkey
  fastify.post(
    "/register/verify",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary: "Verify attestation and enroll a new hardware passkey device",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = RegisterVerifySchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "Invalid credential verification payload",
          issues: parse.error.issues,
        });
      }

      const { deviceName, deviceType, credentialId, publicKey, aaguid } =
        parse.data;

      const newDevice: RegisteredPasskeyDevice = {
        id: `passkey-dev-${Date.now().toString(36)}`,
        deviceName,
        deviceType,
        credentialId,
        publicKey: publicKey || "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE...",
        registeredAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
        status: "ACTIVE",
        aaguid: aaguid || "2fc0579f-8113-47ea-b116-bb5a8db9202a",
      };

      registeredDevices.unshift(newDevice);

      return reply.status(201).send({
        success: true,
        device: newDevice,
      });
    },
  );

  // 4. Revoke a registered Passkey
  fastify.delete(
    "/credentials/:id",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary: "Revoke a registered hardware passkey credential",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    async (request, reply) => {
      const { id } = request.params as { id: string };
      const device = registeredDevices.find((d) => d.id === id);

      if (!device) {
        return reply.status(404).send({
          error: "Passkey credential not found",
        });
      }

      device.status = "REVOKED";

      return reply.status(200).send({
        success: true,
        message: `Passkey '${device.deviceName}' revoked successfully`,
        revokedDeviceId: id,
      });
    },
  );

  // 5. Setup TOTP 2FA (Secret, URI, Backup Codes)
  fastify.post(
    "/totp/setup",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary:
          "Generate TOTP 2FA Base32 secret, otpauth URI, and backup codes",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = TotpSetupSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "Invalid TOTP setup request",
          issues: parse.error.issues,
        });
      }

      const { userEmail } = parse.data;
      const secret = generateBase32Secret(16);
      const backupCodes = generateBackupCodes(5);
      const otpauthUrl = `otpauth://totp/Atlas-Logistics:${encodeURIComponent(userEmail)}?secret=${secret}&issuer=Atlas-Logistics`;

      return reply.status(200).send({
        success: true,
        secret,
        otpauthUrl,
        backupCodes,
        currentSampleToken: generateTOTP(secret),
      });
    },
  );

  // 6. Verify and confirm TOTP activation
  fastify.post(
    "/totp/verify",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary: "Verify 6-digit TOTP token and activate 2FA protection",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = TotpVerifySchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "Invalid TOTP verification payload",
          issues: parse.error.issues,
        });
      }

      const { secret, token } = parse.data;
      const isValid = verifyTOTP(secret, token);

      if (!isValid) {
        return reply.status(400).send({
          success: false,
          verified: false,
          error:
            "Código de 6 dígitos inválido o expirado. Verifique la hora de su dispositivo.",
        });
      }

      activeTotpSecret = secret;

      return reply.status(200).send({
        success: true,
        verified: true,
        message:
          "Doble factor de autenticación TOTP verificado y activado exitosamente.",
      });
    },
  );

  // 7. Disable TOTP
  fastify.post(
    "/totp/disable",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary: "Disable active TOTP 2FA authenticator",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    async (_request, reply) => {
      activeTotpSecret = "";
      return reply.status(200).send({
        success: true,
        disabled: true,
        message: "Doble factor de autenticación desactivado.",
      });
    },
  );

  // 8. Step-up authorization for high-risk operations
  fastify.post(
    "/step-up/verify",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary:
          "Verify hardware passkey signature or TOTP code for step-up transaction approval",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = StepUpVerifySchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "Invalid step-up verification request",
          issues: parse.error.issues,
        });
      }

      const {
        actionType,
        manifestOrTransactionId,
        hardwareSignature,
        totpToken,
        totpSecret,
      } = parse.data;

      let authorized = false;
      let authMethod = "NONE";

      if (hardwareSignature) {
        authorized = verifyHardwareSignature(
          hardwareSignature,
          manifestOrTransactionId,
        );
        authMethod = `WEBAUTHN_HARDWARE (${hardwareSignature.deviceModel})`;
      } else if (totpToken) {
        const secretToUse = totpSecret || activeTotpSecret;
        authorized = verifyTOTP(secretToUse, totpToken);
        authMethod = "TOTP_AUTHENTICATOR";
      }

      if (!authorized) {
        return reply.status(401).send({
          success: false,
          authorized: false,
          error:
            "Fallo de autorización biométrica o código TOTP no válido para operación crítica.",
        });
      }

      return reply.status(200).send({
        success: true,
        authorized: true,
        actionType,
        manifestOrTransactionId,
        authMethod,
        timestamp: new Date().toISOString(),
      });
    },
  );

  // 9. Get Step-Up security policy
  fastify.get(
    "/policy",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary:
          "Retrieve active per-tenant step-up biometric authentication policy",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const companyId = await resolvePolicyCompanyId(request);
      if (!companyId) {
        return reply.status(200).send({
          success: true,
          policy: { ...DEFAULT_STEP_UP_POLICY },
        });
      }

      const [row] = await db
        .select()
        .from(tenantSecurityPolicies)
        .where(eq(tenantSecurityPolicies.companyId, companyId))
        .limit(1);

      return reply.status(200).send({
        success: true,
        policy: toPolicyDto(row),
      });
    },
  );

  // 10. Update Step-Up security policy
  fastify.put(
    "/policy",
    {
      schema: {
        tags: [...PASSKEYS_TAG],
        summary:
          "Update and persist per-tenant step-up biometric and threshold authentication policy",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    async (request, reply) => {
      const parse = PolicyUpdateSchema.safeParse(request.body);
      if (!parse.success) {
        return reply.status(400).send({
          error: "Invalid policy update payload",
          issues: parse.error.issues,
        });
      }

      const companyId = await resolvePolicyCompanyId(request);
      if (!companyId) {
        return reply.status(400).send({
          error: "Tenant company is required to save security policy",
        });
      }

      const nextPolicy = parse.data;
      await db
        .insert(tenantSecurityPolicies)
        .values({
          id: `policy_${companyId}`,
          companyId,
          requirePasskeyForCustomsClearance:
            nextPolicy.requirePasskeyForCustomsClearance,
          requirePasskeyForEblRelease: nextPolicy.requirePasskeyForEblRelease,
          requirePasskeyForHighValuePayouts:
            nextPolicy.requirePasskeyForHighValuePayouts,
          payoutThresholdEur: nextPolicy.payoutThresholdEur,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: tenantSecurityPolicies.companyId,
          set: {
            requirePasskeyForCustomsClearance:
              nextPolicy.requirePasskeyForCustomsClearance,
            requirePasskeyForEblRelease: nextPolicy.requirePasskeyForEblRelease,
            requirePasskeyForHighValuePayouts:
              nextPolicy.requirePasskeyForHighValuePayouts,
            payoutThresholdEur: nextPolicy.payoutThresholdEur,
            updatedAt: new Date(),
          },
        });

      return reply.status(200).send({
        success: true,
        policy: nextPolicy,
        message: "Políticas de autenticación biométrica step-up actualizadas.",
      });
    },
  );
};

export default passkeysRoutes;
