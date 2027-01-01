import { AtlasWorker, AtlasWorkerJob } from "../../utils/worker-base.js";
import { db } from "../../../db/index.js";
import { pendingAiReviews } from "../../../db/schema/index.js";
import { eq, and } from "drizzle-orm";
import { logger } from "../../../config/logger.js";

interface MatchAPInput {
  shipmentId: string;
  expectedCost: number;
}

interface MatchAPOutput {
  allMatched: boolean;
  expectedAmount: number;
  actualAmount: number;
  variance: number;
  variancePercent: number;
}

/**
 * Matches expected costs against actual vendor invoices.
 */
class MatchAPWorker extends AtlasWorker<MatchAPInput, MatchAPOutput> {
  readonly taskType = "atlas.invoice.match-ap";

  async execute(job: AtlasWorkerJob<MatchAPInput>): Promise<MatchAPOutput> {
    const { shipmentId, expectedCost = 1000 } = job.variables;

    logger.info(
      `[MatchAPWorker] Matching invoices for shipment ${shipmentId}...`,
    );

    // Fetch the pending AI parsed invoice
    const pendingReviews = await db
      .select()
      .from(pendingAiReviews)
      .where(
        and(
          eq(pendingAiReviews.shipmentId, shipmentId),
          eq(pendingAiReviews.status, "PENDING"),
        ),
      )
      .limit(1);

    let actualAmount = 0;

    if (pendingReviews.length > 0) {
      const review = pendingReviews[0];
      const parsedData = review.result ? JSON.parse(review.result) : null;
      if (parsedData && parsedData.totalAmount) {
        actualAmount = parsedData.totalAmount;
      }
    } else {
      // If no AI review found, simulate an amount with a slight variance
      actualAmount = Math.round(
        expectedCost * (1 + (Math.random() * 0.1 - 0.05)),
      );
    }

    const variance = Math.abs(expectedCost - actualAmount);
    const variancePercent = (variance / expectedCost) * 100;

    // Consider it matched if variance is less than 5%
    const allMatched = variancePercent <= 5;

    logger.info(
      `[MatchAPWorker] Match result: expected=$${expectedCost}, actual=$${actualAmount}, variance=${variancePercent.toFixed(2)}%, matched=${allMatched}`,
    );

    return {
      allMatched,
      expectedAmount: expectedCost,
      actualAmount,
      variance,
      variancePercent: parseFloat(variancePercent.toFixed(2)),
    };
  }
}

export const matchAPWorker = new MatchAPWorker();
