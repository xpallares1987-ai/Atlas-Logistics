import { Worker, Job } from "bullmq";
import { processAiTask } from "../../services/gemini.service.js";
import { db } from "../../db/index.js";
import { pendingAiReviews } from "../../db/schema/index.js";
import { eq } from "drizzle-orm";
import { redis, USE_MOCK } from "../../config/redis.js";

// ioredis-mock cannot run BullMQ's Lua scripts (no cmsgpack), so a Worker on
// the mock fails on every poll. Run it only against a real Redis, whatever
// NODE_ENV is: a production backend without REDIS_URL also uses the mock.
export const aiWorker = USE_MOCK
  ? null
  : new Worker(
      "ai-tasks",
      async (job: Job) => {
        const { reviewId, prompt } = job.data;
        console.log(`Processing AI Task for review ${reviewId}...`);

        try {
          const result = await processAiTask(prompt);

          // Actualizar en DB
          await db
            .update(pendingAiReviews)
            .set({ status: "COMPLETED", result })
            .where(eq(pendingAiReviews.id, reviewId));

          console.log(`AI Task ${reviewId} completed successfully.`);
          return { success: true, result };
        } catch (error) {
          console.error(`AI Task ${reviewId} failed:`, error);

          await db
            .update(pendingAiReviews)
            .set({ status: "FAILED" })
            .where(eq(pendingAiReviews.id, reviewId));

          throw error;
        }
      },
      { connection: redis },
    );

if (aiWorker) {
  aiWorker.on("failed", (job, err) => {
    console.error(`Job ${job?.id} failed with error`, err);
  });
}
