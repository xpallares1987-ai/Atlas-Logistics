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
              lines: 70,
              functions: 70,
              branches: 60,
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
