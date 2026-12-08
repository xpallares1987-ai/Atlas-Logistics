/**
 * @file useSecuritySettings.ts
 * @description Account security state backed exclusively by the Fastify auth API: password, WebAuthn passkeys, TOTP MFA enrolment, backup codes, NIST step-up policy and audit trail.
 * @module @atlas/frontend/components/Settings/hooks/useSecuritySettings
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import { useState, useEffect, useCallback } from "react";
import { useAppStore } from "../../../store/useAppStore";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import { usePasskey } from "../../../hooks/usePasskey";
import type {
  PasskeyDeviceType,
  RegisteredPasskeyDevice,
  StepUpSecurityPolicy,
} from "../../../types/settings.types";
import { DEFAULT_STEP_UP_POLICY } from "@atlas/shared";

// ==== 1. TYPES ====

export interface SecurityAuditLogItem {
  id: string;
  eventType: string;
  ipHash: string;
  userAgent: string;
  status: string;
  failureReason?: string | null;
  createdAt: string;
}

export type StepUpActionType =
  "REVOKE_PASSKEY" | "DISABLE_TOTP" | "REGENERATE_BACKUP_CODES" | null;

interface PasskeyApiRow {
  id: string;
  deviceName?: string | null;
  deviceType?: string | null;
  credentialId?: string | null;
  createdAt?: string | null;
  lastUsedAt?: string | null;
}

interface TotpStatusResponse {
  success?: boolean;
  enabled?: boolean;
  backupCodesRemaining?: number;
}

// ==== 2. HELPERS ====

const NETWORK_ERROR = "No se pudo contactar con el servidor.";

/** Reads a JSON body, tolerating empty or non-JSON error responses. */
async function readJson<T>(res: Response): Promise<Partial<T>> {
  try {
    return (await res.json()) as Partial<T>;
  } catch {
    return {};
  }
}

function errorMessage(
  data: { error?: unknown; message?: unknown },
  fallback: string,
): string {
  if (typeof data.error === "string" && data.error) return data.error;
  if (typeof data.message === "string" && data.message) return data.message;
  return fallback;
}

function formatDate(value?: string | null): string | undefined {
  return value ? new Date(value).toLocaleDateString() : undefined;
}

function toPasskeyDevice(row: PasskeyApiRow): RegisteredPasskeyDevice {
  return {
    id: row.id,
    deviceName: row.deviceName || "Biometric / Security Key",
    deviceType: (row.deviceType || "SECURITY_KEY_GENERIC") as PasskeyDeviceType,
    credentialId: row.credentialId || "",
    publicKey: "",
    registeredAt: formatDate(row.createdAt) ?? "—",
    lastUsedAt: formatDate(row.lastUsedAt),
    status: "ACTIVE",
  };
}

// ==== 3. HOOK ====

