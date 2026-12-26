/**
 * @file consolidations.engine.test.ts
 * @description Unit tests of the pure consolidation rules: type to mode map,
 * member and milestone permissions per status, status transitions and
 * milestone occurrences.
 * @module @atlas/scm/engines/consolidations.test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { describe, expect, it } from "vitest";
import {
  allowedModesFor,
  canChangeMembers,
  canRecordMilestones,
  canTransition,
  CONSOLIDATION_MAX_MEMBERS,
  isModeAllowed,
  isValidOccurrence,
} from "./consolidations.engine.js";

describe("allowedModesFor", () => {
  it("maps each type to its modes", () => {
    expect(allowedModesFor("LCL_CONSOLE")).toEqual(["SEA", "BARGE"]);
    expect(allowedModesFor("AIR_CONSOLE")).toEqual(["AIR"]);
    expect(allowedModesFor("ROAD_GROUPAGE")).toEqual(["ROAD"]);
    expect(allowedModesFor("BUYERS_CONSOLIDATION")).toBe("ANY");
  });
});

describe("isModeAllowed", () => {
  it("refuses a mode outside the type and accepts any for buyers", () => {
    expect(isModeAllowed("LCL_CONSOLE", "AIR")).toBe(false);
    expect(isModeAllowed("LCL_CONSOLE", "BARGE")).toBe(true);
    expect(isModeAllowed("BUYERS_CONSOLIDATION", "RAIL")).toBe(true);
  });
});

describe("status rules", () => {
  it("changes members only while OPEN", () => {
    expect(canChangeMembers("OPEN")).toBe(true);
    expect(canChangeMembers("CLOSED")).toBe(false);
  });

  it("records milestones while OPEN or CLOSED", () => {
    expect(canRecordMilestones("OPEN")).toBe(true);
    expect(canRecordMilestones("CLOSED")).toBe(true);
    expect(canRecordMilestones("COMPLETED")).toBe(false);
    expect(canRecordMilestones("CANCELLED")).toBe(false);
  });

  it("allows only the documented transitions", () => {
    expect(canTransition("OPEN", "CLOSED", 0)).toBe(false);
    expect(canTransition("OPEN", "CLOSED", 1)).toBe(true);
    expect(canTransition("OPEN", "CANCELLED", 1)).toBe(false);
    expect(canTransition("OPEN", "CANCELLED", 0)).toBe(true);
    expect(canTransition("CLOSED", "OPEN", 3)).toBe(true);
    expect(canTransition("CLOSED", "COMPLETED", 3)).toBe(true);
    expect(canTransition("COMPLETED", "OPEN", 3)).toBe(false);
    expect(canTransition("OPEN", "OPEN", 0)).toBe(false);
  });

  it("caps members at 200", () => {
    expect(CONSOLIDATION_MAX_MEMBERS).toBe(200);
  });
});

describe("isValidOccurrence", () => {
  it("repeats only TRANSHIPPED", () => {
    expect(isValidOccurrence("DEPARTED", 0)).toBe(true);
    expect(isValidOccurrence("DEPARTED", 1)).toBe(false);
    expect(isValidOccurrence("TRANSHIPPED", 1)).toBe(true);
  });
});
