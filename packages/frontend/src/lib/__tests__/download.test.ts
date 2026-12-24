/**
 * @file download.test.ts
 * @description The blob download helper: the object URL outlives the click.
 * @module @atlas/frontend/lib/download-test
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { triggerBlobDownload } from "../download";

describe("triggerBlobDownload", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("revokes the object URL only after the click has been handled", () => {
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => "blob:test");
    const revokeObjectURL = vi.fn();
    const anchor = { href: "", download: "", click: vi.fn() };
    vi.stubGlobal("window", { URL: { createObjectURL, revokeObjectURL } });
    vi.stubGlobal("document", {
      createElement: vi.fn(() => anchor),
      body: { appendChild: vi.fn(), removeChild: vi.fn() },
    });

    triggerBlobDownload(new Blob(["x"]), "a.pdf");

    expect(anchor).toMatchObject({ href: "blob:test", download: "a.pdf" });
    expect(anchor.click).toHaveBeenCalledTimes(1);
    // Firefox and Safari start the download after the click returns.
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });
});
