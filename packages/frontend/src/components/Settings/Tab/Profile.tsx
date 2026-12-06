/**
 * @file Profile.tsx
 * @description User personal profile, avatar, name, timezone, and contact details configuration tab.
 * @module @atlas/frontend/components/Settings/Tab/Profile
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import React, { useState, useEffect } from "react";
import { Button, Input, Select } from "@atlas/ui";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import { useAppStore } from "../../../store/useAppStore";

const DEFAULT_TIMEZONE = "Central European Time (CET)";

export const Profile: React.FC = () => {
  const { user, checkAuth, addNotification } = useAppStore();

  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  // Sync immediate state from auth store while persisted profile loads
  useEffect(() => {
    if (user) {
      if (user.firstName !== undefined && user.lastName !== undefined) {
        setFirstName(user.firstName || "");
        setLastName(user.lastName || "");
      } else if (user.name) {
        const parts = user.name.split(" ");
        setFirstName(parts[0] || "");
        setLastName(parts.slice(1).join(" ") || "");
      }
      if (user.phone) {
        setPhone(user.phone);
      }
    }
  }, [user]);

  useEffect(() => {
    let active = true;

    async function loadProfile() {
      try {
        const res = await fetch(resolveApiUrl("/api/settings/profile"), {
          credentials: "include",
        });
        const data = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          profile?: {
            firstName?: string;
            lastName?: string;
            phone?: string;
            timezone?: string;
          };
        };
        if (!active || !res.ok || !data.success || !data.profile) return;

        if (data.profile.firstName !== undefined) {
          setFirstName(data.profile.firstName);
        }
        if (data.profile.lastName !== undefined) {
          setLastName(data.profile.lastName);
        }
        if (data.profile.phone !== undefined) {
          setPhone(data.profile.phone);
        }
        if (data.profile.timezone) {
          setTimezone(data.profile.timezone);
        }
      } catch {
        // Fallback silently to store profile state
      }
    }

    void loadProfile();
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setSuccessMsg("");
    setErrorMsg("");
    try {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };

      const res = await fetch(resolveApiUrl("/api/settings/profile"), {
        method: "PUT",
        headers,
        credentials: "include",
        body: JSON.stringify({ firstName, lastName, phone, timezone }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (data.profile?.timezone) {
          setTimezone(data.profile.timezone);
        }
        setSuccessMsg(data.message || "Profile updated successfully");
        addNotification({
          id: Date.now().toString(),
          title: "Profile Updated",
          message:
            data.message ||
            "Your profile details have been saved to the database.",
          type: "success",
          timestamp: new Date().toISOString(),
          read: false,
        });
        await checkAuth();
      } else {
        setErrorMsg(data.error || "Failed to update profile");
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg("Failed to update profile: " + msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-xl space-y-6">
      {successMsg && (
        <div className="p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-800 rounded-lg text-sm text-emerald-800 dark:text-emerald-300">
          {successMsg}
        </div>
      )}
      {errorMsg && (
        <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-800 rounded-lg text-sm text-rose-800 dark:text-rose-300">
          {errorMsg}
        </div>
      )}

      <div className="flex items-center gap-6">
        <div className="w-20 h-20 rounded-full bg-indigo-100 dark:bg-indigo-900/50 border border-indigo-200 dark:border-indigo-500/30 flex items-center justify-center text-indigo-700 dark:text-indigo-400 text-2xl font-black shadow-inner">
          {user?.avatarInitials || "AD"}
        </div>
        <div>
          <h2 className="text-lg font-bold text-slate-800 dark:text-slate-100">
            {user?.name || user?.email || "Atlas Administrator"}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Role:{" "}
            <span className="font-semibold text-indigo-600 dark:text-indigo-400">
              {user?.role || "ADMIN"}
            </span>
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              First Name
            </label>
            <Input
              type="text"
              required
              value={firstName}
              onChange={(e) => setFirstName(e.target.value)}
              placeholder="e.g. John"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
              Last Name
            </label>
            <Input
              type="text"
              required
              value={lastName}
              onChange={(e) => setLastName(e.target.value)}
              placeholder="e.g. Doe"
            />
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Email Address
          </label>
          <Input type="email" disabled value={user?.email || ""} />
          <p className="text-xs text-slate-500 mt-1">
            Master account email cannot be changed directly.
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Phone Number
          </label>
          <Input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="+34 600 000 000"
          />
        </div>

        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
            Timezone
          </label>
          <Select
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
          >
            <option>Central European Time (CET)</option>
            <option>Western European Time (WET)</option>
            <option>Eastern European Time (EET)</option>
            <option>Pacific Time (PT) - US &amp; Canada</option>
            <option>Eastern Time (ET) - US &amp; Canada</option>
            <option>China Standard Time (CST)</option>
          </Select>
        </div>

        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <Button
            type="submit"
            disabled={loading}
            className="px-5 py-2.5 rounded-lg shadow-sm"
          >
            {loading ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </form>
    </div>
  );
};
