/**
 * @file LinkSearch.tsx
 * @description Focus-trapped modal that searches tenant-safe link candidates by type and number, and adds the picked record to the file.
 * @module @atlas/frontend/components/ShipmentFile/Modal/LinkSearch
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useUiFeedbackStore } from "../../../store/useUiFeedbackStore";
import { useAddLink, useLinkCandidates } from "../hooks/index";
import {
  SEARCHABLE_LINK_ROLES,
  buildAddLinkInput,
  linkErrorKey,
  trapTarget,
  useDebouncedValue,
} from "../lib/index";
import type { LinkCandidate, LinkCandidateType } from "../types/index";

const FOCUSABLE =
  "button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled])";
const DEBOUNCE_MS = 300;

export interface LinkSearchProps {
  fileId: string;
  onClose: () => void;
}

export function LinkSearch({ fileId, onClose }: LinkSearchProps) {
  const { t } = useTranslation();
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const [type, setType] = useState<LinkCandidateType>(SEARCHABLE_LINK_ROLES[0]);
  const [text, setText] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const q = useDebouncedValue(text, DEBOUNCE_MS);
  const { data, isLoading, error } = useLinkCandidates(fileId, type, q);
  const add = useAddLink(fileId);
  const panelRef = useRef<HTMLDivElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    selectRef.current?.focus();
    return () => opener?.focus();
  }, []);

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      const panel = panelRef.current;
      if (e.key !== "Tab" || !panel) return;
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
      const active = document.activeElement;
      const activeIndex =
        active instanceof HTMLElement ? items.indexOf(active) : -1;
      const target = trapTarget(items.length, activeIndex, e.shiftKey);
      if (target === null) return;
      e.preventDefault();
      items[target].focus();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const pick = (candidate: LinkCandidate) => {
    setAddError(null);
    add.mutate(buildAddLinkInput(type, candidate.id), {
      onSuccess: () => {
        pushToast(t("shipmentFile.links.added"), "success");
        onClose();
      },
      onError: (err) => setAddError(t(linkErrorKey(err.message))),
    });
  };

  const loadError = error ? t(linkErrorKey(error.message)) : null;
  const items = data?.items ?? [];
  const field =
    "w-full rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="link-search-title"
        className="w-full max-w-md space-y-4 rounded-2xl border border-slate-700 bg-slate-900 p-6"
      >
        <h2 id="link-search-title" className="text-lg font-bold text-white">
          {t("shipmentFile.links.searchTitle")}
        </h2>
        <div className="space-y-1">
          <label htmlFor="link-search-type" className="text-xs text-slate-300">
            {t("shipmentFile.links.type")}
          </label>
          <select
            id="link-search-type"
            ref={selectRef}
            className={field}
            value={type}
            onChange={(e) => {
              setType(e.target.value as LinkCandidateType);
              setAddError(null);
            }}
          >
            {SEARCHABLE_LINK_ROLES.map((role) => (
              <option key={role} value={role}>
                {t(`shipmentFile.links.roles.${role}`)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <label htmlFor="link-search-q" className="text-xs text-slate-300">
            {t("shipmentFile.links.search")}
          </label>
          <input
            id="link-search-q"
            type="search"
            className={field}
            value={text}
            placeholder={t("shipmentFile.links.searchPlaceholder")}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        {(addError || loadError) && (
          <p role="alert" className="text-xs text-red-300">
            {addError ?? loadError}
          </p>
        )}
        {isLoading && (
          <p role="status" className="text-xs text-slate-400">
            {t("shipmentFile.links.loading")}
          </p>
        )}
        {data && items.length === 0 && (
          <p className="text-xs text-slate-400">
            {t("shipmentFile.links.none")}
          </p>
        )}
        {items.length > 0 && (
          <ul className="max-h-64 space-y-1 overflow-y-auto">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  disabled={item.alreadyLinked || add.isPending}
                  onClick={() => pick(item)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-700 px-3 py-2 text-left text-xs text-slate-100 hover:bg-slate-800 disabled:opacity-60"
                >
                  <span>
                    <span className="block font-semibold">{item.label}</span>
                    {item.sublabel && (
                      <span className="block text-slate-300">
                        {item.sublabel}
                      </span>
                    )}
                  </span>
                  {item.alreadyLinked && (
                    <span className="text-slate-300">
                      {t("shipmentFile.links.alreadyLinked")}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-bold text-slate-300 hover:bg-slate-800"
          >
            {t("shipmentFile.links.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
