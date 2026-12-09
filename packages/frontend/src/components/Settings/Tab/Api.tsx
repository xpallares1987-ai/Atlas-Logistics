/**
 * @file Api.tsx
 * @description B2B integration tokens and API key management tab backed by `/api/settings/api-keys`.
 * @module @atlas/frontend/components/Settings/Tab/Api
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import React, { useCallback, useEffect, useState } from "react";
import { Copy, Check, KeyRound, Loader2 } from "lucide-react";
import {
  Button,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@atlas/ui";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import { useAppStore } from "../../../store/useAppStore";

// ============================================================================
// 1. TYPES & DATE FORMATTING
// ============================================================================

interface ApiKeyItem {
  id: string;
  name: string;
  prefix: string;
  createdAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

function formatDateLabel(iso: string | null): string {
  if (!iso) return "Never";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// ============================================================================
// 2. API KEYS MANAGEMENT COMPONENT
// ============================================================================

export const Api: React.FC = () => {
  const { addNotification } = useAppStore();

  const [keys, setKeys] = useState<ApiKeyItem[]>([]);
  const [tokenName, setTokenName] = useState("");
  const [generatedKey, setGeneratedKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(resolveApiUrl("/api/settings/api-keys"), {
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load API keys");
      }
      setKeys(Array.isArray(data.keys) ? data.keys : []);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load API keys",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleGenerateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = tokenName.trim();
    if (!trimmedName) {
      setErrorMsg("Enter a descriptive name before generating a token.");
      return;
    }

    setCreating(true);
    setErrorMsg(null);
    setCopied(false);
    try {
      const res = await fetch(resolveApiUrl("/api/settings/api-keys"), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmedName }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to create API key");
      }

      if (typeof data.plaintextKey === "string") {
        setGeneratedKey(data.plaintextKey);
      }
      if (data.key) {
        setKeys((prev) => [data.key as ApiKeyItem, ...prev]);
      }
      setTokenName("");
      addNotification({
        id: Date.now().toString(),
        title: "API Key Created",
        message: `Generated integration key "${trimmedName}".`,
        type: "success",
        timestamp: new Date().toISOString(),
        read: false,
      });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to create API key",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRevokeKey = async (keyItem: ApiKeyItem) => {
    setRevokingId(keyItem.id);
    setErrorMsg(null);
    try {
      const res = await fetch(
        resolveApiUrl(
          `/api/settings/api-keys/${encodeURIComponent(keyItem.id)}`,
        ),
        {
          method: "DELETE",
          credentials: "include",
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to revoke API key");
      }

      const revokedAt =
        typeof data.revokedAt === "string"
          ? data.revokedAt
          : new Date().toISOString();
      setKeys((prev) =>
        prev.map((item) =>
          item.id === keyItem.id ? { ...item, revokedAt } : item,
        ),
      );
      addNotification({
        id: Date.now().toString(),
        title: "API Key Revoked",
        message: `Revoked key "${keyItem.name}".`,
        type: "info",
        timestamp: new Date().toISOString(),
        read: false,
      });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to revoke API key",
      );
    } finally {
      setRevokingId(null);
    }
  };

  const handleCopySecret = async () => {
    if (!generatedKey) return;
    try {
      await navigator.clipboard.writeText(generatedKey);
      setCopied(true);
    } catch {
      setErrorMsg(
        "Unable to copy token automatically. Select and copy manually.",
      );
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h3 className="text-sm font-medium text-slate-700 dark:text-slate-300">
            API Keys
          </h3>
          <p className="text-xs text-slate-500">
            Manage your B2B integration tokens. Plaintext keys are displayed
            only once upon creation.
          </p>
        </div>

        <form
          onSubmit={handleGenerateKey}
          className="flex items-center gap-2 w-full sm:w-auto"
        >
          <Input
            type="text"
            value={tokenName}
            onChange={(e) => setTokenName(e.target.value)}
            placeholder="e.g. Production ERP Sync"
            aria-label="API key name"
            className="w-full sm:w-56 text-sm"
            maxLength={100}
            disabled={creating}
          />
          <Button
            type="submit"
            disabled={creating || !tokenName.trim()}
            className="px-4 py-2 rounded-lg shadow-sm text-sm whitespace-nowrap"
          >
            {creating ? "Generating..." : "Generate New Token"}
          </Button>
        </form>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-lg text-sm text-rose-800 dark:text-rose-300"
        >
          {errorMsg}
        </div>
      )}

      {generatedKey && (
        <div className="p-4 bg-emerald-500/10 border border-emerald-500/30 rounded-xl space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              Token generated — copy it now, it will not be shown again:
            </span>
            <Button
              type="button"
              variant="ghost"
              onClick={handleCopySecret}
              className="h-auto px-2 py-1 text-xs flex items-center gap-1"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy</span>
                </>
              )}
            </Button>
          </div>
          <div className="font-mono text-xs bg-slate-950 p-2.5 rounded-lg border border-slate-800 text-slate-200 select-all break-all">
            {generatedKey}
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Send it as <code>Authorization: Bearer &lt;token&gt;</code>. It acts
            with your own role and company until you revoke it.
          </p>
        </div>
      )}

      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <Table>
          <TableHeader className="bg-slate-50 dark:bg-slate-800/50">
            <TableRow>
              <TableHead>NAME</TableHead>
              <TableHead>PREFIX</TableHead>
              <TableHead>CREATED</TableHead>
              <TableHead>LAST USED</TableHead>
              <TableHead className="text-right">ACTION</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="text-center py-8 text-slate-500"
                >
                  <span className="inline-flex items-center gap-2 text-xs">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Loading API keys...
                  </span>
                </TableCell>
              </TableRow>
            ) : keys.length === 0 ? (
              <TableRow>
                <TableCell
                  colSpan={5}
                  className="text-center py-8 text-slate-500"
                >
                  <div className="flex flex-col items-center gap-1 text-xs">
                    <KeyRound className="w-5 h-5 text-slate-400" />
                    <span>No API keys created yet.</span>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              keys.map((keyItem) => {
                const isRevoked = Boolean(keyItem.revokedAt);
                return (
                  <TableRow key={keyItem.id}>
                    <TableCell className="font-medium text-slate-800 dark:text-slate-200">
                      <div className="flex items-center gap-2">
                        <span>{keyItem.name}</span>
                        {isRevoked && (
                          <span className="px-2 py-0.5 text-[10px] font-semibold uppercase rounded-full bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                            Revoked
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="font-mono text-xs text-slate-500">
                      {keyItem.prefix}••••
                    </TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {formatDateLabel(keyItem.createdAt)}
                    </TableCell>
                    <TableCell className="text-xs text-slate-500">
                      {formatDateLabel(keyItem.lastUsedAt)}
                    </TableCell>
                    <TableCell className="text-right">
                      {isRevoked ? (
                        <span className="text-xs text-slate-400">
                          Revoked {formatDateLabel(keyItem.revokedAt)}
                        </span>
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          disabled={revokingId === keyItem.id}
                          onClick={() => handleRevokeKey(keyItem)}
                          className="text-rose-500 hover:text-rose-600 font-medium h-auto p-0"
                        >
                          {revokingId === keyItem.id ? "Revoking..." : "Revoke"}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};
