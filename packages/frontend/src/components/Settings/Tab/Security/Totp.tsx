/**
 * @file Totp.tsx
 * @description Two-Factor Authentication (TOTP RFC 6238) enrolment driven by the server-issued secret and QR code.
 * @module @atlas/frontend/components/Settings/Tab/Security/Totp
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import React from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  RefreshCw,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { Button, Input, Switch } from "@atlas/ui";

interface TotpProps {
  is2FaEnabled: boolean;
  totpSetupPending: boolean;
  totpLoading: boolean;
  totpError: string | null;
  totpSecret: string;
  qrSvgDataUrl?: string;
  totpInputCode: string;
  totpVerifiedStatus: boolean | null;
  copiedSecret: boolean;
  onToggle2Fa: (enabled: boolean) => void;
  onRestartSetup: () => void;
  onInputCodeChange: (code: string) => void;
  onVerifyTotp: () => void;
  onCopySecret: () => void;
}

export const Totp: React.FC<TotpProps> = ({
  is2FaEnabled,
  totpSetupPending,
  totpLoading,
  totpError,
  totpSecret,
  qrSvgDataUrl,
  totpInputCode,
  totpVerifiedStatus,
  copiedSecret,
  onToggle2Fa,
  onRestartSetup,
  onInputCodeChange,
  onVerifyTotp,
  onCopySecret,
}) => {
  return (
    <div className="pt-6 border-t border-slate-200 dark:border-slate-800 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-cyan-500" />
            Two-Factor Authentication (TOTP RFC 6238)
          </h3>
          <p className="text-xs text-slate-500">
            One-time passcode generation compatible with Google Authenticator
            and Microsoft Authenticator.
          </p>
        </div>
        <Switch
          checked={is2FaEnabled || totpSetupPending}
          disabled={totpLoading}
          onChange={(e) => onToggle2Fa(e.target.checked)}
        />
      </div>

      {totpError && (
        <p className="text-xs font-semibold text-rose-600 dark:text-rose-400 flex items-center gap-1">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          {totpError}
        </p>
      )}

      {is2FaEnabled && (
        <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800 text-xs flex items-center gap-2 text-emerald-700 dark:text-emerald-300">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          La autenticación en dos pasos está activa en tu cuenta.
        </div>
      )}

      {totpSetupPending && !is2FaEnabled && (
        <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/60 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            {/* Server-issued secret and QR code */}
            <div className="space-y-3">
              {qrSvgDataUrl && (
                <div className="flex flex-col items-center justify-center p-3 bg-white dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
                  <img
                    src={qrSvgDataUrl}
                    alt="TOTP QR Code"
                    className="w-32 h-32 rounded"
                  />
                  <span className="text-[10px] text-slate-400 mt-1">
                    Escanear con app autenticadora
                  </span>
                </div>
              )}
              <div>
                <span className="text-slate-500 text-[11px] block font-medium">
                  Base32 Secret Key:
                </span>
                <div className="flex items-center gap-2 mt-1">
                  <span className="font-mono text-sm font-bold text-slate-900 dark:text-white bg-white dark:bg-slate-950 p-2 rounded-lg border border-slate-200 dark:border-slate-800 flex-1 break-all">
                    {totpSecret}
                  </span>
                  <Button
                    variant="outline"
                    onClick={onRestartSetup}
                    disabled={totpLoading}
                    title="Request a new secret from the server"
                    className="text-xs flex items-center gap-1"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${totpLoading ? "animate-spin" : ""}`}
                    />
                  </Button>
                  <Button
                    variant="outline"
                    onClick={onCopySecret}
                    className="text-xs flex items-center gap-1"
                  >
                    {copiedSecret ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </Button>
                </div>
              </div>
            </div>

            {/* Input Verification */}
            <div className="space-y-2">
              <span className="text-slate-500 text-[11px] block font-medium">
                Introduce el código de 6 dígitos de tu app para activar el 2FA:
              </span>
              <div className="flex items-center gap-2">
                <Input
                  maxLength={6}
                  autoComplete="one-time-code"
                  value={totpInputCode}
                  onChange={(e) =>
                    onInputCodeChange(e.target.value.replace(/[^0-9]/g, ""))
                  }
                  placeholder="123456"
                  className="font-mono text-sm tracking-widest text-center"
                />
                <Button
                  onClick={onVerifyTotp}
                  disabled={totpLoading || totpInputCode.length !== 6}
                  className="text-xs bg-indigo-600 hover:bg-indigo-700 text-white shrink-0"
                >
                  Verify
                </Button>
              </div>
              {totpVerifiedStatus === false && (
                <p className="text-xs font-medium text-rose-500">
                  ✕ Código inválido o caducado.
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
