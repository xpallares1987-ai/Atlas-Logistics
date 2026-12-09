/**
 * @file redis.ts
 * @description Redis client configuration, resilient connection lifecycle, and in-memory mock fallback.
 * @module @atlas/api/config/redis
 * @see {@link docs/adr/0019-centralized-correlation-and-distributed-tracing.md}
 */

import { Redis } from "ioredis";
import { logger } from "./logger.js";

export interface ParsedRedisConnectionConfig {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls?: Record<string, never>;
}

/**
 * Parses Redis connection parameters from environment variables, preserving
 * credentials (`username`/`password`), database index, and TLS (`rediss://`)
 * declared in `REDIS_URL`.
 */
export function parseRedisConnectionOptions(
  env: NodeJS.ProcessEnv = process.env,
): ParsedRedisConnectionConfig {
  const defaultPort = env.REDIS_PORT
    ? Number.parseInt(env.REDIS_PORT, 10)
    : 6379;
  const config: ParsedRedisConnectionConfig = {
    host: env.REDIS_HOST || "127.0.0.1",
    port: Number.isFinite(defaultPort) && defaultPort > 0 ? defaultPort : 6379,
  };

  if (!env.REDIS_URL) {
    return config;
  }

  try {
    const parsed = new URL(env.REDIS_URL);
    if (parsed.hostname) {
      config.host = parsed.hostname;
    }
    if (parsed.port) {
      const parsedPort = Number.parseInt(parsed.port, 10);
      if (Number.isFinite(parsedPort) && parsedPort > 0) {
        config.port = parsedPort;
      }
    }
    if (parsed.username) {
      config.username = decodeURIComponent(parsed.username);
    }
    if (parsed.password) {
      config.password = decodeURIComponent(parsed.password);
    }
    const dbMatch = /^\/(\d+)$/.exec(parsed.pathname);
    if (dbMatch) {
      config.db = Number.parseInt(dbMatch[1], 10);
    }
    if (parsed.protocol === "rediss:") {
      config.tls = {};
    }
  } catch {
    // Ignore URL parse error and fallback to host/port
  }

  return config;
}

const redisConn = parseRedisConnectionOptions(process.env);
const REDIS_HOST = redisConn.host;
const REDIS_PORT = redisConn.port;

function buildRealRedisClient(): Redis {
  return new Redis({
    host: redisConn.host,
    port: redisConn.port,
    ...(redisConn.username !== undefined
      ? { username: redisConn.username }
      : {}),
    ...(redisConn.password !== undefined
      ? { password: redisConn.password }
      : {}),
    ...(redisConn.db !== undefined ? { db: redisConn.db } : {}),
    ...(redisConn.tls ? { tls: redisConn.tls } : {}),
    lazyConnect: true,
    maxRetriesPerRequest: null,
    // Retry strategy to support temporary network failures
    retryStrategy(times: number) {
      if (times > 3) {
        return null; // Stop retrying after 3 attempts
      }
      return Math.min(times * 50, 2000);
    },
  });
}

/**
 * Decides whether to use the in-memory Redis mock: only without a configured
 * remote/Docker endpoint, and never on its own in production (there the
 * queues would never be consumed and limits would be per-process).
 * USE_REDIS_MOCK=true|false forces either choice.
 */
export function shouldUseRedisMock(env: NodeJS.ProcessEnv): boolean {
  if (env.USE_REDIS_MOCK === "false") return false;
  if (env.USE_REDIS_MOCK === "true") return true;
  const hasRemote =
    (!!env.REDIS_HOST &&
      env.REDIS_HOST !== "localhost" &&
      env.REDIS_HOST !== "127.0.0.1") ||
    Boolean(env.REDIS_URL);
  return !hasRemote && env.NODE_ENV !== "production";
}

const isProductionRuntime = process.env.NODE_ENV === "production";
export const USE_MOCK = shouldUseRedisMock(process.env);

if (USE_MOCK && isProductionRuntime) {
  logger.warn(
    "USE_REDIS_MOCK=true in production: queues, rate limits and caches live only in this process",
  );
}

export let isRedisAvailable = false;

let redisClient: Redis;
let connectionPromise: Promise<void> | null = null;

type RedisConstructor = new () => Redis;

if (USE_MOCK) {
  try {
    const mod = (await import("ioredis-mock")) as unknown as
      { default?: RedisConstructor } | RedisConstructor;
    const RedisMock =
      typeof mod === "function"
        ? mod
        : mod.default || (mod as unknown as RedisConstructor);
    redisClient = new RedisMock();
  } catch (error) {
    logger.warn(
      { err: error },
      "ioredis-mock could not be loaded; falling back to standard Redis client.",
    );
    redisClient = buildRealRedisClient();
  }
} else {
  redisClient = buildRealRedisClient();
}

export const redis = redisClient;

redis.on("error", (error: unknown) => {
  logger.error({ err: error }, "Redis Connection Error");
});

export const connectRedis = async () => {
  // Prevent concurrent connection attempts (race condition fix)
  if (connectionPromise) {
    return connectionPromise;
  }

  connectionPromise = (async () => {
    try {
      if (USE_MOCK) {
        isRedisAvailable = true;
        logger.info(
          "Using Redis Mock (ioredis-mock) in memory. Local environment without Redis.",
        );
        return;
      }

      if (redis.status === "ready") {
        isRedisAvailable = true;
        logger.info(`Connected to Redis at ${REDIS_HOST}:${REDIS_PORT}`);
        return;
      }

      if (redis.status === "connecting" || redis.status === "connect") {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => {
            cleanup();
            reject(new Error("Redis connection timeout"));
          }, 5000);
          const onReady = () => {
            cleanup();
            resolve();
          };
          const onError = (err: unknown) => {
            cleanup();
            reject(err instanceof Error ? err : new Error(String(err)));
          };
          const cleanup = () => {
            clearTimeout(timeout);
            redis.off("ready", onReady);
            redis.off("error", onError);
          };
          redis.once("ready", onReady);
          redis.once("error", onError);
        });
        isRedisAvailable = true;
        logger.info(`Connected to Redis at ${REDIS_HOST}:${REDIS_PORT}`);
        return;
      }

      await redis.connect();
      isRedisAvailable = true;
      logger.info(`Connected to Redis at ${REDIS_HOST}:${REDIS_PORT}`);
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      if (
        errorMessage.includes("already connecting") ||
        errorMessage.includes("already connected")
      ) {
        isRedisAvailable = true;
        return;
      }

      isRedisAvailable = false;

      // In production, require Redis to be available
      if (process.env.NODE_ENV === "production") {
        logger.error(
          { err: error },
          "FATAL: Redis connection failed in production. Cannot start without Redis.",
        );
        throw new Error(
          `Redis connection failed in production: ${errorMessage}`,
        );
      }

      // In development, warn but continue with degraded functionality
      logger.warn(
        { err: error },
        "Redis is unavailable. System will function degraded (without caching and with in-memory job simulation).",
      );
    } finally {
      // Reset connection promise after first attempt completes
      connectionPromise = null;
    }
  })();

  return connectionPromise;
};
