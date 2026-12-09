import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterAll,
} from "vitest";
import request from "supertest";
import app from "../../app.js";
import { db } from "../../db/index.js";

// Mock auth middleware
vi.mock("../../middleware/auth.js", () => ({
  authMiddleware: vi.fn(async () => {}),
  requireRole: vi.fn(() => async () => {}),
}));

// Mock database
vi.mock("../../db/index.js", () => ({
  client: {
    execute: vi.fn().mockResolvedValue({ rows: [] }),
  },
  db: {
    select: vi.fn().mockReturnThis(),
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue([]),
    insert: vi.fn().mockReturnThis(),
    values: vi.fn().mockReturnThis(),
    onConflictDoUpdate: vi.fn().mockReturnThis(),
    onConflictDoNothing: vi.fn().mockReturnThis(),
  },
}));

describe("Public Tracking Routes", () => {
  beforeAll(async () => {
    await app.ready();
  }, 30_000);

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should return 404 for unknown shipment reference", async () => {
    (db.select as any).mockReturnValue({
      from: vi.fn().mockReturnValue({
        where: vi.fn().mockReturnValue({
          limit: vi.fn().mockResolvedValue([]),
        }),
      }),
    });

    await app.ready();
    const response = await request(app.server).get(
      "/api/tracking/UNKNOWN-REF-999",
    );

    expect(response.status).toBe(404);
    expect(response.body.error).toContain("Shipment not found");
  });

  it("should return tracking details and milestones for valid shipment", async () => {
    const mockShipment = {
      id: "shp-test-123",
      trackingNumber: "ATLS-2026-99999",
      status: "IN_TRANSIT",
      origin: "CNSHA (Shanghai)",
      destination: "ESBCN (Barcelona)",
      vesselName: "MAERSK MC-KINNEY MOLLER",
      voyageNumber: "2610W",
      createdAt: new Date("2026-10-25T10:00:00Z"),
    };

    let callCount = 0;
    (db.select as any).mockImplementation(() => ({
      from: vi.fn().mockImplementation(() => ({
        where: vi.fn().mockImplementation(() => {
          callCount++;
          if (callCount === 1) {
            // First query: shipment lookup with .limit(1)
            return {
              limit: vi.fn().mockResolvedValue([mockShipment]),
            };
          }
          // Second query: shipmentEventLogs without .limit()
          return Promise.resolve([
            {
              id: "evt-recorded-1",
              status: "LOADED_ON_BOARD",
              location: "CNSHA",
              recordedAt: new Date("2026-10-26T08:00:00Z"),
            },
          ]);
        }),
      })),
    }));

    await app.ready();
    const response = await request(app.server).get(
      "/api/tracking/ATLS-2026-99999",
    );

    expect(response.status).toBe(200);
    expect(response.body.referenceNumber).toBe("ATLS-2026-99999");
    expect(response.body.status).toBe("IN_TRANSIT");
    expect(response.body.origin).toBe("CNSHA (Shanghai)");
    expect(response.body.destination).toBe("ESBCN (Barcelona)");
    // Only recorded milestones are returned, never synthesized ones.
    expect(response.body.events).toEqual([
      {
        id: "evt-recorded-1",
        description: "LOADED_ON_BOARD - CNSHA",
        milestoneDate: "2026-10-26T08:00:00.000Z",
      },
    ]);
  });

  it("GET /api/tracking/my-shipments returns real origin/destination ordered by createdAt desc up to 50 rows", async () => {
    const orderBySpy = vi.fn().mockImplementation(() => ({
      limit: limitSpy,
    }));
    const limitSpy = vi.fn().mockResolvedValue([
      {
        id: "shp-new-2",
        referenceNumber: "TRK-NEW-002",
        origin: "CNNGB (Ningbo)",
        destination: "NLRTM (Rotterdam)",
        status: "IN_TRANSIT",
        createdAt: new Date("2026-12-02T12:00:00Z"),
      },
      {
        id: "shp-old-1",
        referenceNumber: null,
        origin: "ESBCN (Barcelona)",
        destination: "USNYC (New York)",
        status: "DELIVERED",
        createdAt: new Date("2026-11-10T08:00:00Z"),
      },
    ]);

    let selectCall = 0;
    (db.select as any).mockImplementation(() => ({
      from: vi.fn().mockImplementation(() => ({
        where: vi.fn().mockImplementation(() => {
          selectCall++;
          if (selectCall === 1) {
            return {
              orderBy: orderBySpy,
            };
          }
          return Promise.resolve([
            {
              shipmentId: "shp-new-2",
              status: "DEPARTED_POL",
              location: "CNNGB (Ningbo)",
              recordedAt: new Date("2026-12-03T06:00:00Z"),
            },
          ]);
        }),
      })),
    }));

    const { authMiddleware } = await import("../../middleware/auth.js");
    (authMiddleware as any).mockImplementationOnce(async (req: any) => {
      req.user = { id: "user-portal-1", role: "CUSTOMER", companyId: "comp-1" };
    });

    await app.ready();
    const response = await request(app.server).get(
      "/api/tracking/my-shipments",
    );

    expect(response.status).toBe(200);
    expect(orderBySpy).toHaveBeenCalledTimes(1);
    expect(limitSpy).toHaveBeenCalledWith(50);
    expect(response.body).toHaveLength(2);
    expect(response.body[0]).toMatchObject({
      id: "shp-new-2",
      referenceNumber: "TRK-NEW-002",
      origin: "CNNGB (Ningbo)",
      destination: "NLRTM (Rotterdam)",
      events: [
        {
          status: "DEPARTED_POL",
          location: "CNNGB (Ningbo)",
        },
      ],
    });
    expect(response.body[1]).toMatchObject({
      id: "shp-old-1",
      referenceNumber: "shp-old-1",
      origin: "ESBCN (Barcelona)",
      destination: "USNYC (New York)",
      events: [],
    });
  });

  it("GET /api/tracking/my-shipments returns 401 when request.user is absent", async () => {
    await app.ready();
    const response = await request(app.server).get(
      "/api/tracking/my-shipments",
    );
    expect(response.status).toBe(401);
  });

  it("GET /api/tracking/:ref masks internal errors with generic 500 and sets no-store Cache-Control", async () => {
    (db.select as any).mockImplementationOnce(() => ({
      from: vi.fn().mockImplementation(() => ({
        where: vi.fn().mockImplementation(() => ({
          limit: vi
            .fn()
            .mockRejectedValue(
              new Error("SQLITE_ERROR: secret table schema detail"),
            ),
        })),
      })),
    }));

    await app.ready();
    const response = await request(app.server).get("/api/tracking/TRK-SECRET");

    expect(response.status).toBe(500);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body).toEqual({
      error: "Failed to retrieve tracking info",
    });
    expect(JSON.stringify(response.body)).not.toContain("SQLITE_ERROR");
  });
});
