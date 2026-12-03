import { describe, expect, it } from "vitest";
import {
  attachmentDisposition,
  safeFilenameStem,
} from "../../src/lib/content-disposition.js";

describe("content disposition", () => {
  it("keeps safe references as they are", () => {
    expect(attachmentDisposition("Booking-", "BK-2026.01", "pdf")).toBe(
      'attachment; filename="Booking-BK-2026.01.pdf"',
    );
  });
  it("neutralizes quotes, separators and paths", () => {
    expect(safeFilenameStem('x"; filename=evil.exe')).toBe(
      "x___filename_evil.exe",
    );
    expect(safeFilenameStem("../../etc/passwd")).toBe("_.._etc_passwd");
  });
  it("falls back for empty input and caps length", () => {
    expect(safeFilenameStem(undefined)).toBe("document");
    expect(safeFilenameStem("a".repeat(200))).toHaveLength(80);
  });
});
