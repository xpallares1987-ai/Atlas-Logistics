/**
 * @file Enterprise.tsx
 * @description Full enterprise navigation hierarchy shown for the 'all' persona.
 * @module @atlas/frontend/components/layout/Sidebar/Panel/Enterprise
 * @see ../../Sidebar.tsx
 */

import { useTranslation } from "react-i18next";
import {
  LayoutDashboard,
  BadgeDollarSign,
  Globe2,
  Activity,
  Leaf,
  Clock,
  Package,
  Cuboid,
  ListTodo,
  FileText,
  Settings,
  Boxes,
  Calendar,
  Book,
  BookOpen,
  Briefcase,
  ShieldAlert,
  Landmark,
  Users,
  Plane,
  FileSignature,
  Truck,
  Snowflake,
  TrainTrack,
  Building2,
  Ship,
  ShieldCheck,
  Anchor,
  Flame,
  Zap,
  ArrowLeftRight,
  Radio,
  FileCode2,
  Compass,
  Coins,
  Database,
  ClipboardList,
  Barcode,
} from "lucide-react";
import { NavLink } from "../../../NavLink";
import type { PersonaPanelProps } from "../types";

export const EnterprisePanel = ({
  isAdminOrFF,
  isCustomsBroker,
  closeMobile,
}: PersonaPanelProps) => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Mission Control
        </span>
        <NavLink onClick={closeMobile} to="/" icon={LayoutDashboard}>
          {t("sidebar.dashboard")}
        </NavLink>
        {(isAdminOrFF || isCustomsBroker) && (
          <>
            <NavLink
              onClick={closeMobile}
              to="/cockpit"
              icon={Zap}
              badge="Inbox"
            >
              Operations Cockpit
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/shipment-360"
              icon={Compass}
              badge="360°"
            >
              Shipment 360
            </NavLink>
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
        <NavLink onClick={closeMobile} to="/globe" icon={Globe2}>
          Globe Tracker
        </NavLink>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Multimodal Transport
        </span>
        {isAdminOrFF && (
          <>
            <NavLink onClick={closeMobile} to="/schedules" icon={Calendar}>
              Sailing Schedules
            </NavLink>
            <NavLink onClick={closeMobile} to="/bookings" icon={Book}>
              Booking & B/L
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/purchase-orders"
              icon={ClipboardList}
            >
              Purchase Orders
            </NavLink>
            <NavLink onClick={closeMobile} to="/planner" icon={Package}>
              Container Planner
            </NavLink>
            <NavLink onClick={closeMobile} to="/lcl" icon={Cuboid}>
              LCL Consolidation
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/air-freight"
              icon={Plane}
              badge="e-AWB"
            >
              Air Freight
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/road-freight"
              icon={Truck}
              badge="e-CMR"
            >
              Road Freight
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/drayage"
              icon={Truck}
              badge="GLEC"
            >
              Port Drayage
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/rail-freight"
              icon={TrainTrack}
              badge="TEN-T"
            >
              Rail Freight
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/bulk-operations"
              icon={Anchor}
              badge="IMSBC"
            >
              Bulk Operations
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/chartering-laytime"
              icon={Anchor}
              badge="BIMCO"
            >
              Chartering & Laytime
            </NavLink>
            <NavLink onClick={closeMobile} to="/warehouse" icon={Boxes}>
              Warehouse 3D
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/warehouse-terminal"
              icon={Barcode}
              badge="Laser"
            >
              WMS Rugged Terminal
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/port-congestion"
              icon={Compass}
              badge="AIS"
            >
              Port & AIS Radar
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
          Regulated Cargo & Green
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
          Finance & Legal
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
            <NavLink onClick={closeMobile} to="/quotes" icon={BadgeDollarSign}>
              Rate Comparer
            </NavLink>
            <NavLink onClick={closeMobile} to="/pricing" icon={Activity}>
              Dynamic Pricing
            </NavLink>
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
            <NavLink
              onClick={closeMobile}
              to="/demurrage"
              icon={Clock}
              badge="D&D"
            >
              Demurrage Alerts
            </NavLink>
            <NavLink
              onClick={closeMobile}
              to="/profitability"
              icon={Activity}
              badge="P&L"
            >
              Profitability
            </NavLink>
          </>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest px-2.5 mb-1">
          Directory & Standards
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
        {isAdminOrFF && (
          <>
            <NavLink
              onClick={closeMobile}
              to="/edi"
              icon={ArrowLeftRight}
              badge="EDI"
            >
              B2B EDI Hub
            </NavLink>
            <NavLink onClick={closeMobile} to="/workflows" icon={Settings}>
              Workflows Modeler
            </NavLink>
            <NavLink onClick={closeMobile} to="/tasks" icon={ListTodo}>
              Tasklist
            </NavLink>
          </>
        )}
        <NavLink onClick={closeMobile} to="/wiki" icon={BookOpen}>
          Knowledge Wiki
        </NavLink>
        <NavLink onClick={closeMobile} to="/portal" icon={Users}>
          Customer Portal
        </NavLink>
        <NavLink onClick={closeMobile} to="/portal/vendor" icon={Building2}>
          Vendor Portal
        </NavLink>
      </div>
    </div>
  );
};
