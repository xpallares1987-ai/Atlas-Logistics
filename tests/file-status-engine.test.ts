/**
 * @file file-status-engine.test.ts
 * @description Contract tests for the shipment file status deriver and the
 * milestone source trust ranking.
 * @module @atlas/tests/file-status-engine
 * @see docs/adr/0091-role-aware-door-to-door-shipment-file.md
 */

import { describe, expect, it } from "vitest";
import {
  canOverwriteActual,
  deriveOpsStatus,
  trustRankFor,
  type StatusMilestone,
} from "../src/scm/engines/file-status.engine.js";
import type {
  MilestoneCode,
  MilestoneSource,
} from "../src/scm/engines/shipment-file.vocabulary.js";

const T = new Date("2026-01-01T00:00:00Z");
const OPEN = { cancelledAt: null, hasEquipment: false };

function done(...codes: MilestoneCode[]): StatusMilestone[] {
  return codes.map((code) => ({ code, plannedAt: null, actualAt: T }));
}

describe("deriveOpsStatus", () => {
  it("is DRAFT with no milestones", () => {
    expect(deriveOpsStatus([], OPEN)).toBe("DRAFT");
  });

  it("returns the furthest gate reached even if earlier gates are missing", () => {
    expect(deriveOpsStatus(done("DEPARTED"), OPEN)).toBe("IN_TRANSIT");
  });

  it("ignores milestones without an actual", () => {
    const ms: StatusMilestone[] = [
      { code: "DEPARTED", plannedAt: T, actualAt: null },
    ];
    expect(deriveOpsStatus(ms, OPEN)).toBe("DRAFT");
  });

  it("maps ORDER_CONFIRMED and CARGO_READY to their statuses", () => {
    expect(deriveOpsStatus(done("ORDER_CONFIRMED"), OPEN)).toBe("ORDERED");
    expect(deriveOpsStatus(done("CARGO_READY"), OPEN)).toBe("CARGO_READY");
  });

  it("PLANNED is reached by PRODUCTION_PLANNED or BOOKING_CONFIRMED alone", () => {
    expect(deriveOpsStatus(done("PRODUCTION_PLANNED"), OPEN)).toBe("PLANNED");
    expect(deriveOpsStatus(done("BOOKING_CONFIRMED"), OPEN)).toBe("PLANNED");
  });

  it("HANDED_OVER is reached by LOADED_AT_ORIGIN, PICKED_UP or GATE_IN_FULL alone", () => {
    expect(deriveOpsStatus(done("GATE_IN_FULL"), OPEN)).toBe("HANDED_OVER");
    expect(deriveOpsStatus(done("PICKED_UP"), OPEN)).toBe("HANDED_OVER");
    expect(deriveOpsStatus(done("LOADED_AT_ORIGIN"), OPEN)).toBe("HANDED_OVER");
  });

  it("DELIVERED_PER_INCOTERM is not a status gate", () => {
    expect(deriveOpsStatus(done("DELIVERED_PER_INCOTERM"), OPEN)).toBe("DRAFT");
  });

  it("RELEASED_CUSTOMS alone is IMPORT_CLEARED; with RELEASED_CARRIER it is RELEASED", () => {
    expect(deriveOpsStatus(done("RELEASED_CUSTOMS"), OPEN)).toBe(
      "IMPORT_CLEARED",
    );
    expect(
      deriveOpsStatus(done("RELEASED_CUSTOMS", "RELEASED_CARRIER"), OPEN),
    ).toBe("RELEASED");
  });

  it("stays IMPORT_CLEARED while a planned HEALTH_CLEARED has no actual", () => {
    const ms: StatusMilestone[] = [
      ...done("RELEASED_CUSTOMS", "RELEASED_CARRIER"),
      { code: "HEALTH_CLEARED", plannedAt: T, actualAt: null },
    ];
    expect(deriveOpsStatus(ms, OPEN)).toBe("IMPORT_CLEARED");
  });

  it("an unplanned HEALTH_CLEARED does not block RELEASED", () => {
    const ms: StatusMilestone[] = [
      ...done("RELEASED_CUSTOMS", "RELEASED_CARRIER"),
      { code: "HEALTH_CLEARED", plannedAt: null, actualAt: null },
    ];
    expect(deriveOpsStatus(ms, OPEN)).toBe("RELEASED");
  });

  it("reaches RELEASED once a planned HEALTH_CLEARED has an actual", () => {
    const ms: StatusMilestone[] = [
      ...done("RELEASED_CUSTOMS", "RELEASED_CARRIER"),
      { code: "HEALTH_CLEARED", plannedAt: T, actualAt: T },
    ];
    expect(deriveOpsStatus(ms, OPEN)).toBe("RELEASED");
  });

  it("DELIVERED then EMPTY_RETURNED", () => {
    const withEq = { ...OPEN, hasEquipment: true };
    expect(deriveOpsStatus(done("DELIVERED"), withEq)).toBe("DELIVERED");
    expect(deriveOpsStatus(done("EMPTY_RETURNED"), OPEN)).toBe(
      "EQUIPMENT_RETURNED",
    );
  });

  it("OPS_COMPLETE needs DELIVERED, plus EMPTY_RETURNED with equipment", () => {
    expect(deriveOpsStatus(done("DELIVERED"), OPEN)).toBe("OPS_COMPLETE");
    expect(
      deriveOpsStatus(done("DELIVERED"), { ...OPEN, hasEquipment: true }),
    ).toBe("DELIVERED");
    expect(
      deriveOpsStatus(done("DELIVERED", "EMPTY_RETURNED"), {
        ...OPEN,
        hasEquipment: true,
      }),
    ).toBe("OPS_COMPLETE");
  });

  it("OPS_COMPLETE is blocked when a present single-code gate lacks an actual", () => {
    const ms: StatusMilestone[] = [
      ...done("DELIVERED"),
      { code: "EXPORT_RELEASED", plannedAt: T, actualAt: null },
    ];
    expect(deriveOpsStatus(ms, OPEN)).toBe("DELIVERED");
    const complete: StatusMilestone[] = [
      ...done("DELIVERED"),
      { code: "EXPORT_RELEASED", plannedAt: T, actualAt: T },
    ];
    expect(deriveOpsStatus(complete, OPEN)).toBe("OPS_COMPLETE");
  });

  it("an unactualised anyOf sibling does not block OPS_COMPLETE", () => {
    const ms: StatusMilestone[] = [
      ...done("DELIVERED", "EMPTY_RETURNED", "GATE_IN_FULL"),
      { code: "PICKED_UP", plannedAt: T, actualAt: null },
    ];
    expect(deriveOpsStatus(ms, { ...OPEN, hasEquipment: true })).toBe(
      "OPS_COMPLETE",
    );
    const planned: StatusMilestone[] = [
      ...done("DELIVERED", "BOOKING_CONFIRMED"),
      { code: "PRODUCTION_PLANNED", plannedAt: T, actualAt: null },
    ];
    expect(deriveOpsStatus(planned, OPEN)).toBe("OPS_COMPLETE");
  });

  it("an anyOf group whose present members all lack actuals blocks OPS_COMPLETE", () => {
    const ms: StatusMilestone[] = [
      ...done("DELIVERED"),
      { code: "PICKED_UP", plannedAt: T, actualAt: null },
      { code: "GATE_IN_FULL", plannedAt: T, actualAt: null },
    ];
    expect(deriveOpsStatus(ms, OPEN)).toBe("DELIVERED");
  });

  it("a planned HEALTH_CLEARED without an actual blocks OPS_COMPLETE", () => {
    const ms: StatusMilestone[] = [
      ...done("DELIVERED"),
      { code: "HEALTH_CLEARED", plannedAt: T, actualAt: null },
    ];
    expect(deriveOpsStatus(ms, OPEN)).toBe("DELIVERED");
  });

  it("is CANCELLED when cancelledAt is set, regardless of milestones", () => {
    expect(deriveOpsStatus(done("DEPARTED"), { ...OPEN, cancelledAt: T })).toBe(
      "CANCELLED",
    );
  });
});

