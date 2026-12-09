/**
 * @file Sidebar.tsx
 * @description Application navigation drawer: brand header, persona switcher
 * (all / ops / finance / compliance) and the role-filtered persona panels in
 * ./Sidebar/Panel/, plus the always-visible system administration section.
 * @module @atlas/frontend/components/layout/Sidebar
 * @see ./Sidebar/Panel/index.ts
 */

import React, { useState } from "react";
import { Globe2, X, Sliders, CheckCircle2 } from "lucide-react";

import { useAuth } from "../../contexts/AuthContext";
import { NavLink } from "../NavLink";
import { Button } from "@atlas/ui/src/components/Button";

interface SidebarProps {
  isMobileMenuOpen: boolean;
  setMobileMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

import {
  CompliancePanel,
  EnterprisePanel,
  FinancePanel,
  OperationsPanel,
} from "./Sidebar/Panel";
import type { Persona, PersonaPanelProps } from "./Sidebar/types";

export const Sidebar: React.FC<SidebarProps> = ({
  isMobileMenuOpen,
  setMobileMenuOpen,
}) => {
  const { user } = useAuth();

  const [persona, setPersona] = useState<Persona>(() => {
    try {
      const saved = localStorage.getItem("atlas_sidebar_persona");
      if (
        saved === "ops" ||
        saved === "finance" ||
        saved === "compliance" ||
        saved === "all"
      ) {
        return saved;
      }
    } catch {}
    return "all";
  });

  const handleSelectPersona = (p: Persona) => {
    setPersona(p);
    try {
      localStorage.setItem("atlas_sidebar_persona", p);
    } catch {}
  };

  const role = user?.role || "USER";
  const isCustomsBroker = role === "OPERATIONS";
  const isAdminOrFF =
    role === "ADMIN" ||
    role === "MANAGER" ||
    role === "EXECUTIVE" ||
    role === "SALES";

  const closeMobile = () => setMobileMenuOpen(false);
  const panelProps: PersonaPanelProps = {
    isAdminOrFF,
    isCustomsBroker,
    closeMobile,
  };

  return (
    <>
      {/* Mobile Sidebar Overlay */}
      {isMobileMenuOpen && (
        <div
          role="presentation"
          className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-40 md:hidden"
          onClick={closeMobile}
        />
      )}

      {/* Sidebar Shell */}
      <aside
        className={`fixed inset-y-0 left-0 transform ${isMobileMenuOpen ? "translate-x-0" : "-translate-x-full"} md:relative md:translate-x-0 transition-transform duration-200 ease-in-out w-72 shrink-0 bg-slate-950 text-slate-300 p-5 flex flex-col gap-5 z-50 shadow-2xl border-r border-slate-800/60 overflow-y-auto`}
      >
        {/* Brand Header */}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center shadow-lg shadow-indigo-500/30">
              <Globe2 size={24} className="text-white" />
            </div>
            <div>
              <h1 className="text-xl font-black tracking-widest text-white leading-none">
                ATLAS<span className="text-indigo-500">.</span>
              </h1>
              <span className="text-[10px] font-medium text-slate-400 tracking-wider uppercase">
                Enterprise Logistics
              </span>
            </div>
          </div>
          <Button
            className="md:hidden text-slate-400 hover:text-white p-0 h-auto"
            onClick={closeMobile}
            variant="ghost"
            aria-label="Cerrar menú de navegación móvil"
          >
            <X size={24} />
          </Button>
        </div>

        {/* Persona Switcher (Option C) */}
        <div className="bg-slate-900/90 p-1 rounded-xl border border-slate-800/80 shadow-inner">
          <div className="text-[9px] font-bold text-slate-400 uppercase tracking-wider px-2 py-0.5 mb-0.5 flex items-center justify-between">
            <span>Navigation View</span>
            <span className="text-[8px] font-mono text-indigo-400">
              {persona.toUpperCase()}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1">
            <button
              type="button"
              onClick={() => handleSelectPersona("all")}
              className={`py-1 px-1 rounded-lg text-[11px] font-medium transition-colors duration-150 text-center ${
                persona === "all"
                  ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/30 font-semibold"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50"
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => handleSelectPersona("ops")}
              className={`py-1 px-1 rounded-lg text-[11px] font-medium transition-colors duration-150 text-center ${
                persona === "ops"
                  ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/30 font-semibold"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50"
              }`}
            >
              Ops
            </button>
            <button
              type="button"
              onClick={() => handleSelectPersona("finance")}
              className={`py-1 px-1 rounded-lg text-[11px] font-medium transition-colors duration-150 text-center ${
                persona === "finance"
                  ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/30 font-semibold"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50"
              }`}
            >
              Finance
            </button>
            <button
              type="button"
              onClick={() => handleSelectPersona("compliance")}
              className={`py-1 px-1 rounded-lg text-[11px] font-medium transition-colors duration-150 text-center ${
                persona === "compliance"
                  ? "bg-indigo-600 text-white shadow-sm shadow-indigo-500/30 font-semibold"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50"
              }`}
            >
              Comp
            </button>
          </div>
        </div>

        {persona === "ops" && <OperationsPanel {...panelProps} />}

        {persona === "finance" && <FinancePanel {...panelProps} />}

        {persona === "compliance" && <CompliancePanel {...panelProps} />}

        {persona === "all" && <EnterprisePanel {...panelProps} />}

        {/* System Administration - Always accessible to authorized roles */}
        {(isAdminOrFF || isCustomsBroker) && (
          <div className="flex flex-col gap-1 pt-3 border-t border-slate-800/80 mt-auto">
            <span className="text-[10px] font-bold text-indigo-400 uppercase tracking-widest px-2.5 mb-1 flex items-center justify-between">
              <span>Administration</span>
              <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 font-mono">
                {role}
              </span>
            </span>
            <NavLink
              onClick={closeMobile}
              to="/system-panel"
              icon={Sliders}
              badge="Admin"
            >
              System Governance
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/settings#resolutions"
              icon={CheckCircle2}
            >
              Resolution Protocols
            </NavLink>
          </div>
        )}
      </aside>
    </>
  );
};
