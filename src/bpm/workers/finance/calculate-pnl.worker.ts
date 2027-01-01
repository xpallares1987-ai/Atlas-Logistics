import { AtlasWorker, AtlasWorkerJob } from "../../utils/worker-base.js";
import { logger } from "../../../config/logger.js";

interface CalculatePnLInput {
  shipmentId: string;
  expectedCost: number;
}

interface CalculatePnLOutput {
  estimatedRevenue: number;
  estimatedProfit: number;
  profitable: boolean;
}

/**
 * Calculates Profit & Loss estimates.
 */
class CalculatePnLWorker extends AtlasWorker<
  CalculatePnLInput,
  CalculatePnLOutput
> {
  readonly taskType = "atlas.invoice.calculate-pnl";

  async execute(
    job: AtlasWorkerJob<CalculatePnLInput>,
  ): Promise<CalculatePnLOutput> {
    const { shipmentId, expectedCost = 1000 } = job.variables;

    logger.info(
      `[CalculatePnLWorker] Calculating P&L for shipment ${shipmentId}...`,
    );

    // Mocking Revenue
    const estimatedRevenue = expectedCost * 1.3; // 30% margin
    const estimatedProfit = estimatedRevenue - expectedCost;
    const profitable = estimatedProfit > 0;

    logger.info(
      `[CalculatePnLWorker] P&L result: Revenue=$${estimatedRevenue.toFixed(2)}, Profit=$${estimatedProfit.toFixed(2)}, Profitable=${profitable}`,
    );

    return {
      estimatedRevenue,
      estimatedProfit,
      profitable,
    };
  }
}

export const calculatePnLWorker = new CalculatePnLWorker();
