/**
 * @file redis-url.test.ts
 * @description Unit tests verifying REDIS_URL parsing for credentials, database index, and TLS (rediss://).
 * @module @atlas/api/config/__tests__/redis-url
 * @see {@link src/config/redis.ts}
 */

import { describe, expect, it } from "vitest";
import { parseRedisConnectionOptions } from "../redis.js";

describe("parseRedisConnectionOptions", () => {
  it("falls back to REDIS_HOST and REDIS_PORT defaults when REDIS_URL is unset", () => {
    const cfg = parseRedisConnectionOptions({});
    expect(cfg).toEqual({ host: "127.0.0.1", port: 6379 });
  });

  it("extracts host, port, URL-decoded ACL credentials, db index, and TLS from rediss:// URL", () => {
    const cfg = parseRedisConnectionOptions({
      REDIS_URL:
        "rediss://atlas_svc:p%40ss%21word@cache.internal.example:6380/3",
    });
    expect(cfg).toEqual({
      host: "cache.internal.example",
      port: 6380,
      username: "atlas_svc",
      password: "p@ss!word",
      db: 3,
      tls: {},
    });
  });

  it("extracts password-only redis:// URL without setting username or tls", () => {
    const cfg = parseRedisConnectionOptions({
      REDIS_URL: "redis://:redisSecret123@redis:6379",
    });
    expect(cfg).toEqual({
      host: "redis",
      port: 6379,
      password: "redisSecret123",
    });
    expect(cfg.username).toBeUndefined();
    expect(cfg.tls).toBeUndefined();
  });

  it("retains REDIS_HOST and REDIS_PORT fallback when REDIS_URL is malformed", () => {
    const cfg = parseRedisConnectionOptions({
      REDIS_URL: "not-a-valid-url",
      REDIS_HOST: "10.0.0.5",
      REDIS_PORT: "6381",
    });
    expect(cfg).toEqual({ host: "10.0.0.5", port: 6381 });
  });
});
