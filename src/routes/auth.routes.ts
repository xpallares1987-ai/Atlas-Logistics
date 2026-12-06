/**
 * @file auth.routes.ts
 * @description Sovereign authentication endpoints for JWT/cookie login, WebAuthn Passkeys, TOTP MFA, lockout, and audit trails.
 * @module @atlas/api/routes/auth
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import { FastifyPluginAsync } from "fastify";
import { type LoginBody } from "./auth/helpers.js";
import {
  handleLogin,
  handleGetMe,
  handleLogout,
} from "./auth/session-handlers.js";
import {
  handleWebAuthnRegisterOptions,
  handleWebAuthnRegisterVerify,
  handleWebAuthnLoginOptions,
  handleWebAuthnLoginVerify,
  handleListPasskeys,
  handleDeletePasskey,
  handleAuthAuditLogs,
} from "./auth/webauthn-handlers.js";
import {
  handleTotpSetup,
  handleTotpVerify,
  handleTotpValidate,
  handleTotpDisable,
  handleTotpStatus,
  handleTotpRegenerateBackupCodes,
} from "./auth/totp-handlers.js";
import { authMiddleware } from "../middleware/auth.js";
import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
} from "./openapi.schemas.js";

const AUTH_TAG = ["Authentication"] as const;

const authRoutes: FastifyPluginAsync = async (fastify, _opts) => {
  // ==========================================================================
  // 1. STANDARD PASSWORD LOGIN WITH LOCKOUT & MFA DETECTION
  // ==========================================================================
  fastify.post<{ Body: LoginBody }>(
    "/login",
    {
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Authenticate user credentials and issue signed token / session cookie",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 423, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.NODE_ENV === "test" || process.env.CI ? 10000 : 20,
          timeWindow: "1 minute",
          allowList: ["127.0.0.1", "::1"],
        },
      },
    },
    handleLogin,
  );

  // ==========================================================================
  // 2. CURRENT USER SESSION INTROSPECTION (/me)
  // ==========================================================================
  fastify.get(
    "/me",
    {
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Inspect current authenticated user session from Bearer token or session cookie",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
      config: {
        rateLimit: {
          max: process.env.NODE_ENV === "test" || process.env.CI ? 10000 : 500,
          timeWindow: "1 minute",
          allowList: ["127.0.0.1", "::1"],
        },
      },
    },
    handleGetMe,
  );

  // ==========================================================================
  // 3. LOGOUT (CLEAR COOKIES & SESSIONS)
  // ==========================================================================
  fastify.post(
    "/logout",
    {
      schema: {
        tags: [...AUTH_TAG],
        summary: "Clear session cookies and log out current user",
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    handleLogout,
  );

  // ==========================================================================
  // 4. WEBAUTHN / PASSKEYS: REGISTRATION (ENROLL BIOMETRIC)
  // ==========================================================================
  fastify.post(
    "/webauthn/register-options",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Generate WebAuthn challenge and options for enrolling a new passkey",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    handleWebAuthnRegisterOptions,
  );

  fastify.post<{
    Body: {
      challenge: string;
      response: { clientDataJSON: string; attestationObject: string };
      name?: string;
    };
  }>(
    "/webauthn/register-verify",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Verify WebAuthn attestation and save registered passkey credential",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    handleWebAuthnRegisterVerify,
  );

  // ==========================================================================
  // 5. WEBAUTHN / PASSKEYS: PASSWORDLESS LOGIN
  // ==========================================================================
  fastify.post(
    "/webauthn/login-options",
    {
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Generate WebAuthn assertion challenge for passwordless passkey login",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([500]),
        },
      },
    },
    handleWebAuthnLoginOptions,
  );

  fastify.post<{
    Body: {
      id: string; // credentialId
      challenge: string;
      response: {
        clientDataJSON: string;
        authenticatorData: string;
        signature: string;
      };
    };
  }>(
    "/webauthn/login-verify",
    {
      schema: {
        tags: [...AUTH_TAG],
        summary: "Verify WebAuthn assertion signature and log in with passkey",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    handleWebAuthnLoginVerify,
  );

  // ==========================================================================
  // 6. TOTP MFA: ENROLLMENT & SETUP
  // ==========================================================================
  fastify.post(
    "/totp/setup",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Generate TOTP secret, backup codes, and QR URI for user MFA setup",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 409, 500]),
        },
      },
    },
    handleTotpSetup,
  );

  fastify.get(
    "/totp/status",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Report TOTP MFA enrolment state and remaining backup codes for the authenticated user",
        response: {
          200: {
            type: "object",
            required: [
              "success",
              "enabled",
              "pendingSetup",
              "backupCodesRemaining",
            ],
            properties: {
              success: { type: "boolean" },
              enabled: { type: "boolean" },
              pendingSetup: { type: "boolean" },
              verifiedAt: { anyOf: [{ type: "string" }, { type: "null" }] },
              backupCodesRemaining: { type: "integer" },
            },
            additionalProperties: true,
          },
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    handleTotpStatus,
  );

  fastify.post<{ Body?: { password?: string } }>(
    "/totp/backup-codes",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Regenerate TOTP emergency backup codes (NIST Step-Up authenticated); plain codes are returned once",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: {
            type: "object",
            required: ["success", "backupCodes"],
            properties: {
              success: { type: "boolean" },
              backupCodes: { type: "array", items: { type: "string" } },
            },
            additionalProperties: true,
          },
          ...buildErrorResponses([400, 401, 404, 500]),
        },
      },
    },
    handleTotpRegenerateBackupCodes,
  );

  fastify.post<{ Body: { code: string } }>(
    "/totp/verify",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary: "Verify and enable TOTP MFA for authenticated user",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    handleTotpVerify,
  );

  fastify.post<{ Body: { mfaTicket: string; code: string } }>(
    "/totp/validate",
    {
      config: {
        rateLimit: {
          max: process.env.NODE_ENV === "test" || process.env.CI ? 10000 : 10,
          timeWindow: "1 minute",
        },
      },
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Validate TOTP code or emergency backup code during multi-factor login",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 500]),
        },
      },
    },
    handleTotpValidate,
  );

  // ==========================================================================
  // 8. WEBAUTHN / PASSKEYS: LIST USER PASSKEYS
  // ==========================================================================
  fastify.get(
    "/passkeys",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "List all registered WebAuthn Passkeys for the authenticated user",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    handleListPasskeys,
  );

  // ==========================================================================
  // 9. WEBAUTHN / PASSKEYS: REVOKE / DELETE PASSKEY
  // ==========================================================================
  fastify.delete<{ Params: { id: string }; Body?: { password?: string } }>(
    "/passkeys/:id",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Revoke a registered WebAuthn Passkey (NIST Step-Up authenticated)",
        params: {
          type: "object",
          required: ["id"],
          properties: { id: { type: "string" } },
        },
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 404, 500]),
        },
      },
    },
    handleDeletePasskey,
  );

  // ==========================================================================
  // 10. TOTP MFA: DISABLE / DEACTIVATE TOTP
  // ==========================================================================
  fastify.delete<{ Body?: { password?: string } }>(
    "/totp",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Disable TOTP MFA for authenticated user (NIST Step-Up authenticated)",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([400, 401, 404, 500]),
        },
      },
    },
    handleTotpDisable,
  );

  // ==========================================================================
  // 11. SECURITY AUDIT LOGS: USER ACTIVITY INTROSPECTION
  // ==========================================================================
  fastify.get(
    "/audit-logs",
    {
      preHandler: [authMiddleware],
      schema: {
        tags: [...AUTH_TAG],
        summary:
          "Retrieve recent security and authentication audit logs for the user",
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 500]),
        },
      },
    },
    handleAuthAuditLogs,
  );
};

export default authRoutes;
