/**
 * @file Notifications.tsx
 * @description Persisted email, operational alert, and report notification preferences configuration tab.
 * @module @atlas/frontend/components/Settings/Tab/Notifications
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import React, { useEffect, useState } from "react";
import { Button, Switch } from "@atlas/ui";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import { useAppStore } from "../../../store/useAppStore";

interface NotificationPreferencesState {
  shipmentUpdates: boolean;
  invoiceApprovals: boolean;
  systemAlerts: boolean;
  weeklyReports: boolean;
}

const DEFAULT_PREFERENCES: NotificationPreferencesState = {
  shipmentUpdates: true,
  invoiceApprovals: true,
  systemAlerts: true,
  weeklyReports: false,
};

const NOTIFICATION_CHANNELS: Array<{
  key: keyof NotificationPreferencesState;
  label: string;
  description: string;
}> = [
  {
    key: "shipmentUpdates",
    label: "Shipment Updates",
    description: "Receive an email when shipment updates occur.",
  },
  {
    key: "invoiceApprovals",
    label: "Invoice Approvals",
    description: "Receive an email when invoice approvals occur.",
  },
  {
    key: "systemAlerts",
    label: "System Alerts",
    description: "Receive an email when system alerts occur.",
  },
  {
    key: "weeklyReports",
    label: "Weekly Reports",
    description: "Receive an email when weekly reports occur.",
  },
];

export const Notifications: React.FC = () => {
  const { addNotification } = useAppStore();
  const [preferences, setPreferences] =
    useState<NotificationPreferencesState>(DEFAULT_PREFERENCES);
  const [initialLoading, setInitialLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    let active = true;

    async function loadPreferences() {
      try {
        const res = await fetch(resolveApiUrl("/api/settings/notifications"), {
          credentials: "include",
        });
        const data = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          preferences?: Partial<NotificationPreferencesState>;
          error?: string;
        };
        if (!active) return;

        if (res.ok && data.success && data.preferences) {
          setPreferences({
            shipmentUpdates:
              data.preferences.shipmentUpdates ??
              DEFAULT_PREFERENCES.shipmentUpdates,
            invoiceApprovals:
              data.preferences.invoiceApprovals ??
              DEFAULT_PREFERENCES.invoiceApprovals,
            systemAlerts:
              data.preferences.systemAlerts ?? DEFAULT_PREFERENCES.systemAlerts,
            weeklyReports:
              data.preferences.weeklyReports ??
              DEFAULT_PREFERENCES.weeklyReports,
          });
        } else if (!res.ok) {
          setErrorMsg(data.error || "Failed to load notification preferences");
        }
      } catch (err: unknown) {
        if (!active) return;
        setErrorMsg(
          "Failed to load notification preferences: " +
            (err instanceof Error ? err.message : String(err)),
        );
      } finally {
        if (active) setInitialLoading(false);
      }
    }

    void loadPreferences();
    return () => {
      active = false;
    };
  }, []);

  const persistPreferences = async (
    nextPrefs: NotificationPreferencesState,
  ) => {
    setSaving(true);
    setStatusMsg("");
    setErrorMsg("");
    try {
      const res = await fetch(resolveApiUrl("/api/settings/notifications"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(nextPrefs),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
        preferences?: NotificationPreferencesState;
      };

      if (res.ok && data.success) {
        if (data.preferences) {
          setPreferences(data.preferences);
        }
        const message = data.message || "Notification preferences saved";
        setStatusMsg(message);
        addNotification({
          id: Date.now().toString(),
          title: "Notifications Updated",
          message,
          type: "success",
          timestamp: new Date().toISOString(),
          read: false,
        });
      } else {
        setErrorMsg(data.error || "Failed to save notification preferences");
      }
    } catch (err: unknown) {
      setErrorMsg(
        "Failed to save notification preferences: " +
          (err instanceof Error ? err.message : String(err)),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = (
    key: keyof NotificationPreferencesState,
    checked: boolean,
  ) => {
    const nextPrefs: NotificationPreferencesState = {
      ...preferences,
      [key]: checked,
    };
    setPreferences(nextPrefs);
    void persistPreferences(nextPrefs);
  };

  return (
    <div className="max-w-2xl space-y-6">
      {statusMsg && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-lg text-sm text-emerald-800 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-lg text-sm text-rose-800 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      <div>
        <h3 className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-4">
          Email Notifications
        </h3>
        <div className="space-y-4">
          {NOTIFICATION_CHANNELS.map(({ key, label, description }) => (
            <div key={key} className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  {label}
                </p>
                <p className="text-xs text-slate-500">{description}</p>
              </div>
              <Switch
                aria-label={label}
                disabled={initialLoading || saving}
                checked={preferences[key]}
                onChange={(e) => handleToggle(key, e.target.checked)}
              />
            </div>
          ))}
        </div>
      </div>

      <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
        <Button
          type="button"
          disabled={initialLoading || saving}
          onClick={() => void persistPreferences(preferences)}
          className="px-5 py-2.5 rounded-lg shadow-sm"
        >
          {saving ? "Saving..." : "Save Preferences"}
        </Button>
      </div>
    </div>
  );
};