describe("trustRankFor", () => {
  const rank = (source: MilestoneSource, isOwner = true) =>
    trustRankFor({ source, isCorrection: false, isOwner });

  it("ranks each source", () => {
    expect(rank("AEAT")).toBe(90);
    expect(rank("DCSA")).toBe(80);
    expect(rank("IATA")).toBe(80);
    expect(rank("PCS")).toBe(75);
    expect(rank("EDI")).toBe(70);
    expect(rank("SYSTEM")).toBe(50);
    expect(rank("IMPORT")).toBe(40);
    expect(rank("CONSOLIDATION")).toBe(50);
  });

  it("ranks MANUAL by ownership", () => {
    expect(rank("MANUAL", true)).toBe(60);
    expect(rank("MANUAL", false)).toBe(10);
  });

  it("a correction is 100 whatever the source", () => {
    expect(
      trustRankFor({ source: "MANUAL", isCorrection: true, isOwner: false }),
    ).toBe(100);
  });
});

describe("canOverwriteActual", () => {
  it("allows when nothing exists", () => {
    expect(canOverwriteActual(null, 10)).toBe(true);
  });
  it("blocks lower trust, allows equal or higher", () => {
    expect(canOverwriteActual(80, 60)).toBe(false);
    expect(canOverwriteActual(60, 60)).toBe(true);
    expect(canOverwriteActual(60, 80)).toBe(true);
  });
});
