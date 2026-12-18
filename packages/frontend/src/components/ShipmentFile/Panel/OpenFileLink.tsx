/**
 * @file OpenFileLink.tsx
 * @description Link from a shipment workspace to its shipment file; renders nothing when the shipment has no file (404).
 * @module @atlas/frontend/components/ShipmentFile/Panel/OpenFileLink
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { FolderOpen } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { useShipmentFileByShipment } from "../hooks/index";

export interface OpenFileLinkProps {
  shipmentId: string | undefined;
}

export function OpenFileLink({ shipmentId }: OpenFileLinkProps) {
  const { t } = useTranslation();
  const { data } = useShipmentFileByShipment(shipmentId);
  if (!data) return null;
  return (
    <Link
      to={`/files/${encodeURIComponent(data.file.id)}`}
      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 px-3 py-1.5 text-xs font-bold text-indigo-300 hover:bg-indigo-500/20"
    >
      <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
      {t("shipmentFile.openFile")} · {data.file.fileNumber}
    </Link>
  );
}
