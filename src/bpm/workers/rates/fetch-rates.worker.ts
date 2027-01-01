import {
  AtlasWorker,
  AtlasWorkerJob,
  AtlasBpmnError,
} from "../../utils/worker-base.js";
import { NO_RATES_FOUND, CARRIER_TIMEOUT } from "../../utils/error-codes.js";
import { db } from "../../../db/index.js";
import { rates, lanes } from "../../../db/schema/index.js";
import { and, eq, gte } from "drizzle-orm";
import { logger } from "../../../config/logger.js";

interface FetchRatesInput {
  origin: string;
  destination: string;
  containerType?: string;
  carrier?: string;
}

interface CarrierRate {
  id: string;
  carrier: string;
  serviceLine: string;
  origin: string;
  destination: string;
  transitTime: number;
  baseOceanFreight: number;
  baf: number;
  pss: number;
  thc: number;
  totalCost: number;
  validTo: string;
  currency: string;
}

interface FetchRatesOutput {
  rates: CarrierRate[];
  rateCount: number;
  fetchedAt: string;
  status: string;
}

/**
 * Fetches carrier rates from the database and external APIs.
 * Currently pulls from the local rates table; carrier API integrations
 * can be plugged in via the abstract fetch methods below.
 */
class FetchRatesWorker extends AtlasWorker<FetchRatesInput, FetchRatesOutput> {
  readonly taskType = "atlas.rates.fetch";

  async execute(
    job: AtlasWorkerJob<FetchRatesInput>,
  ): Promise<FetchRatesOutput> {
    const { origin, destination, containerType } = job.variables;

    logger.info(
      `[FetchRates] Querying rates: ${origin} → ${destination} (${containerType || "ANY"})`,
    );

    try {
      // Query local rates database
      const today = new Date();
      const dbRates = await db
        .select()
        .from(rates)
        .leftJoin(lanes, eq(rates.laneId, lanes.id))
        .where(
          and(
            eq(lanes.originLocationId, origin),
            eq(lanes.destinationLocationId, destination),
            gte(rates.validTo, today),
          ),
        );

      if (!dbRates.length) {
        // No contracted rate for this lane: report it, never invent prices.
        return {
          rates: [],
          rateCount: 0,
          fetchedAt: new Date().toISOString(),
          status: "NO_RATES_FOUND",
        };
      }

      const carrierRates: CarrierRate[] = dbRates.map((row) => {
        const r = row.rates;
        const l = row.lanes;
        const baseRate = r.baseRate ?? 0;
        const baf = r.baf ?? 0;
        const pss = r.pss ?? 0;
        const thc = r.thc ?? 0;
        return {
          id: r.id,
          carrier: r.carrierId || "UNKNOWN",
          serviceLine: r.serviceLine || "",
          origin: l?.originLocationId || origin,
          destination: l?.destinationLocationId || destination,
          transitTime: r.transitDays ?? 0,
          baseOceanFreight: baseRate,
          baf,
          pss,
          thc,
          totalCost: baseRate + baf + pss + thc,
          validTo: String(r.validTo),
          currency: "USD",
        };
      });

      return {
        rates: carrierRates,
        rateCount: carrierRates.length,
        fetchedAt: new Date().toISOString(),
        status: "SUCCESS",
      };
    } catch (error) {
      throw new AtlasBpmnError(
        CARRIER_TIMEOUT,
        `Failed to fetch rates: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

export const fetchRatesWorker = new FetchRatesWorker();
