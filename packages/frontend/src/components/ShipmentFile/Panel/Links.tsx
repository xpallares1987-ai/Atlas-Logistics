/**
 * @file Links.tsx
 * @description Panel listing a file's links grouped by role, with in-app confirmed removal and the entry point to the link search.
 * @module @atlas/frontend/components/ShipmentFile/Panel/Links
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Link as RouterLink } from "react-router-dom";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useRemoveLink } from "../hooks/index";
import {
  LINK_MODULE_PATH,
  groupLinksByRole,
  linkErrorKey,
  linkTargetId,
} from "../lib/index";
import type { FileLink } from "../types/index";
import { LinkSearch } from "../Modal/LinkSearch";

export interface LinksProps {
  fileId: string;
  links: FileLink[];
}

export function Links({ fileId, links }: LinksProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const remove = useRemoveLink(fileId);
  const [searching, setSearching] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const groups = groupLinksByRole(links);

  const confirmRemove = (linkId: string) => {
    setError(null);
    remove.mutate(linkId, {
      onSuccess: () => {
        setConfirming(null);
        pushToast(t("shipmentFile.links.removed"), "success");
      },
      onError: (err) => {
        setConfirming(null);
        setError(t(linkErrorKey(err.message)));
      },
    });
  };

  const small =
    "rounded-lg border border-slate-700 px-2 py-1 text-xs font-bold text-slate-200 hover:bg-slate-800";
  return (
    <section
      aria-labelledby="file-links-title"
      className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="file-links-title" className="text-sm font-bold text-white">
          {t("shipmentFile.links.title")}
        </h2>
        <button
          type="button"
          onClick={() => setSearching(true)}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-500"
        >
          {t("shipmentFile.links.add")}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-300">
          {error}
        </p>
      )}
      {groups.length === 0 && (
        <p className="text-xs text-slate-400">
          {t("shipmentFile.links.empty")}
        </p>
      )}
      {groups.map((group) => (
        <div key={group.role} className="space-y-1">
          <h3 className="text-xs font-semibold text-slate-300">
            {t(`shipmentFile.links.roles.${group.role}`)}
          </h3>
          <ul className="space-y-1">
            {group.links.map((link) => (
              <li
                key={link.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-800 px-3 py-1.5 text-xs text-slate-100"
              >
                <span className="font-mono">
                  {link.label ?? linkTargetId(link)}
                </span>
                <span className="flex items-center gap-2">
                  <RouterLink
                    to={LINK_MODULE_PATH[link.linkRole]}
                    className="text-indigo-300 underline"
                  >
                    {t("shipmentFile.links.open")}
                  </RouterLink>
                  {link.linkRole !== "PRIMARY_SHIPMENT" &&
                    (confirming === link.id ? (
                      <span
                        role="group"
                        aria-label={t("shipmentFile.links.confirmRemove")}
                        className="flex items-center gap-1"
                      >
                        <span>{t("shipmentFile.links.confirmRemove")}</span>
                        <button
                          type="button"
                          disabled={remove.isPending}
                          onClick={() => confirmRemove(link.id)}
                          className="rounded-lg bg-red-700 px-2 py-1 text-xs font-bold text-white hover:bg-red-600 disabled:opacity-40"
                        >
                          {t("shipmentFile.links.confirm")}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirming(null)}
                          className={small}
                        >
                          {t("shipmentFile.links.cancel")}
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setConfirming(link.id);
                        }}
                        aria-label={t("shipmentFile.links.removeLabel", {
                          id: link.label ?? linkTargetId(link),
                        })}
                        className={small}
                      >
                        {t("shipmentFile.links.remove")}
                      </button>
                    ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {searching && (
        <LinkSearch fileId={fileId} onClose={() => setSearching(false)} />
      )}
    </section>
  );
}
