/**
 * @file Company.tsx
 * @description Tenant organization details, tax ID / VAT, and billing address configuration tab.
 * @module @atlas/frontend/components/Settings/Tab/Company
 * @see {@link docs/adr/0020-frontend-modular-decomposition-and-file-size-guardrails.md}
 */

import React, { useEffect, useState } from "react";
import { Building2 } from "lucide-react";
import { Button, Input } from "@atlas/ui";
import { resolveApiUrl } from "../../../hooks/useApiQuery";
import { useAppStore } from "../../../store/useAppStore";

interface CompanySettingsDto {
  id: string;
  name: string;
  taxId: string;
  billingAddress: string;
}

export const Company: React.FC = () => {
  const { addNotification } = useAppStore();
  const [name, setName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [billingAddress, setBillingAddress] = useState("");
  const [hasCompany, setHasCompany] = useState<boolean>(true);
  const [unassignedMessage, setUnassignedMessage] = useState("");
  const [initialLoading, setInitialLoading] = useState(true);
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    let active = true;

    async function loadCompany() {
      try {
        const res = await fetch(resolveApiUrl("/api/settings/company"), {
          credentials: "include",
        });
        const data = (await res.json().catch(() => ({}))) as {
          success?: boolean;
          hasCompany?: boolean;
          company?: CompanySettingsDto | null;
          message?: string;
          error?: string;
        };
        if (!active) return;

        if (!res.ok) {
          setErrorMsg(data.error || "Failed to load company settings");
          return;
        }

        if (data.hasCompany === false || !data.company) {
          setHasCompany(false);
          setUnassignedMessage(
            data.message ||
              "No company is currently associated with your account.",
          );
          return;
        }

        setHasCompany(true);
        setName(data.company.name || "");
        setTaxId(data.company.taxId || "");
        setBillingAddress(data.company.billingAddress || "");
      } catch (err: unknown) {
        if (!active) return;
        setErrorMsg(
          "Failed to load company settings: " +
            (err instanceof Error ? err.message : String(err)),
        );
      } finally {
        if (active) setInitialLoading(false);
      }
    }

    void loadCompany();
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasCompany) return;

    setLoading(true);
    setSuccessMsg("");
    setErrorMsg("");
    try {
      const res = await fetch(resolveApiUrl("/api/settings/company"), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ name, taxId, billingAddress }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: string;
        company?: CompanySettingsDto;
      };
      if (res.ok && data.success) {
        if (data.company) {
          setName(data.company.name || "");
          setTaxId(data.company.taxId || "");
          setBillingAddress(data.company.billingAddress || "");
        }
        const message = data.message || "Company updated successfully";
        setSuccessMsg(message);
        addNotification({
          id: Date.now().toString(),
          title: "Company Updated",
          message,
          type: "success",
          timestamp: new Date().toISOString(),
          read: false,
        });
      } else {
        setErrorMsg(data.error || "Failed to update company");
      }
    } catch (err: unknown) {
      setErrorMsg(
        "Failed to update company: " +
          (err instanceof Error ? err.message : String(err)),
      );
    } finally {
      setLoading(false);
    }
  };

  if (initialLoading) {
    return (
      <div className="max-w-2xl py-6 text-sm text-slate-500 dark:text-slate-400">
        Loading company settings...
      </div>
    );
  }

  if (!hasCompany) {
    return (
      <div
        data-testid="company-unassigned-state"
        className="max-w-2xl p-5 rounded-xl border border-amber-300/70 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 flex items-start gap-3"
      >
        <Building2 className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-amber-900 dark:text-amber-200">
            No Associated Company
          </h3>
          <p className="text-xs text-amber-800 dark:text-amber-300">
            {unassignedMessage}
          </p>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-2xl space-y-6">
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

      <div>
        <h3 className="text-sm font-medium text-slate-700 dark:text-slate-300 mb-4">
          Company Details
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
              Company Name
            </label>
            <Input
              required
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
              Tax ID / VAT
            </label>
            <Input
              required
              type="text"
              value={taxId}
              onChange={(e) => setTaxId(e.target.value)}
            />
          </div>
        </div>
      </div>
      <div>
        <label className="block text-xs font-bold text-slate-500 uppercase mb-1">
          Billing Address
        </label>
        <Input
          type="text"
          value={billingAddress}
          onChange={(e) => setBillingAddress(e.target.value)}
          placeholder="Registered corporate billing address"
        />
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
  );
};
