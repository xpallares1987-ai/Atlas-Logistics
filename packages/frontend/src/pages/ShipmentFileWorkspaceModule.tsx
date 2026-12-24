/**
 * @file ShipmentFileWorkspaceModule.tsx
 * @description Workspace for one role-aware door-to-door shipment file: header, phase strip, segment milestones, transport legs, transport documents, banners and modals.
 * @module @atlas/frontend/pages
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router-dom";
import {
  MissingIncoterm,
  MissingPurchaseIncoterm,
  PrincipalUnset,
  Documents,
  Header,
  Legs,
  Links,
  PhaseStrip,
  SegmentMilestones,
  ReportMilestone,
  RoleChange,
  useCancelFile,
  useShipmentFile,
  groupMilestonesBySegment,
  isProviderRole,
} from "../components/ShipmentFile/index";
import type {
  FileMilestone,
  SegmentCode,
} from "../components/ShipmentFile/index";
import { useUiFeedbackStore } from "../store/useUiFeedbackStore";

export default function ShipmentFileWorkspaceModule() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const { data, isLoading, error } = useShipmentFile(id);
  const cancel = useCancelFile(id ?? "");
  const pushToast = useUiFeedbackStore((s) => s.pushToast);
  const openConfirm = useUiFeedbackStore((s) => s.openConfirm);
  const [selected, setSelected] = useState<SegmentCode | null>(null);
  const [roleOpen, setRoleOpen] = useState(false);
  const [reporting, setReporting] = useState<FileMilestone | null>(null);

  const byPhase = useMemo(
    () => groupMilestonesBySegment(data?.milestones ?? []),
    [data?.milestones],
  );

  if (isLoading) {
    return (
      <p className="p-8 text-sm text-slate-400">{t("shipmentFile.loading")}</p>
    );
  }
  if (error || !data) {
    return (
      <div className="space-y-3 p-8 text-sm text-slate-400">
        <p>{error?.message || t("shipmentFile.notFound")}</p>
        <Link to="/files" className="text-indigo-300 underline">
          {t("shipmentFile.title")}
        </Link>
      </div>
    );
  }

  const { file, segments } = data;
  const activeCode = selected ?? segments[0]?.segmentCode ?? null;
  const activeSegment = segments.find((s) => s.segmentCode === activeCode);

  const handleCancel = async () => {
    const accepted = await openConfirm({
      title: t("shipmentFile.cancel"),
      message: t("shipmentFile.confirmCancel"),
      tone: "danger",
    });
    if (!accepted) return;
    cancel.mutate(undefined, {
      onError: (err) =>
        pushToast(err.message || t("shipmentFile.error"), "error"),
    });
  };

  return (
    <div className="min-h-screen space-y-4 bg-slate-950 p-6 text-slate-100">
      <Link to="/files" className="text-xs text-indigo-300 underline">
        ← {t("shipmentFile.title")}
      </Link>
      <Header
        file={file}
        modeDerived={data.legs.length > 0}
        onChangeRole={() => setRoleOpen(true)}
        onCancel={() => void handleCancel()}
        cancelling={cancel.isPending}
      />
      {file.incotermRule === null && (
        <MissingIncoterm onSetIncoterm={() => setRoleOpen(true)} />
      )}
      {file.userRole === "TRADER" && file.purchaseIncotermRule === null && (
        <MissingPurchaseIncoterm onSetIncoterm={() => setRoleOpen(true)} />
      )}
      {isProviderRole(file.userRole) && file.actingFor === null && (
        <PrincipalUnset onChangeRole={() => setRoleOpen(true)} />
      )}
      <PhaseStrip
        segments={segments}
        riskTransferPoint={data.riskTransferPoint}
        isCRule={data.isCRule}
        isTrader={file.userRole === "TRADER"}
        selected={activeCode}
        onSelect={setSelected}
      />
      {activeSegment && (
        <SegmentMilestones
          file={file}
          segment={activeSegment}
          milestones={byPhase.get(activeSegment.id) ?? []}
          onReport={setReporting}
        />
      )}
      <Legs aggregate={data} onReport={setReporting} />
      <Documents aggregate={data} />
      <Links fileId={file.id} links={data.links} />
      {roleOpen && (
        <RoleChange file={file} onClose={() => setRoleOpen(false)} />
      )}
      {reporting && (
        <ReportMilestone
          fileId={file.id}
          milestone={reporting}
          onClose={() => setReporting(null)}
        />
      )}
    </div>
  );
}
