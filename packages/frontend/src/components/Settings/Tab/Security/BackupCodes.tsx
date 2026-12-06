/**
 * @file BackupCodes.tsx
 * @description Emergency one-time recovery codes: one-time display of server-issued codes, remaining count and step-up regeneration.
 * @module @atlas/frontend/components/Settings/Tab/Security/BackupCodes
 * @see {@link docs/adr/0031-sovereign-native-identity-and-authentication-engine.md}
 */

import React from "react";
import { Check, Copy, RefreshCw } from "lucide-react";
import { Button } from "@atlas/ui";

interface BackupCodesProps {
  /** Plain codes just issued by the server; shown once, never stored. */
  freshBackupCodes: string[];
  backupCodesRemaining: number;
  copiedBackupCodes: boolean;
  onCopyBackupCodes: () => void;
  onRegenerateBackupCodes: () => void;
}

export const BackupCodes: React.FC<BackupCodesProps> = ({
  freshBackupCodes,
  backupCodesRemaining,
  copiedBackupCodes,
  onCopyBackupCodes,
  onRegenerateBackupCodes,
}) => {
  return (
    <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
          Códigos de recuperación de emergencia ({backupCodesRemaining} sin
          usar)
        </span>
        <div className="flex items-center gap-3">
          {freshBackupCodes.length > 0 && (
            <Button
              variant="ghost"
              onClick={onCopyBackupCodes}
              className="text-xs text-indigo-600 dark:text-indigo-400 flex items-center gap-1 h-auto p-0"
            >
              {copiedBackupCodes ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}{" "}
              Copiar todos
            </Button>
          )}
          <Button
            variant="ghost"
            onClick={onRegenerateBackupCodes}
            className="text-xs text-amber-600 dark:text-amber-400 flex items-center gap-1 h-auto p-0"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Regenerar
          </Button>
        </div>
      </div>

      {freshBackupCodes.length > 0 ? (
        <>
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            Guarda estos códigos ahora: no se volverán a mostrar. Cada uno sirve
            una sola vez y regenerarlos invalida los anteriores.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {freshBackupCodes.map((code) => (
              <div
                key={code}
                className="p-1.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 font-mono text-[11px] text-center text-slate-700 dark:text-slate-300 font-bold"
              >
                {code}
              </div>
            ))}
          </div>
        </>
      ) : (
        <p className="text-[11px] text-slate-500">
          Los códigos solo se muestran al generarlos. Si los has perdido, pulsa
          «Regenerar» para obtener un juego nuevo.
        </p>
      )}
    </div>
  );
};
