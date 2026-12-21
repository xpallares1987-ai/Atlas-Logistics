import fs from "node:fs";
import dotenv from "dotenv";

// Load environment-specific configs ONCE at startup, with local fallback
const isProduction = process.env.NODE_ENV === "production";
if (isProduction && fs.existsSync(".env.production")) {
  dotenv.config({ path: ".env.production", override: false });
}
if (!isProduction && fs.existsSync(".env.development.local")) {
  dotenv.config({ path: ".env.development.local", override: false });
}
if (fs.existsSync(".env.local")) {
  dotenv.config({ path: ".env.local", override: false });
}
if (fs.existsSync(".env")) {
  dotenv.config({ path: ".env", override: false });
}
if (isProduction && process.env.ENFORCE_HTTPS === undefined) {
  process.env.ENFORCE_HTTPS = "false";
}

import app from "./app.js";
import { db, databaseUrl } from "./db/index.js";
import { runMigrations } from "./db/migrate.js";
import { createAdmin } from "./admin/admin.service.js";
import { ensureFilesForShipments } from "./modules/shipment-files/file-backfill.service.js";
import { loadSecrets } from "./config/secrets.js";
import { logger } from "./config/logger.js";
import { connectRedis } from "./config/redis.js";
import { bootstrapOperationalSubscribers } from "./scm/kernel/bootstrap-subscribers.js";
import { outboxRelayScheduler } from "./scm/kernel/outbox-relay-scheduler.js";

function resolvePort(): number {
  for (const candidate of [
    process.env.PORT,
    process.env.BACKEND_PORT,
    process.env.API_PORT,
  ]) {
    const parsed = candidate ? Number.parseInt(candidate, 10) : Number.NaN;
    if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
      return parsed;
    }
  }
  return 3001;
}

const PORT = resolvePort();

/**
 * Validate required environment variables at startup.
 */
function validateEnvironment() {
  const required =
    process.env.NODE_ENV === "production"
      ? ["JWT_SECRET", "COOKIE_SECRET", "ATLAS_ORIGIN_SECRET"]
      : ["JWT_SECRET", "COOKIE_SECRET"];
  const missing = required.filter((key) => !(process.env[key] || "").trim());

  if (missing.length > 0) {
    logger.error(
      { missing },
      "FATAL: Required environment variables are missing",
    );
    process.exit(1);
  }

  // Warn if using weak secrets in production
  if (process.env.NODE_ENV === "production") {
    const weakSecrets = required.filter(
      (key) => (process.env[key] || "").length < 32,
    );
    if (weakSecrets.length > 0) {
      logger.warn(
        { weakSecrets },
        "WARNING: Production secrets are too short (< 32 chars). Security may be compromised.",
      );
    }
  }
}

async function bootstrap() {
  logger.info(
    `Starting Atlas Logistics Backend (Mode: ${process.env.NODE_ENV || "development"})...`,
  );

  // Load any mounted/external secrets BEFORE validating required variables
  await loadSecrets(process.env.GOOGLE_CLOUD_PROJECT);

  // Validate critical environment variables
  validateEnvironment();

  if (db) {
    logger.info(`Database connection initialized: ${databaseUrl}`);
    try {
      await runMigrations();
      logger.info("Database migrations completed successfully");
      try {
        await createAdmin();
      } catch (adminErr) {
        logger.warn(
          { err: adminErr },
          "Admin user creation warning (non-critical):",
        );
      }
      try {
        const { created, failed } = await ensureFilesForShipments();
        logger.info({ created, failed }, "Shipment file backfill completed");
        if (failed > 0) {
          logger.warn(
            { failed },
            "Shipment file backfill had failures (non-critical)",
          );
        }
      } catch (fileErr) {
        logger.warn(
          { err: fileErr },
          "Shipment file backfill warning (non-critical):",
        );
      }
    } catch (migErr) {
      logger.error(
        { err: migErr },
        "FATAL: Database migration failed. Schema is incomplete.",
      );
      process.exit(1);
    }
  }

  await connectRedis();

  // Bootstrap unified SCM + SSE outbox subscribers and in-process relay scheduler (ADR 0082)
  bootstrapOperationalSubscribers();
  if (process.env.ATLAS_DISABLE_OUTBOX_RELAY !== "true") {
    outboxRelayScheduler.start();
    app.addHook("onClose", async () => {
      await outboxRelayScheduler.stop();
    });
  }

  try {
    await app.listen({ port: PORT, host: "0.0.0.0" });
    logger.info(`API Server running on http://0.0.0.0:${PORT}`);
    logger.info("Backend is running and listening for Camunda jobs.");

    const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];
    for (const signal of signals) {
      process.once(signal, async () => {
        logger.info(`Received ${signal}, shutting down gracefully...`);
        try {
          await app.close();
        } catch (err) {
          logger.error({ err }, "Error closing Fastify app");
        }
        process.exit(0);
      });
    }
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

bootstrap().catch((err) => {
  logger.error({ err }, "Error during bootstrap:");
  process.exit(1);
});
