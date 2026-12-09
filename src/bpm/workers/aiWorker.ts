/**
 * @file aiWorker.ts
 * @description BullMQ consumer of the "ai-tasks" queue fed by POST /api/ai/compliance tasks:
 * runs the prompt and stores the result on the pending AI review. Started by the worker node.
 * @module @atlas/api/bpm/workers/aiWorker
 */

import { Worker, Job } from "bullmq";
import { processAiTask } from "../../services/gemini.service.js";
import { db } from "../../db/index.js";
import { pendingAiReviews } from "../../db/schema/index.js";
import { eq } from "drizzle-orm";
import { redis, USE_MOCK } from "../../config/redis.js";
import { logger } from "../../config/logger.js";

let aiTaskWorker: Worker | null = null;

/**
 * Starts the "ai-tasks" consumer once. Before this existed the queue had a
 * producer but no consumer, so queued reviews stayed PENDING forever.
 *
 * ioredis-mock cannot run BullMQ's Lua scripts (no cmsgpack), so the worker
 * runs only against a real Redis, whatever NODE_ENV is.
 */
export function startAiTaskWorker(): Worker | null {
  if (aiTaskWorker || USE_MOCK) return aiTaskWorker;

  aiTaskWorker = new Worker(
    "ai-tasks",
    async (job: Job) => {
      const { reviewId, prompt } = job.data as {
        reviewId: string;
        prompt: string;
      };
      try {
        const result = await processAiTask(prompt);
        await db
          .update(pendingAiReviews)
          .set({ status: "COMPLETED", result })
          .where(eq(pendingAiReviews.id, reviewId));
        return { success: true, result };
      } catch (error) {
        await db
          .update(pendingAiReviews)
          .set({ status: "FAILED" })
          .where(eq(pendingAiReviews.id, reviewId));
        throw error;
      }
    },
    { connection: redis },
  );

  aiTaskWorker.on("failed", (job, err) => {
    logger.error({ err, jobId: job?.id }, "AI task failed");
  });

  return aiTaskWorker;
}
