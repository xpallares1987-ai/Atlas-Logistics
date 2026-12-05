import { afterEach, describe, it, expect } from "vitest";
import path from "node:path";
import fs from "node:fs";

import {
  checkRepositoryFileSizes,
  countFileLines,
  scanFileSizes,
} from "../scripts/check-file-sizes.mjs";

describe("File Size Guardrail (scanFileSizes)", () => {
  it("should detect files exceeding the line limit threshold", () => {
    // Create a temporary mock directory with a small file and a large file
    const testDir = path.resolve(
      process.cwd(),
      "tests/fixtures/file-size-test",
    );
    fs.mkdirSync(testDir, { recursive: true });

    const smallFile = path.join(testDir, "SmallComponent.tsx");
    const largeFile = path.join(testDir, "LargeMonolith.tsx");

    fs.writeFileSync(smallFile, "export const A = 1;\nexport const B = 2;\n");
    // Write 25 lines
    const largeContent = Array.from(
      { length: 25 },
      (_, i) => `const line${i} = ${i};`,
    ).join("\n");
    fs.writeFileSync(largeFile, largeContent);

    try {
      const results = scanFileSizes({
        targetDir: testDir,
        maxLines: 20,
        extensions: [".tsx"],
      });

      expect(results.violations.length).toBe(1);
      expect(results.violations[0].file).toContain("LargeMonolith.tsx");
      expect(results.violations[0].lines).toBe(25);
      expect(results.violations[0].limit).toBe(20);
    } finally {
      // Clean up
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });

  it("should pass cleanly when all files are under the threshold", () => {
    const testDir = path.resolve(
      process.cwd(),
      "tests/fixtures/file-size-pass-test",
    );
    fs.mkdirSync(testDir, { recursive: true });

    const file1 = path.join(testDir, "ComponentOne.tsx");
    const file2 = path.join(testDir, "ComponentTwo.tsx");

    fs.writeFileSync(file1, "const one = 1;\n");
    fs.writeFileSync(file2, "const two = 2;\n");

    try {
      const results = scanFileSizes({
        targetDir: testDir,
        maxLines: 50,
        extensions: [".tsx"],
      });

      expect(results.violations.length).toBe(0);
      expect(results.scannedCount).toBe(2);
    } finally {
      fs.rmSync(testDir, { recursive: true, force: true });
    }
  });
});

describe("Repository file size guardrail (checkRepositoryFileSizes)", () => {
  const rootDir = path.resolve(
    process.cwd(),
    "tests/fixtures/file-size-ratchet",
  );
  const write = (rel: string, lines: number) => {
    const full = path.join(rootDir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(
      full,
      Array.from({ length: lines }, (_, i) => `const l${i} = ${i};`).join(
        "\n",
      ) + "\n",
    );
  };
  const run = (
    files: Record<string, number>,
    allowed: Record<string, number>,
  ) => {
    fs.rmSync(rootDir, { recursive: true, force: true });
    for (const [rel, n] of Object.entries(files)) write(rel, n);
    return checkRepositoryFileSizes({
      rootDir,
      allowlist: { maxLines: 10, files: allowed },
      files: Object.keys(files),
    });
  };

  afterEach(() => fs.rmSync(rootDir, { recursive: true, force: true }));

  it("counts a trailing newline as the end of the last line, not a new one", () => {
    write("a.ts", 10);
    expect(countFileLines(path.join(rootDir, "a.ts"))).toBe(10);
  });

  it("passes files at the limit and allowlisted files at or under their cap", () => {
    const result = run({ "a.ts": 10, "b.ts": 14 }, { "b.ts": 15 });
    expect(result.passed).toBe(true);
    expect(result.allowlisted).toEqual([
      { file: "b.ts", lines: 14, allowed: 15 },
    ]);
  });

  it("fails a new file over the limit", () => {
    const result = run({ "a.ts": 11 }, {});
    expect(result.problems).toMatchObject([
      { file: "a.ts", kind: "over-limit", lines: 11 },
    ]);
  });

  it("fails an allowlisted file that grows past its cap", () => {
    const result = run({ "b.ts": 16 }, { "b.ts": 15 });
    expect(result.problems).toMatchObject([
      { file: "b.ts", kind: "grew", lines: 16, allowed: 15 },
    ]);
  });

  it("fails stale entries for files back under the limit or deleted", () => {
    const result = run({ "b.ts": 9 }, { "b.ts": 15, "gone.ts": 20 });
    expect(result.problems.map((p) => [p.file, p.kind])).toEqual([
      ["b.ts", "stale-entry"],
      ["gone.ts", "stale-entry"],
    ]);
  });

  it("warns, without failing, about non-allowlisted files close to the limit", () => {
    fs.rmSync(rootDir, { recursive: true, force: true });
    const files = { "near.ts": 9, "ok.ts": 8, "legacy.ts": 12 };
    for (const [rel, n] of Object.entries(files)) write(rel, n);
    const result = checkRepositoryFileSizes({
      rootDir,
      allowlist: { maxLines: 10, warnLines: 8, files: { "legacy.ts": 12 } },
      files: Object.keys(files),
    });
    expect(result.passed).toBe(true);
    expect(result.warnLines).toBe(8);
    expect(result.warnings.map((w) => w.file)).toEqual(["near.ts"]);
    expect(result.warnings[0].message).toContain(
      "1 left before the 10-line limit",
    );
  });

  it("defaults the early warning to 900 lines", () => {
    const result = run({ "a.ts": 5 }, {});
    expect(result.warnLines).toBe(900);
    expect(result.warnings).toEqual([]);
  });

  it("keeps the real repository within the limit and the allowlist", () => {
    const result = checkRepositoryFileSizes();
    expect(result.problems).toEqual([]);
    expect(result.scannedCount).toBeGreaterThan(1000);
  });
});
