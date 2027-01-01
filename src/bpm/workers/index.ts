/**
 * Atlas Logistics — Zeebe Worker Registry.
 *
 * Central registration point for all BPM workers.
 * Import this module and call `registerAllWorkers()` during bootstrap.
 */

import { logger } from "../../config/logger.js";
// ── Phase 1: Rate workers ────────────────────────────────────────────
import { fetchRatesWorker } from "./rates/fetch-rates.worker.js";
import { compareRatesWorker } from "./rates/compare-rates.worker.js";

// ── Phase 1: Booking workers ─────────────────────────────────────────
import { validateBookingWorker } from "./booking/validate-booking.worker.js";
import { confirmBookingWorker } from "./booking/confirm-booking.worker.js";
import { notifyPartiesWorker } from "./booking/notify-parties.worker.js";

// ── Phase 1: Customs workers ─────────────────────────────────────────
import { validateHsCodeWorker } from "./customs/validate-hs-code.worker.js";
import { submitDeclarationWorker } from "./customs/submit-declaration.worker.js";
import { checkRestrictionsWorker } from "./customs/check-restrictions.worker.js";

// ── Phase 1: Document workers ────────────────────────────────────────
import { generateHblWorker } from "./docs/generate-hbl.worker.js";
import { generateMblWorker } from "./docs/generate-mbl.worker.js";
import { generateManifestWorker } from "./docs/generate-manifest.worker.js";

// ── Phase 2: Tracking workers ────────────────────────────────────────
import { updateStatusWorker } from "./tracking/update-status.worker.js";
import { checkAisWorker } from "./tracking/check-ais.worker.js";

// ── Phase 2: Finance workers ─────────────────────────────────────────
import { generateARWorker } from "./finance/generate-ar.worker.js";
import { reconcileCostsWorker } from "./finance/reconcile-costs.worker.js";
import { emailInvoiceWorker } from "./finance/email-invoice.worker.js";
import { collectCostsWorker } from "./finance/collect-costs.worker.js";
import { calculatePnLWorker } from "./finance/calculate-pnl.worker.js";
import { matchAPWorker } from "./finance/match-ap.worker.js";
import { approveAPWorker } from "./finance/approve-ap.worker.js";
import { updateRecordsWorker } from "./finance/update-records.worker.js";
import { flagReviewWorker } from "./finance/flag-review.worker.js";
import { paymentReminderWorker } from "./finance/payment-reminder.worker.js";

// ── Phase 2: Warehouse workers ───────────────────────────────────────
import { receiveCargoWorker } from "./warehouse/receive-cargo.worker.js";
import { optimizeLoadingWorker } from "./warehouse/optimize-loading.worker.js";
import { sealContainerWorker } from "./warehouse/seal-container.worker.js";

// ── Claims workers ──────────────────────────────────────────────────
import { fileInsuranceClaimWorker } from "./claims/file-insurance-claim.worker.js";

// ── Internal Connectors ─────────────────────────────────────────────
import { slackWorker } from "./slack.worker.js";
import { emailWorker } from "./email.worker.js";

interface RegisterableWorker {
  readonly taskType: string;
  register(): void;
}

/** All registered workers */
const workers: RegisterableWorker[] = [
  // Phase 1 — Rates
  fetchRatesWorker,
  compareRatesWorker,
  // Phase 1 — Booking
  validateBookingWorker,
  confirmBookingWorker,
  notifyPartiesWorker,
  // Phase 1 — Customs
  validateHsCodeWorker,
  submitDeclarationWorker,
  checkRestrictionsWorker,
  // Phase 1 — Documents
  generateHblWorker,
  generateMblWorker,
  generateManifestWorker,
  // Phase 2 — Tracking
  updateStatusWorker,
  checkAisWorker,
  // Phase 2 — Finance
  generateARWorker,
  reconcileCostsWorker,
  emailInvoiceWorker,
  collectCostsWorker,
  calculatePnLWorker,
  matchAPWorker,
  approveAPWorker,
  updateRecordsWorker,
  flagReviewWorker,
  paymentReminderWorker,
  // Phase 2 — Warehouse
  receiveCargoWorker,
  optimizeLoadingWorker,
  sealContainerWorker,
  // Claims
  fileInsuranceClaimWorker,
  // Internal Connectors
  slackWorker,
  emailWorker,
];

export interface WorkerRegistrationSummary {
  registeredCount: number;
  taskTypes: string[];
}

/**
 * Register all Zeebe workers with the cluster.
 * Throws if one or more worker registrations fail instead of silently succeeding.
 */
export function registerAllWorkers(): WorkerRegistrationSummary {
  logger.info(
    { workerCount: workers.length },
    "[WorkerRegistry] Registering Zeebe workers",
  );

  const taskTypes: string[] = [];
  const failed: Array<{ taskType: string; error: unknown }> = [];

  for (const worker of workers) {
    try {
      worker.register();
      taskTypes.push(worker.taskType);
    } catch (error) {
      logger.error(
        { taskType: worker.taskType, err: error },
        "[WorkerRegistry] Failed to register worker",
      );
      failed.push({ taskType: worker.taskType, error });
    }
  }

  if (failed.length > 0) {
    const failedTypes = failed.map((item) => item.taskType).join(", ");
    throw new Error(
      `Failed to register ${failed.length}/${workers.length} worker(s): ${failedTypes}`,
    );
  }

  logger.info(
    { registeredCount: taskTypes.length },
    "[WorkerRegistry] All workers registered successfully",
  );
  return { registeredCount: taskTypes.length, taskTypes };
}

export { workers };
