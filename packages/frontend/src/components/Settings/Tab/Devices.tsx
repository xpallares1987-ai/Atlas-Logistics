/**
 * @file Devices.tsx
 * @description Active user sessions and device session revocation tab backed by `/api/auth/sessions`.
 * @module @atlas/frontend/components/Settings/Tab/Devices
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import React, { useCallback, useEffect, useState } from "react";
import { Loader2, Monitor, ShieldCheck, Smartphone } from "lucide-react";
import { Button } from "@atlas/ui";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import { useAppStore } from "../../../store/useAppStore";

// ============================================================================
// 1. TYPES & USER-AGENT PRESENTATION HELPERS
// ============================================================================

interface SessionDeviceItem {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: string | null;
  lastSeenAt: string | null;
  expiresAt: string | null;
  isCurrent: boolean;
}

function summarizeUserAgent(rawUa: string | null): {
  label: string;
  isMobile: boolean;
} {
  if (!rawUa) {
    return { label: "Unknown Client", isMobile: false };
  }
  const ua = rawUa.toLowerCase();
  const isMobile =
    ua.includes("iphone") ||
    ua.includes("ipad") ||
    ua.includes("android") ||
    ua.includes("mobile");

  let os = "Desktop";
  if (ua.includes("iphone")) os = "iPhone";
  else if (ua.includes("ipad")) os = "iPad";
  else if (ua.includes("android")) os = "Android";
  else if (ua.includes("windows")) os = "Windows";
  else if (ua.includes("mac os") || ua.includes("macintosh")) os = "macOS";
  else if (ua.includes("linux")) os = "Linux";

  let browser = "Session";
  if (ua.includes("edg/")) browser = "Edge";
  else if (ua.includes("chrome/") && !ua.includes("edg/")) browser = "Chrome";
  else if (ua.includes("firefox/")) browser = "Firefox";
  else if (ua.includes("safari/") && !ua.includes("chrome/"))
    browser = "Safari";

  return { label: `${os} • ${browser}`, isMobile };
}

function formatActivityTime(iso: string | null): string {
  if (!iso) return "Activity recorded";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

// ============================================================================
// 2. ACTIVE SESSIONS & DEVICES COMPONENT
// ============================================================================

export const Devices: React.FC = () => {
  const { addNotification } = useAppStore();

  const [sessions, setSessions] = useState<SessionDeviceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch(resolveApiUrl("/api/auth/sessions"), {
        credentials: "include",
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to load active sessions");
      }
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to load active sessions",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const handleRevokeSession = async (sessionItem: SessionDeviceItem) => {
    setRevokingId(sessionItem.id);
    setErrorMsg(null);
    try {
      const res = await fetch(
        resolveApiUrl(
          `/api/auth/sessions/${encodeURIComponent(sessionItem.id)}`,
        ),
        {
          method: "DELETE",
          credentials: "include",
        },
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to revoke session");
      }

      setSessions((prev) => prev.filter((item) => item.id !== sessionItem.id));
      addNotification({
        id: Date.now().toString(),
        title: "Session Revoked",
        message: "The selected device session has been signed out.",
        type: "info",
        timestamp: new Date().toISOString(),
        read: false,
      });
    } catch (err: unknown) {
      setErrorMsg(
        err instanceof Error ? err.message : "Failed to revoke session",
      );
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h3 className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-4">
          Active Sessions
        </h3>

        {errorMsg && (
          <div
            role="alert"
            className="mb-4 p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-lg text-sm text-rose-800 dark:text-rose-300"
          >
            {errorMsg}
          </div>
        )}

        {loading ? (
          <div className="p-6 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-center gap-2 text-xs text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading active sessions...</span>
          </div>
        ) : sessions.length === 0 ? (
          <div className="p-6 border border-slate-200 dark:border-slate-800 rounded-xl flex flex-col items-center gap-1 text-xs text-slate-500">
            <ShieldCheck className="w-5 h-5 text-slate-400" />
            <span>No persistent session records found for this account.</span>
          </div>
        ) : (
          <div className="space-y-4">
            {sessions.map((item) => {
              const { label, isMobile } = summarizeUserAgent(item.userAgent);
              const Icon = isMobile ? Smartphone : Monitor;
              const activityLabel = item.isCurrent
                ? "Active now"
                : `Last seen: ${formatActivityTime(item.lastSeenAt || item.createdAt)}`;
              const ipLabel = item.ipAddress || "IP unavailable";

              return (
                <div
                  key={item.id}
                  className={
                    item.isCurrent
                      ? "p-4 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-between bg-slate-50 dark:bg-slate-800/50"
                      : "p-4 border border-slate-200 dark:border-slate-800 rounded-xl flex items-center justify-between"
                  }
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <Icon
                      className={
                        item.isCurrent
                          ? "w-8 h-8 text-indigo-500 shrink-0"
                          : "w-8 h-8 text-slate-400 shrink-0"
                      }
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-800 dark:text-slate-200 truncate">
                        {label}
                      </p>
                      <p className="text-xs text-slate-500 truncate">
                        {ipLabel} • {activityLabel}
                      </p>
                    </div>
                  </div>

                  {item.isCurrent ? (
                    <span className="px-2.5 py-1 bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 text-xs font-bold rounded-full shrink-0">
                      Current
                    </span>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={revokingId === item.id}
                      onClick={() => handleRevokeSession(item)}
                      className="text-sm text-rose-500 hover:text-rose-600 font-medium h-auto p-0 shrink-0"
                    >
                      {revokingId === item.id ? "Revoking..." : "Revoke"}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
