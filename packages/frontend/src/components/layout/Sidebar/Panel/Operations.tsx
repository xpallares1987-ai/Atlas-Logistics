/**
 * @file Operations.tsx
 * @description Operations persona navigation: mission control, execution, transport modes and warehouse links.
 * @module @atlas/frontend/components/layout/Sidebar/Panel/Operations
 * @see ../../Sidebar.tsx
 */

import { useTranslation } from "react-i18next";
import {
  LayoutDashboard,
  Globe2,
  Package,
  Cuboid,
  ListTodo,
  FileText,
  Boxes,
  Calendar,
  Book,
  BookOpen,
  ShieldAlert,
  Plane,
  Truck,
  TrainTrack,
  Building2,
  Anchor,
  Zap,
  Radio,
  Compass,
  Database,
  ClipboardList,
  Barcode,
  FolderOpen,
  Layers,
} from "lucide-react";
import { NavLink } from "../../../NavLink";
import type { PersonaPanelProps } from "../types";

export const OperationsPanel = ({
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
            <NavLink onClick={closeMobile} to="/files" icon={FolderOpen}>
              {t("sidebar.files")}
            </NavLink>
            <NavLink onClick={closeMobile} to="/consolidations" icon={Layers}>
              {t("sidebar.consolidations")}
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
          Freight & Multimodal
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
            <NavLink onClick={closeMobile} to="/tasks" icon={ListTodo}>
              Tasklist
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
        <NavLink onClick={closeMobile} to="/wiki" icon={BookOpen}>
          Knowledge Wiki
        </NavLink>
      </div>
    </div>
  );
};
