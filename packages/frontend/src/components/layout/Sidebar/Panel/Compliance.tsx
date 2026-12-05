/**
 * @file Compliance.tsx
 * @description Compliance persona navigation: customs, trade compliance, ESG and security links.
 * @module @atlas/frontend/components/layout/Sidebar/Panel/Compliance
 * @see ../../Sidebar.tsx
 */

import { useTranslation } from "react-i18next";
import {
  LayoutDashboard,
  Leaf,
  FileText,
  ShieldAlert,
  Plane,
  Truck,
  Snowflake,
  Building2,
  Ship,
  ShieldCheck,
  Zap,
  Radio,
  FileCode2,
  Coins,
  Database,
} from "lucide-react";
import { NavLink } from "../../../NavLink";
import type { PersonaPanelProps } from "../types";

export const CompliancePanel = ({
  isAdminOrFF,
  isCustomsBroker,
  closeMobile,
}: PersonaPanelProps) => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Surveillance & Ops
        </span>
        <NavLink onClick={closeMobile} to="/" icon={LayoutDashboard}>
          {t("sidebar.dashboard")}
        </NavLink>
        {(isAdminOrFF || isCustomsBroker) && (
          <>
            <NavLink
              onClick={closeMobile}
              to="/control-tower"
              icon={Radio}
              badge="AI Ops"
            >
              Control Tower
            </NavLink>
            <NavLink onClick={closeMobile} to="/exceptions" icon={ShieldAlert}>
              Exception Center
            </NavLink>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Customs & Security
        </span>
        {(isAdminOrFF || isCustomsBroker) && (
          <>
            <NavLink
              onClick={closeMobile}
              to="/customs"
              icon={ShieldAlert}
              badge="DUA"
            >
              Customs Clearance
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/customs-warehouse"
              icon={Building2}
              badge="Bonded"
            >
              Customs Warehouse
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/cross-border-usmca"
              icon={Truck}
              badge="T-MEC"
            >
              USMCA Cross-Border
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/aeo-security"
              icon={ShieldCheck}
              badge="C-TPAT"
            >
              AEO & Cargo Security
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/security-risk"
              icon={ShieldAlert}
              badge="PKI"
            >
              Security & Resilience
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/smart-contracts"
              icon={FileCode2}
              badge="MLETR"
            >
              e-BL & Smart Contracts
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/iata-one-record"
              icon={Plane}
              badge="1Record"
            >
              IATA ONE Record
            </NavLink>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Regulated Cargo
        </span>
        {isAdminOrFF && (
          <>
            <NavLink
              onClick={closeMobile}
              to="/cold-chain"
              icon={Snowflake}
              badge="GDP"
            >
              Cold Chain
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/dangerous-goods"
              icon={Zap}
              badge="IMDG"
            >
              Dangerous Goods
            </NavLink>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Decarbonization (EU ETS)
        </span>
        {isAdminOrFF && (
          <>
            <NavLink onClick={closeMobile} to="/cbam" icon={Leaf} badge="CBAM">
              CBAM Emissions
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/cbam-ledger"
              icon={Coins}
              badge="ISO20022"
            >
              CBAM & Fiscal Ledger
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/fueleu-maritime"
              icon={Ship}
              badge="FuelEU"
            >
              FuelEU Maritime
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/carbon-insetting"
              icon={Coins}
              badge="Twin"
            >
              Carbon Insetting
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/esg-tracker"
              icon={Leaf}
              badge="GLEC"
            >
              Carbon Tracker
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
