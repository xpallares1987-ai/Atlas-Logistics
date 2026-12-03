import { describe, expect, it } from "vitest";
import { roundMoney } from "../../src/lib/money.js";

describe("roundMoney", () => {
  it("removes float drift", () => {
    expect(roundMoney(0.1 + 0.2)).toBe(0.3);
    expect(roundMoney(1.005)).toBe(1.01);
  });
  it("rounds half away from zero", () => {
    expect(roundMoney(2.345)).toBe(2.35);
    expect(roundMoney(-2.345)).toBe(-2.35);
  });
  it("turns missing or non-finite input into 0", () => {
    expect(roundMoney(undefined)).toBe(0);
    expect(roundMoney(null)).toBe(0);
    expect(roundMoney(Number.NaN)).toBe(0);
    expect(roundMoney(-0)).toBe(0);
  });
});