export function useSecuritySettings() {
  const { addNotification } = useAppStore();
  const { registerPasskey } = usePasskey();

  const notify = useCallback(
    (
      title: string,
      message: string,
      type: "success" | "info" | "warning" | "error",
    ) =>
      addNotification({
        id: Date.now().toString(),
        title,
        message,
        type,
        timestamp: new Date().toISOString(),
        read: false,
      }),
    [addNotification],
  );

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loadingPassword, setLoadingPassword] = useState(false);

  // Passkeys (server-registered credentials only)
  const [passkeys, setPasskeys] = useState<RegisteredPasskeyDevice[]>([]);
  const [passkeysLoading, setPasskeysLoading] = useState(true);
  const [passkeysError, setPasskeysError] = useState<string | null>(null);
  const [isAddingPasskey, setIsAddingPasskey] = useState(false);
  const [newDeviceName, setNewDeviceName] = useState("");
  const [newDeviceType, setNewDeviceType] = useState<PasskeyDeviceType>(
    "SECURITY_KEY_GENERIC",
  );

  // TOTP: enabled flag and counts come from GET /totp/status; the secret, QR
  // and plain backup codes exist only between POST /totp/setup and verify.
  const [is2FaEnabled, setIs2FaEnabled] = useState(false);
  const [totpSetupPending, setTotpSetupPending] = useState(false);
  const [totpLoading, setTotpLoading] = useState(false);
  const [totpError, setTotpError] = useState<string | null>(null);
  const [totpSecret, setTotpSecret] = useState("");
  const [qrSvgDataUrl, setQrSvgDataUrl] = useState("");
  const [totpInputCode, setTotpInputCode] = useState("");
  const [totpVerifiedStatus, setTotpVerifiedStatus] = useState<boolean | null>(
    null,
  );
  const [pendingBackupCodes, setPendingBackupCodes] = useState<string[]>([]);
  const [freshBackupCodes, setFreshBackupCodes] = useState<string[]>([]);
  const [backupCodesRemaining, setBackupCodesRemaining] = useState(0);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [copiedBackupCodes, setCopiedBackupCodes] = useState(false);

  // Step-Up Policy & NIST SP 800-63B Confirmation State
  const [stepUpPolicy, setStepUpPolicy] = useState<StepUpSecurityPolicy>(
    DEFAULT_STEP_UP_POLICY,
  );
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [stepUpModalOpen, setStepUpModalOpen] = useState(false);
  const [stepUpPassword, setStepUpPassword] = useState("");
  const [stepUpAction, setStepUpAction] = useState<StepUpActionType>(null);
  const [stepUpTargetId, setStepUpTargetId] = useState<string | null>(null);
  const [stepUpLoading, setStepUpLoading] = useState(false);
  const [stepUpError, setStepUpError] = useState("");

  const [auditLogs, setAuditLogs] = useState<SecurityAuditLogItem[]>([]);

  // ==== 3.1 LOADERS ====

  const fetchPasskeys = useCallback(async () => {
    setPasskeysLoading(true);
    try {
      const res = await fetch(resolveApiUrl("/api/auth/passkeys"), {
        credentials: "include",
      });
      const data = await readJson<{
        success: boolean;
        devices: PasskeyApiRow[];
        error: string;
      }>(res);
      if (!res.ok || !Array.isArray(data.devices)) {
        setPasskeysError(
          errorMessage(data, "No se pudieron cargar las passkeys."),
        );
        return;
      }
      setPasskeys(data.devices.map(toPasskeyDevice));
      setPasskeysError(null);
    } catch {
      setPasskeysError(NETWORK_ERROR);
    } finally {
      setPasskeysLoading(false);
    }
  }, []);

  const fetchAuditLogs = useCallback(async () => {
    try {
      const res = await fetch(resolveApiUrl("/api/auth/audit-logs"), {
        credentials: "include",
      });
      const data = await readJson<{ logs: SecurityAuditLogItem[] }>(res);
      if (res.ok && Array.isArray(data.logs)) setAuditLogs(data.logs);
    } catch {
      // The audit table is informational; the section stays hidden when empty.
    }
  }, []);

  const fetchTotpStatus = useCallback(async () => {
    try {
      const res = await fetch(resolveApiUrl("/api/auth/totp/status"), {
        credentials: "include",
      });
      const data = await readJson<TotpStatusResponse & { error: string }>(res);
      if (!res.ok) {
        setTotpError(errorMessage(data, "No se pudo leer el estado del 2FA."));
        return;
      }
      setIs2FaEnabled(Boolean(data.enabled));
      setBackupCodesRemaining(data.backupCodesRemaining ?? 0);
      setTotpError(null);
    } catch {
      setTotpError(NETWORK_ERROR);
    }
  }, []);

  useEffect(() => {
    void fetchPasskeys();
    void fetchAuditLogs();
    void fetchTotpStatus();

    fetch(resolveApiUrl("/api/passkeys/policy"), { credentials: "include" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.success && data.policy) {
          setStepUpPolicy(data.policy);
        }
      })
      .catch(() => {
        // Keeps the default policy shown; saving reports its own errors.
      });
  }, [fetchPasskeys, fetchAuditLogs, fetchTotpStatus]);

  // ==== 3.2 PASSWORD ====

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      alert("New passwords do not match!");
      return;
    }
    setLoadingPassword(true);
    try {
      const res = await fetch(resolveApiUrl("/api/settings/password"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        notify(
          "Password Updated",
          data.message || "Password changed successfully.",
          "success",
        );
        setTimeout(() => {
          useAppStore.getState().logout();
        }, 2000);
      } else {
        alert(errorMessage(data, "Failed to update password"));
      }
    } catch (err: unknown) {
      alert(
        "Failed to update password: " +
          (err instanceof Error ? err.message : String(err)),
      );
    } finally {
      setLoadingPassword(false);
    }
  };

  // ==== 3.3 PASSKEYS ====

  const handleAddPasskey = async () => {
    const name = newDeviceName.trim();
    if (!name) return;
    try {
      await registerPasskey(name);
      await fetchPasskeys();
      await fetchAuditLogs();
      setIsAddingPasskey(false);
      setNewDeviceName("");
      notify(
        "Passkey Enrolled",
        `Hardware device '${name}' verified and enrolled successfully.`,
        "success",
      );
    } catch (err: unknown) {
      notify(
        "Error al vincular Passkey",
        err instanceof Error ? err.message : String(err),
        "error",
      );
    }
  };

  // ==== 3.4 TOTP ENROLMENT ====

  const resetTotpSetup = () => {
    setTotpSetupPending(false);
    setTotpSecret("");
    setQrSvgDataUrl("");
    setTotpInputCode("");
    setTotpVerifiedStatus(null);
    setPendingBackupCodes([]);
  };

  const initTotpSetup = async () => {
    setTotpLoading(true);
    setTotpError(null);
    setTotpVerifiedStatus(null);
    try {
      const res = await fetch(resolveApiUrl("/api/auth/totp/setup"), {
        method: "POST",
        credentials: "include",
      });
      const data = await readJson<{
        success: boolean;
        secret: string;
        qrSvgDataUrl: string;
        backupCodes: string[];
        error: string;
      }>(res);
      if (res.status === 409) {
        // Already enabled elsewhere (another tab or device): resync the view.
        await fetchTotpStatus();
        return;
      }
      if (!res.ok || !data.secret) {
        setTotpError(errorMessage(data, "No se pudo iniciar el alta del 2FA."));
        return;
      }
      setTotpSecret(data.secret);
      setQrSvgDataUrl(data.qrSvgDataUrl || "");
      setPendingBackupCodes(
        Array.isArray(data.backupCodes) ? data.backupCodes : [],
      );
      setTotpInputCode("");
      setTotpSetupPending(true);
    } catch {
      setTotpError(NETWORK_ERROR);
    } finally {
      setTotpLoading(false);
    }
  };

  const handleVerifyTotp = async () => {
    const code = totpInputCode.trim();
    if (!/^\d{6}$/.test(code)) {
      setTotpVerifiedStatus(false);
      return;
    }
    setTotpLoading(true);
    setTotpError(null);
    try {
      const res = await fetch(resolveApiUrl("/api/auth/totp/verify"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ code }),
      });
      const data = await readJson<{ success: boolean }>(res);
      const verified = Boolean(res.ok && data.success);
      setTotpVerifiedStatus(verified);
      if (!verified) return;

      setFreshBackupCodes(pendingBackupCodes);
      resetTotpSetup();
      setIs2FaEnabled(true);
      await Promise.all([fetchTotpStatus(), fetchAuditLogs()]);
      notify(
        "2FA TOTP Activado",
        "Autenticación en dos pasos activada. Guarda tus códigos de recuperación.",
        "success",
      );
    } catch {
      setTotpError(NETWORK_ERROR);
    } finally {
      setTotpLoading(false);
    }
  };

  const openStepUp = (action: StepUpActionType, targetId: string | null) => {
    setStepUpAction(action);
    setStepUpTargetId(targetId);
    setStepUpPassword("");
    setStepUpError("");
    setStepUpModalOpen(true);
  };

  const handlePromptRevokePasskey = (id: string) =>
    openStepUp("REVOKE_PASSKEY", id);

  const handlePromptRegenerateBackupCodes = () =>
    openStepUp("REGENERATE_BACKUP_CODES", null);

  const handleToggle2Fa = (enabled: boolean) => {
    if (enabled) {
      void initTotpSetup();
      return;
    }
    if (!is2FaEnabled) {
      // Abandoning an unverified enrolment needs no step-up: nothing is active.
      resetTotpSetup();
      return;
    }
    openStepUp("DISABLE_TOTP", null);
  };

  // ==== 3.5 STEP-UP CONFIRMED ACTIONS ====

  const handleConfirmStepUp = async () => {
    if (!stepUpPassword) {
      setStepUpError("Por favor ingresa tu contraseña de confirmación.");
      return;
    }

    setStepUpLoading(true);
    setStepUpError("");

    try {
      const body = JSON.stringify({ password: stepUpPassword });
      const init: RequestInit = {
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body,
      };

      if (stepUpAction === "REVOKE_PASSKEY" && stepUpTargetId) {
        const res = await fetch(
          resolveApiUrl(
            `/api/auth/passkeys/${encodeURIComponent(stepUpTargetId)}`,
          ),
          { ...init, method: "DELETE" },
        );
        const data = await readJson<{ error: string }>(res);
        if (!res.ok) {
          throw new Error(errorMessage(data, "Error al revocar passkey."));
        }
        await Promise.all([fetchPasskeys(), fetchAuditLogs()]);
        setStepUpModalOpen(false);
        notify(
          "Passkey Revocada",
          "La clave de acceso ha sido revocada de forma segura.",
          "info",
        );
      } else if (stepUpAction === "DISABLE_TOTP") {
        const res = await fetch(resolveApiUrl("/api/auth/totp"), {
          ...init,
          method: "DELETE",
        });
        const data = await readJson<{ error: string }>(res);
        if (!res.ok) {
          throw new Error(errorMessage(data, "Error al desactivar 2FA."));
        }
        setIs2FaEnabled(false);
        setFreshBackupCodes([]);
        resetTotpSetup();
        await Promise.all([fetchTotpStatus(), fetchAuditLogs()]);
        setStepUpModalOpen(false);
        notify(
          "2FA Desactivado",
          "La autenticación en dos pasos ha sido deshabilitada.",
          "warning",
        );
      } else if (stepUpAction === "REGENERATE_BACKUP_CODES") {
        const res = await fetch(resolveApiUrl("/api/auth/totp/backup-codes"), {
          ...init,
          method: "POST",
        });
        const data = await readJson<{ backupCodes: string[]; error: string }>(
          res,
        );
        if (!res.ok || !Array.isArray(data.backupCodes)) {
          throw new Error(
            errorMessage(data, "Error al regenerar los códigos."),
          );
        }
        setFreshBackupCodes(data.backupCodes);
        setBackupCodesRemaining(data.backupCodes.length);
        await fetchAuditLogs();
        setStepUpModalOpen(false);
        notify(
          "Códigos regenerados",
          "Los códigos de recuperación anteriores ya no son válidos.",
          "warning",
        );
      }
    } catch (err: unknown) {
      setStepUpError(
        err instanceof Error ? err.message : "Error durante la confirmación.",
      );
    } finally {
      setStepUpLoading(false);
    }
  };

  const handleCloseStepUp = () => {
    setStepUpModalOpen(false);
    setStepUpPassword("");
    setStepUpError("");
    setStepUpAction(null);
    setStepUpTargetId(null);
  };

  // ==== 3.6 CLIPBOARD & POLICY ====

  const handleCopySecret = () => {
    void navigator.clipboard.writeText(totpSecret);
    setCopiedSecret(true);
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  const handleCopyBackupCodes = () => {
    void navigator.clipboard.writeText(freshBackupCodes.join("\n"));
    setCopiedBackupCodes(true);
    setTimeout(() => setCopiedBackupCodes(false), 2000);
  };

  const handleSavePolicy = async () => {
    setSavingPolicy(true);
    try {
      const res = await fetch(resolveApiUrl("/api/passkeys/policy"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(stepUpPolicy),
      });
      const data = await readJson<{
        success: boolean;
        message: string;
        error: string;
      }>(res);
      if (res.ok && data.success) {
        notify(
          "Policy Updated",
          data.message || "Security policy updated.",
          "success",
        );
      } else {
        notify(
          "Policy Not Saved",
          errorMessage(data, "No se pudo guardar la política."),
          "error",
        );
      }
    } catch {
      notify("Policy Not Saved", NETWORK_ERROR, "error");
    } finally {
      setSavingPolicy(false);
    }
  };

  return {
    currentPassword,
    setCurrentPassword,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    loadingPassword,
    handlePasswordSubmit,

    passkeys,
    passkeysLoading,
    passkeysError,
    fetchPasskeys,
    isAddingPasskey,
    setIsAddingPasskey,
    newDeviceName,
    setNewDeviceName,
    newDeviceType,
    setNewDeviceType,
    handleAddPasskey,
    handleRevokePasskey: handlePromptRevokePasskey,

    is2FaEnabled,
    setIs2FaEnabled: handleToggle2Fa,
    totpSetupPending,
    totpLoading,
    totpError,
    restartTotpSetup: initTotpSetup,
    totpSecret,
    qrSvgDataUrl,
    totpInputCode,
    setTotpInputCode,
    totpVerifiedStatus,
    freshBackupCodes,
    backupCodesRemaining,
    regenerateBackupCodes: handlePromptRegenerateBackupCodes,
    copiedSecret,
    copiedBackupCodes,
    handleVerifyTotp,
    handleCopySecret,
    handleCopyBackupCodes,

    stepUpPolicy,
    setStepUpPolicy,
    savingPolicy,
    handleSavePolicy,

    stepUpModalOpen,
    stepUpPassword,
    setStepUpPassword,
    stepUpAction,
    stepUpLoading,
    stepUpError,
    handleCloseStepUp,
    handleConfirmStepUp,

    auditLogs,
  };
}
