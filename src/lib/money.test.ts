import { describe, it, expect } from "vitest";
import { fromCents, roundMoney, toCents } from "./money.js";

describe("money helpers", () => {
  it("converts major units to integer cents, half away from zero", () => {
    expect(toCents(12.34)).toBe(1234);
    expect(toCents(1.005)).toBe(101);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(-3.335)).toBe(-334);
    expect(toCents(2450)).toBe(245000);
    expect(Number.isInteger(toCents(19.99))).toBe(true);
  });

  it("treats missing or non-finite input as zero", () => {
    expect(toCents(undefined)).toBe(0);
    expect(toCents(null)).toBe(0);
    expect(toCents(Number.NaN)).toBe(0);
    expect(fromCents(undefined)).toBe(0);
  });

  it("round-trips through cents without drift", () => {
    for (const v of [0.01, 0.1, 0.2, 0.3, 19.99, 1234.56, 99999.99]) {
      expect(fromCents(toCents(v))).toBe(roundMoney(v));
    }
    let sum = 0;
    for (let i = 0; i < 10; i++) sum += toCents(0.1);
    expect(fromCents(sum)).toBe(1);
  });
});
