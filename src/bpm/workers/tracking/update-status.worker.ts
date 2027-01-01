import { assertFeedStatusChange } from "../../../lib/shipment-status.js";
import { AtlasWorker, AtlasWorkerJob } from "../../utils/worker-base.js";
import { shipments } from "../../../db/schema/index.js";
import { eq } from "drizzle-orm";
import { logger } from "../../../config/logger.js";

interface UpdateStatusInput {
  shipmentId: string;
  referenceNumber: string;
  status: string;
  milestone: string;
  location?: string;
  vessel?: string;
}

interface UpdateStatusOutput {
  statusUpdated: boolean;
  previousStatus: string;
  newStatus: string;
  updatedAt: string;
}

/**
 * Updates shipment tracking status in the database.
 */
class UpdateStatusWorker extends AtlasWorker<
  UpdateStatusInput,
  UpdateStatusOutput
> {
  readonly taskType = "atlas.tracking.update-status";

  async execute(
    job: AtlasWorkerJob<UpdateStatusInput>,
  ): Promise<UpdateStatusOutput> {
    const { shipmentId, referenceNumber, status, milestone } = job.variables;

    logger.info(`[UpdateStatus] ${referenceNumber}: ${milestone} → ${status}`);

    // Get current status
    const [current] = await this.db
      .select({ status: shipments.status })
      .from(shipments)
      .where(eq(shipments.id, shipmentId))
      .limit(1);

    const previousStatus = current?.status || "UNKNOWN";
    // Throws on an unknown status or an attempt to reopen a finished shipment.
    const nextStatus = assertFeedStatusChange(current?.status, status);

    // Update status
    await this.db
      .update(shipments)
      .set({
        status: nextStatus,
        updatedAt: new Date(),
      })
      .where(eq(shipments.id, shipmentId));

    return {
      statusUpdated: true,
      previousStatus,
      newStatus: nextStatus,
      updatedAt: new Date().toISOString(),
    };
  }
}

export const updateStatusWorker = new UpdateStatusWorker();
