import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import Fastify, { FastifyInstance } from "fastify";

vi.mock("../src/bpm/workflow-engine.service.js", () => ({
  startWorkflow: vi.fn(async () => {
    throw new Error("engine down");
  }),
}));

const { default: quotesRoutes } =
  await import("../src/routes/quotes.routes.js");

describe("Quotes: no demo fallbacks", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    app = Fastify();
    await app.register(quotesRoutes, { prefix: "/api/quotes" });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it("returns 503 instead of invented carrier rates when the workflow engine is down", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/quotes/compare",
      payload: { origin: "CNSHA", destination: "NLRTM", containerType: "40HC" },
    });
    expect(res.statusCode).toBe(503);
    expect(res.json().results).toBeUndefined();
  });

  it("requires a customer for a quote that is not saved yet", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/quotes/dynamic/accept-and-book",
      payload: { origin: "CNSHA", destination: "NLRTM", rateAmount: 2000 },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toMatch(/customerId is required/);
  });

  it("builds lane analytics from stored rates and quotes, with null for empty months", async () => {
    const res = await app.inject({
      method: "GET",
      url: "/api/quotes/analytics?origin=TEST_NO_LANE_O&destination=TEST_NO_LANE_D",
    });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.months).toHaveLength(6);
    expect(body.marketRates).toEqual([null, null, null, null, null, null]);
    expect(body.atlasRates).toEqual([null, null, null, null, null, null]);
  });
});
