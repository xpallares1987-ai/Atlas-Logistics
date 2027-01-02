/**
 * @file tenant-credentials.port.ts
 * @description Provider-neutral per-tenant credentials and representation resolver for e-invoicing channels. Credentials never persist in SQLite or logs.
 * @module @atlas/modules/einvoicing/channel/tenant-credentials
 * @see docs/superpowers/specs/2026-12-26-b2b-einvoicing-phase-3-issuance-design.md
 */

export type CredentialAuthMode =
  "CLIENT_CERTIFICATE" | "DELEGATED_REPRESENTATION";

export interface TenantChannelCredentials {
  companyId: string;
  channel: "SPFE" | "PRIVATE_PLATFORM";
  authMode: CredentialAuthMode;
  /** Non-secret reference/alias in the host secret manager or env store. */
  credentialRef: string;
  /** Optional bearer/token material resolved purely in memory at call time. */
  secretToken?: string;
  /** Optional NIF/ID of an authorized representative acting for the issuer. */
  representativeTaxId?: string;
  /** ISO date when representation expires, if delegated. */
  representationValidUntil?: string;
}

export interface TenantCredentialsSummary {
  companyId: string;
  channel: "SPFE" | "PRIVATE_PLATFORM";
  authMode: CredentialAuthMode;
  credentialRef: string;
  hasSecretToken: boolean;
  representativeTaxId: string | null;
  representationValidUntil: string | null;
}

export interface TenantCredentialsResolver {
  resolve(
    companyId: string,
    channel: "SPFE" | "PRIVATE_PLATFORM",
  ): Promise<TenantChannelCredentials | null>;
}

/** Strips secret material before emitting any log or API response. */
export function summarizeCredentialsForLog(
  creds: TenantChannelCredentials | null,
): TenantCredentialsSummary | null {
  if (!creds) return null;
  return {
    companyId: creds.companyId,
    channel: creds.channel,
    authMode: creds.authMode,
    credentialRef: creds.credentialRef,
    hasSecretToken: Boolean(creds.secretToken),
    representativeTaxId: creds.representativeTaxId ?? null,
    representationValidUntil: creds.representationValidUntil ?? null,
  };
}

function normalizeEnvSegment(value: string): string {
  return value
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_");
}

/**
 * Default environment-backed resolver (no database persistence of secrets).
 * Looks up:
 * - EINVOICING_<CHANNEL>_TOKEN_<COMPANY> (or global EINVOICING_<CHANNEL>_TOKEN)
 * - EINVOICING_<CHANNEL>_CREDENTIAL_REF_<COMPANY>
 * - EINVOICING_<CHANNEL>_REPRESENTATIVE_TAX_ID_<COMPANY>
 */
export function createEnvTenantCredentialsResolver(
  env: Record<string, string | undefined> = process.env,
): TenantCredentialsResolver {
  return {
    async resolve(companyId, channel) {
      const chKey = normalizeEnvSegment(channel);
      const coKey = normalizeEnvSegment(companyId);
      const tokenVar = `EINVOICING_${chKey}_TOKEN_${coKey}`;
      const fallbackTokenVar = `EINVOICING_${chKey}_TOKEN`;
      const refVar = `EINVOICING_${chKey}_CREDENTIAL_REF_${coKey}`;
      const repVar = `EINVOICING_${chKey}_REPRESENTATIVE_TAX_ID_${coKey}`;
      const repUntilVar = `EINVOICING_${chKey}_REPRESENTATION_UNTIL_${coKey}`;

      const secretToken = env[tokenVar] ?? env[fallbackTokenVar];
      const credentialRef =
        env[refVar] ??
        (secretToken
          ? `env:${env[tokenVar] ? tokenVar : fallbackTokenVar}`
          : undefined);

      if (!credentialRef) return null;

      const representativeTaxId = env[repVar];
      return {
        companyId,
        channel,
        authMode: representativeTaxId
          ? "DELEGATED_REPRESENTATION"
          : "CLIENT_CERTIFICATE",
        credentialRef,
        ...(secretToken ? { secretToken } : {}),
        ...(representativeTaxId ? { representativeTaxId } : {}),
        ...(env[repUntilVar]
          ? { representationValidUntil: env[repUntilVar] }
          : {}),
      };
    },
  };
}
