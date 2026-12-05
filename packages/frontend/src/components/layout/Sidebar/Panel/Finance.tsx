/**
 * @file Finance.tsx
 * @description Finance persona navigation: commercial, invoicing, treasury and settlement links.
 * @module @atlas/frontend/components/layout/Sidebar/Panel/Finance
 * @see ../../Sidebar.tsx
 */

import { useTranslation } from "react-i18next";
import {
  LayoutDashboard,
  BadgeDollarSign,
  Activity,
  Clock,
  FileText,
  Briefcase,
  ShieldAlert,
  Landmark,
  FileSignature,
  Building2,
  ShieldCheck,
  Flame,
  Database,
} from "lucide-react";
import { NavLink } from "../../../NavLink";
import type { PersonaPanelProps } from "../types";

export const FinancePanel = ({
  isAdminOrFF,
  closeMobile,
}: PersonaPanelProps) => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Commercial & P&L
        </span>
        <NavLink onClick={closeMobile} to="/" icon={LayoutDashboard}>
          {t("sidebar.dashboard")}
        </NavLink>
        {isAdminOrFF && (
          <>
            <NavLink
              onClick={closeMobile}
              to="/profitability"
              icon={Activity}
              badge="P&L"
            >
              Profitability
            </NavLink>
            <NavLink onClick={closeMobile} to="/quotes" icon={BadgeDollarSign}>
              Rate Comparer
            </NavLink>
            <NavLink onClick={closeMobile} to="/pricing" icon={Activity}>
              Dynamic Pricing
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/demurrage"
              icon={Clock}
              badge="D&D"
            >
              Demurrage Alerts
            </NavLink>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Invoicing & Settlements
        </span>
        {isAdminOrFF && (
          <>
            <NavLink
              onClick={closeMobile}
              to="/invoices"
              icon={Landmark}
              badge="AR/AP"
            >
              Invoicing & Billing
            </NavLink>
            <NavLink onClick={closeMobile} to="/settlements" icon={Briefcase}>
              Agent Settlements
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/treasury"
              icon={BadgeDollarSign}
              badge="IATA"
            >
              Treasury & CASS
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/trade-finance"
              icon={Landmark}
              badge="UCP 600"
            >
              Trade Finance
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/financial-clearing"
              icon={Landmark}
              badge="ISO 20022"
            >
              Financial Clearing
            </NavLink>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Legal & Contracts
        </span>
        {isAdminOrFF && (
          <>
            <NavLink
              onClick={closeMobile}
              to="/cargo-insurance"
              icon={ShieldCheck}
              badge="ICC"
            >
              Cargo Insurance
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/claims"
              icon={ShieldAlert}
              badge="Claims"
            >
              Cargo Claims
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/general-average"
              icon={Flame}
              badge="YAR"
            >
              General Average
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/contracts"
              icon={FileSignature}
              badge="2020"
            >
              Incoterms Contracts
            </NavLink>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Directory & Docs
        </span>
        <NavLink
          onClick={closeMobile}
          to="/addresses"
          icon={Building2}
          badge="Directory"
        >
          Addresses & B/L Hub
        </NavLink>
        <NavLink
          onClick={closeMobile}
          to="/external-data"
          icon={Database}
          badge="Data"
        >
          External Data & Ports
        </NavLink>
        <NavLink onClick={closeMobile} to="/documents" icon={FileText}>
          Document Vault
        </NavLink>
      </div>
    </div>
  );
};
