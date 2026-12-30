import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    fileParallelism: false,
    env: {
      COOKIE_SECRET: "test-cookie-secret-min-32-chars-long-for-vitest",
      JWT_SECRET: "test-jwt-secret-min-32-chars-long-for-vitest",
      NODE_ENV: "test",
      USE_REDIS_MOCK: "true",
      // Blank so a developer's .env.local secret (loaded by src/config/secrets.ts
      // with override:false) cannot make the origin-secret guard reject
      // in-process test requests that do not send X-Atlas-Origin-Secret.
      ATLAS_ORIGIN_SECRET: "",
    },
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/tests/e2e/**",
      "**/.worktrees/**",
      "**/.claude/**",
      "**/.{idea,git,cache,output,temp}/**",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "json-summary", "html"],
      // CI test shards each see only part of the suite, so they collect
      // coverage without judging it; the merge step enforces the thresholds.
      thresholds:
        process.env.VITEST_SHARD_COVERAGE === "1"
          ? undefined
          : {
              // First full-suite measurement in CI (2026-12-09): lines
              // 72.25, statements 71.63, functions 68.46, branches 58.35.
              // Functions and branches start at that floor; raise them as
              // coverage grows, never lower them.
              lines: 70,
              functions: 68,
              branches: 58,
              statements: 70,
              "src/scm/contexts/orders/**": { lines: 80, statements: 80 },
              "src/scm/contexts/shipment-execution/**": {
                lines: 85,
                statements: 85,
              },
              "src/scm/contexts/transport-planning/**": {
                lines: 85,
                statements: 85,
              },
              "src/scm/contexts/shipment-consolidation/**": {
                lines: 85,
                statements: 85,
              },
            },
    },
  },
});
