import { AtlasWorker, AtlasWorkerJob } from "../../utils/worker-base.js";
import { logger } from "../../../config/logger.js";

interface CollectCostsInput {
  shipmentId: string;
}

interface CollectCostsOutput {
  expectedCost: number;
}

/**
 * Collects all estimated costs for a shipment.
 */
class CollectCostsWorker extends AtlasWorker<
  CollectCostsInput,
  CollectCostsOutput
> {
  readonly taskType = "atlas.invoice.collect-costs";

  async execute(
    job: AtlasWorkerJob<CollectCostsInput>,
  ): Promise<CollectCostsOutput> {
    const { shipmentId } = job.variables;

    logger.info(
      `[CollectCostsWorker] Collecting costs for shipment ${shipmentId}...`,
    );

    // Mocking the cost collection
    const expectedCost = 1250.0; // Simulated aggregated cost

    logger.info(
      `[CollectCostsWorker] Total expected cost for shipment ${shipmentId} is $${expectedCost}.`,
    );

    return {
      expectedCost,
    };
  }
}

export const collectCostsWorker = new CollectCostsWorker();
