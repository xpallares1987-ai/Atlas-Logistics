import { logger } from "../../config/logger.js";
import { registerWorker } from "../workflow-engine.service.js";
import { AtlasWorker, AtlasWorkerJob } from "../utils/worker-base.js";

interface RateComparerInput {
  origin?: string;
  destination?: string;
}

interface MockRateEntry {
  id: string;
  carrier: { name: string };
  totalCost: number;
  baseFreightCost: number;
  currency: string;
  origin?: string;
  destination?: string;
  surcharges: unknown[];
}

interface RateComparerOutput {
  rates: MockRateEntry[];
  status: string;
}

class RateComparerWorker extends AtlasWorker<
  RateComparerInput,
  RateComparerOutput
> {
  taskType = "fetch-rates-task";

  async execute(
    job: AtlasWorkerJob<RateComparerInput>,
  ): Promise<RateComparerOutput> {
    logger.info({ jobKey: job.key }, "[Worker: fetch-rates-task] Received job");

    const mockRates = [
      {
        id: "cam-1",
        carrier: { name: "Maersk" },
        totalCost: 1200,
        baseFreightCost: 1000,
        currency: "USD",
        origin: job.variables.origin,
        destination: job.variables.destination,
        surcharges: [],
      },
      {
        id: "cam-2",
        carrier: { name: "MSC" },
        totalCost: 1150,
        baseFreightCost: 950,
        currency: "USD",
        origin: job.variables.origin,
        destination: job.variables.destination,
        surcharges: [],
      },
      {
        id: "cam-3",
        carrier: { name: "Hapag-Lloyd" },
        totalCost: 1250,
        baseFreightCost: 1050,
        currency: "USD",
        origin: job.variables.origin,
        destination: job.variables.destination,
        surcharges: [],
      },
    ];

    logger.info(
      { rateCount: mockRates.length },
      "[Worker: fetch-rates-task] Found rates. Completing job",
    );

    return {
      rates: mockRates,
      status: "SUCCESS",
    };
  }
}

export function startRateComparerWorker() {
  logger.info("Starting Rate Comparer Worker");
  registerWorker(new RateComparerWorker());
}
