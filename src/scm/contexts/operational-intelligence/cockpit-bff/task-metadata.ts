/**
 * @file task-metadata.ts
 * @description Transport-mode task remapping and task action metadata for cockpit work items.
 * Part of operations-cockpit-bff.context.ts, which re-exports this module's public API.
 */

import {
  resolveStandardWorkflowDefinitionKey,
  resolveTransportModeFamily,
} from "../../../kernel/transport-mode.js";
import type { TaskActionMetadata } from "./types.js";

// ============================================================================
// TASK METADATA HELPER
// ============================================================================

/**
 * Legacy rows created before the mode-aware workflow catalog may carry Ocean
 * task types (SOLAS VGM / B/L) on Air or Ground shipments. Remap them to the
 * mode-appropriate equivalents so SOLAS VGM is never presented outside Ocean.
 */
export function remapTaskTypeForMode(
  taskTypeCode: string,
  serviceType?: string | null,
): string {
  const family = resolveTransportModeFamily(serviceType);
  if (family === "AIR") {
    if (taskTypeCode === "VERIFY_VGM_CUTOFF")
      return "VERIFY_AWB_SECURITY_WEIGHT";
    if (taskTypeCode === "ISSUE_BILL_OF_LADING") return "ISSUE_AIR_WAYBILL";
  } else if (family === "ROAD") {
    if (taskTypeCode === "VERIFY_VGM_CUTOFF")
      return "VERIFY_VEHICLE_AXLE_WEIGHT";
    if (taskTypeCode === "ISSUE_BILL_OF_LADING") return "ISSUE_ECMR_WAYBILL";
  }
  return taskTypeCode;
}

/** Remaps a legacy Ocean workflow definition key for non-ocean shipments. */
export function remapWorkflowDefinitionKeyForMode(
  definitionKey: string,
  serviceType?: string | null,
): string {
  if (definitionKey !== "OCEAN_EXPORT_STANDARD") return definitionKey;
  return resolveStandardWorkflowDefinitionKey(serviceType);
}

export function resolveTaskMetadata(
  rawTaskTypeCode: string,
  serviceType?: string | null,
): {
  title: string;
  description: string;
  primaryAction: TaskActionMetadata;
} {
  const taskTypeCode = remapTaskTypeForMode(rawTaskTypeCode, serviceType);
  switch (taskTypeCode) {
    case "VERIFY_AWB_SECURITY_WEIGHT":
      return {
        title: "Verify Chargeable Weight & Security Screening",
        description:
          "Confirm IATA chargeable weight (actual vs. volumetric 1:6000) and Known Consignor / SPX security screening before airline lodge-in cut-off.",
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Verify Weight & Screening",
          inputFields: [
            {
              name: "chargeableWeightKg",
              label: "Chargeable Weight (kg)",
              type: "number",
              required: true,
            },
          ],
        },
      };
    case "ISSUE_AIR_WAYBILL":
      return {
        title: "Issue Air Waybill (MAWB/HAWB)",
        description:
          "Draft, approve and transmit the IATA e-AWB (FWB/FHL) for the master and house air waybills.",
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Issue Air Waybill",
          inputFields: [
            {
              name: "awbNumber",
              label: "MAWB Number",
              type: "string",
              required: true,
            },
          ],
        },
      };
    case "VERIFY_VEHICLE_AXLE_WEIGHT":
      return {
        title: "Verify Gross Vehicle & Axle Weight",
        description:
          "Confirm gross vehicle weight and per-axle load are within legal limits and the loading plan is secured before departure.",
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Verify Vehicle Weight",
          inputFields: [
            {
              name: "grossVehicleWeightKg",
              label: "Gross Vehicle Weight (kg)",
              type: "number",
              required: true,
            },
          ],
        },
      };
    case "ISSUE_ECMR_WAYBILL":
      return {
        title: "Issue e-CMR Consignment Note",
        description:
          "Issue the electronic CMR consignment note signed by shipper, haulier and consignee.",
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Issue e-CMR",
          inputFields: [
            {
              name: "cmrNumber",
              label: "e-CMR Number",
              type: "string",
              required: true,
            },
          ],
        },
      };
    case "CONFIRM_CARRIER_BOOKING":
      return {
        title: "Confirm Carrier Booking",
        description:
          "Verify space allocation and confirm booking number with maritime or air carrier.",
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Confirm Carrier Booking",
          inputFields: [
            {
              name: "bookingRef",
              label: "Carrier Booking Reference",
              type: "string",
              required: true,
            },
          ],
        },
      };
    case "VERIFY_VGM_CUTOFF":
      return {
        title: "Verify VGM & Weight Cutoff",
        description:
          "Submit and verify SOLAS Verified Gross Mass (VGM) before terminal cutoff time.",
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Verify VGM & Cutoff",
          inputFields: [
            {
              name: "vgmWeightKg",
              label: "Verified Gross Mass (kg)",
              type: "number",
              required: true,
            },
          ],
        },
      };
    case "ISSUE_BILL_OF_LADING":
      return {
        title: "Issue House Bill of Lading (HBL)",
        description:
          "Draft, approve and issue final Bill of Lading documentation to the shipper.",
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Issue Bill of Lading (HBL)",
          inputFields: [
            {
              name: "blNumber",
              label: "HBL Number",
              type: "string",
              required: true,
            },
          ],
        },
      };
    case "CUSTOMS_DOCUMENT_PREP":
      return {
        title: "Prepare Customs Documentation",
        description:
          "Compile invoice, packing list, and certificates for export declaration.",
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Submit Customs Docs",
          inputFields: [
            {
              name: "duaRef",
              label: "DUA Export Reference",
              type: "string",
              required: true,
            },
          ],
        },
      };
    default:
      return {
        title: taskTypeCode
          .replace(/_/g, " ")
          .toLowerCase()
          .replace(/\b\w/g, (c) => c.toUpperCase()),
        description: `Execute operational action for task ${taskTypeCode}.`,
        primaryAction: {
          command: "COMPLETE_TASK",
          actionLabel: "Complete Task",
          inputFields: [
            {
              name: "notes",
              label: "Resolution Notes",
              type: "string",
              required: false,
            },
          ],
        },
      };
  }
}
