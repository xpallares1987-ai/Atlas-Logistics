import { Queue, Worker, Job } from "bullmq";
import { redis, isRedisAvailable, USE_MOCK } from "../config/redis.js";
import { logger } from "../config/logger.js";

const QUEUE_NAME = "ocr-parsing";

export interface OcrJobData {
  documentUrl?: string;
  [key: string]: unknown;
}

export const ocrQueue = new Queue<OcrJobData>(QUEUE_NAME, {
  connection: redis,
});

export async function addOcrJob(jobName: string, data: OcrJobData) {
  if (isRedisAvailable) {
    return await ocrQueue.add(jobName, data);
  } else {
    logger.warn(
      `Redis is down. Using in-memory synchronous execution for OCR job: ${jobName}`,
    );
    // Simulate async processing
    setTimeout(() => {
      processOcrJob(data).catch((err) =>
        logger.error(err, "In-memory OCR processing failed"),
      );
    }, 100);
    return { id: `mem-${Date.now()}` };
  }
}

async function processOcrJob(data: OcrJobData) {
  logger.info(`Processing OCR for document: ${data.documentUrl || "Unknown"}`);
  // Simulate OCR processing time
  await new Promise((resolve) => setTimeout(resolve, 3000));
  logger.info(`OCR Processing complete for: ${data.documentUrl || "Unknown"}`);
  return { success: true, parsedText: "Extracted mock data", confidence: 0.95 };
}

export function startOcrWorker() {
  // A Worker cannot poll ioredis-mock (no cmsgpack in its Lua VM).
  if (!isRedisAvailable || USE_MOCK) {
    logger.warn(
      "Skipping BullMQ OCR Worker start because no real Redis is configured.",
    );
    return null;
  }

  const worker = new Worker(
    QUEUE_NAME,
    async (job: Job) => {
      return await processOcrJob(job.data);
    },
    { connection: redis },
  );

  worker.on("completed", (job) => {
    logger.info(`Job ${job.id} has completed!`);
  });

  worker.on("failed", (job, err) => {
    logger.error(`Job ${job?.id} has failed with ${err.message}`);
  });

  return worker;
}
