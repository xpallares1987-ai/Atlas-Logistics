/**
 * @file check-zero-innerhtml.test.ts
 * @description Verifies scripts/check-zero-innerhtml.mjs ignores generated Storybook/Vite/Playwright artifacts while flagging source DOM sinks.
 * @module @atlas/tests/check-zero-innerhtml
 * @see {@link scripts/check-zero-innerhtml.mjs}
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  IGNORED_DIRS,
  collectSourceFiles,
  scanFile,
} from "../scripts/check-zero-innerhtml.mjs";

describe("Zero-innerHTML static scanner (AUD-A05)", () => {
  let tempDir: string | null = null;

  afterEach(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  it("ignores generated storybook-static, .vite, and playwright-report directories while scanning src files", () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "atlas-innerhtml-"));
    const srcDir = path.join(tempDir, "ui", "src");
    const sbStaticDir = path.join(tempDir, "ui", "storybook-static", "assets");
    const viteCacheDir = path.join(tempDir, "ui", ".vite", "deps");
    fs.mkdirSync(srcDir, { recursive: true });
    fs.mkdirSync(sbStaticDir, { recursive: true });
    fs.mkdirSync(viteCacheDir, { recursive: true });

    const cleanSrc = path.join(srcDir, "SafeComponent.tsx");
    const sinkSrc = path.join(srcDir, "UnsafeComponent.ts");
    const sbBundle = path.join(sbStaticDir, "blocks-hash.js");
    const viteBundle = path.join(viteCacheDir, "chunk.js");

    fs.writeFileSync(cleanSrc, "export const x = 'ok';\n", "utf8");
    fs.writeFileSync(sinkSrc, "el.innerHTML = userInput;\n", "utf8");
    fs.writeFileSync(sbBundle, "n.innerHTML=t;\n", "utf8");
    fs.writeFileSync(viteBundle, "n.dangerouslySetInnerHTML={};\n", "utf8");

    expect(IGNORED_DIRS.has("storybook-static")).toBe(true);
    expect(IGNORED_DIRS.has(".vite")).toBe(true);
    expect(IGNORED_DIRS.has("playwright-report")).toBe(true);

    const collected = collectSourceFiles(tempDir);
    expect(collected).toHaveLength(2);
    expect(collected).toContain(cleanSrc);
    expect(collected).toContain(sinkSrc);
    expect(collected).not.toContain(sbBundle);
    expect(collected).not.toContain(viteBundle);

    expect(scanFile(cleanSrc)).toHaveLength(0);
    expect(scanFile(sinkSrc)).toHaveLength(1);
  });
});
