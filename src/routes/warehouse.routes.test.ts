import { describe, it, expect, beforeAll, afterAll } from "vitest";
import app from "../app.js";
import { db } from "../db/index.js";
import { orders } from "../db/schema/warehouse.js";
import { users } from "../db/schema/core.js";
import { createSession, createSessionCookie } from "../lib/auth.js";
import crypto from "crypto";

describe("Warehouse API Routes", () => {
  let testOrderId: string;
  let authCookie: { [key: string]: string };

  beforeAll(async () => {
    await app.ready();

    // 1. Create a test user and session for authenticated requests
    const testUserId = `usr_${crypto.randomUUID().substring(0, 8)}`;
    await db.insert(users).values({
      id: testUserId,
      email: `test_wh_${Date.now()}@atlas.local`,
      role: "ADMIN",
    });

    const session = await createSession(testUserId);
    const sessionCookie = createSessionCookie(session.id);
    authCookie = { [sessionCookie.name]: sessionCookie.value };

    // 2. Create test order
    testOrderId = `test_ord_${Date.now()}`;
    await db.insert(orders).values({
      id: testOrderId,
      companyId: "c-1",
      customerName: "Integration Test Logistics",
      status: "PENDING",
      totalAmount: 4500.0,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /api/warehouse/tasks should return task list", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/warehouse/tasks",
      cookies: authCookie,
    });

    const body = JSON.parse(response.payload);
    expect(response.statusCode, JSON.stringify(body)).toBe(200);
    expect(Array.isArray(body)).toBe(true);
  });

  it("POST /api/warehouse/tasks and PUT /api/warehouse/tasks/:id/status should create and update task", async () => {
    const createRes = await app.inject({
      method: "POST",
      url: "/api/warehouse/tasks",
      cookies: authCookie,
      payload: {
        orderId: testOrderId,
        status: "PICK",
        priority: "HIGH",
      },
    });

    expect(createRes.statusCode).toBe(201);
    const createBody = JSON.parse(createRes.payload);
    expect(createBody.success).toBe(true);
    expect(createBody.id).toBeDefined();

    const taskId = createBody.id;

    // Fetch created task
    const getRes = await app.inject({
      method: "GET",
      url: `/api/warehouse/tasks/${taskId}`,
      cookies: authCookie,
    });
    expect(getRes.statusCode).toBe(200);
    const getBody = JSON.parse(getRes.payload);
    expect(getBody.id).toBe(taskId);
    expect(getBody.status).toBe("PICK");
    expect(getBody.priority).toBe("HIGH");
    expect(getBody.customerName).toBe("Integration Test Logistics");

    // Update status to PACK
    const updateRes = await app.inject({
      method: "PUT",
      url: `/api/warehouse/tasks/${taskId}/status`,
      cookies: authCookie,
      payload: {
        status: "PACK",
      },
    });

    expect(updateRes.statusCode).toBe(200);
    const updateBody = JSON.parse(updateRes.payload);
    expect(updateBody.success).toBe(true);
    expect(updateBody.status).toBe("PACK");
  });

  it("GET /api/warehouse/traffic and POST /api/warehouse/traffic should manage traffic", async () => {
    const postRes = await app.inject({
      method: "POST",
      url: "/api/warehouse/traffic",
      cookies: authCookie,
      payload: {
        deviceNumber: "TRK-TEST-99",
        driverName: "John Tester",
        deviceType: "TRUCK",
        status: "WAITING",
        cargoDescription: "Test Electronics",
        expectedQuantity: 5,
        type: "INBOUND",
      },
    });

    expect(postRes.statusCode).toBe(201);
    const postBody = JSON.parse(postRes.payload);
    expect(postBody.success).toBe(true);
    expect(postBody.id).toBeDefined();

    const getRes = await app.inject({
      method: "GET",
      url: "/api/warehouse/traffic",
      cookies: authCookie,
    });

    expect(getRes.statusCode).toBe(200);
    const getBody = JSON.parse(getRes.payload);
    expect(getBody.success).toBe(true);
    expect(Array.isArray(getBody.data)).toBe(true);
  });

  it("GET /api/warehouse/inventory should return inventory with 3D isometric coordinates", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/warehouse/inventory",
      cookies: authCookie,
    });

    const body = JSON.parse(response.payload);
    expect(response.statusCode, JSON.stringify(body)).toBe(200);
    expect(body.success).toBe(true);
    expect(Array.isArray(body.data)).toBe(true);
  });

  // --- RUGGED WMS TERMINAL (ADR 0010 / ADR 0041) ---

  it("GET /api/warehouse/terminal/tasks should return active crossDock, putaway, and wavePick tasks", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/warehouse/terminal/tasks",
      cookies: authCookie,
    });

    const body = JSON.parse(response.payload);
    expect(response.statusCode, JSON.stringify(body)).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data).toBeDefined();
    expect(Array.isArray(body.data.crossDock)).toBe(true);
    expect(Array.isArray(body.data.putaway)).toBe(true);
    expect(Array.isArray(body.data.wavePick)).toBe(true);
    expect(body.data.crossDock.length).toBeGreaterThan(0);
    expect(body.data.putaway.length).toBeGreaterThan(0);
    expect(body.data.wavePick.length).toBeGreaterThan(0);
  });

  it("POST /api/warehouse/terminal/scan should process laser wedge barcode scans", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/warehouse/terminal/scan",
      cookies: authCookie,
      payload: {
        mode: "CROSS_DOCK",
        barcode: "INB-MAD-8821",
        taskId: "CD-101",
      },
    });

    const body = JSON.parse(response.payload);
    expect(response.statusCode, JSON.stringify(body)).toBe(200);
    expect(body.success).toBe(true);
    expect(body.scannedCode).toBe("INB-MAD-8821");
    expect(body.mode).toBe("CROSS_DOCK");
  });

  it("POST /api/warehouse/terminal/gate-in should validate ISO 6346 and record GATE_IN_LADEN event", async () => {
    // Isolated dynamic container number with valid ISO 6346 check digit (TETU prefix + unique 6-digit serial)
    const testContainerPrefix = `TETU${Math.floor(100000 + Math.random() * 800000)}`;
    const { calculateIso6346CheckDigit } = await import("@atlas/shared");
    const checkDigit = calculateIso6346CheckDigit(testContainerPrefix);
    const validContainer = `${testContainerPrefix}${checkDigit}`;

    const response = await app.inject({
      method: "POST",
      url: "/api/warehouse/terminal/gate-in",
      cookies: authCookie,
      payload: {
        containerNumber: validContainer,
        sealNumber: "SEAL-XYZ-88120",
        shipmentId: "sh_demo_01",
        inspectionPassed: true,
        driverName: "Integration Test Driver",
        tractorPlate: "8899-KGB",
        remarks: "Security Inspection Verified",
      },
    });

    const body = JSON.parse(response.payload);
    expect(response.statusCode, JSON.stringify(body)).toBe(200);
    expect(body.success).toBe(true);
    expect(body.containerNumber).toBe(validContainer);
    expect(body.sealNumber).toBe("SEAL-XYZ-88120");
    expect(body.lifecycleEvent).toBeDefined();
    expect(body.lifecycleEvent.eventType).toBe("GATE_IN_LADEN");
  });

  it("POST /api/warehouse/terminal/gate-in should reject invalid ISO 6346 container numbers", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/warehouse/terminal/gate-in",
      cookies: authCookie,
      payload: {
        containerNumber: "INVALID123",
        sealNumber: "SEAL-0000",
      },
    });

    expect(response.statusCode).toBe(400);
    const body = JSON.parse(response.payload);
    expect(body.success).toBe(false);
    expect(body.error).toContain("fails ISO 6346");
  });
});
