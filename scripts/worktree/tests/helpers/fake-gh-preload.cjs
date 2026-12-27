// Test-only preload for prune.mjs (loaded with node --require inside a sandbox run).
// Why not a gh.cmd on PATH: Node's execFileSync does not resolve .cmd shims on Windows (ENOENT),
// so a PATH shim would never be called and the real gh would run. Patching execFileSync is reliable.
//
// FAKE_GH_JSON: either a JSON array (returned for every `gh` call) or an object mapping
// branch name -> PR state ("MERGED" | "OPEN" | "CLOSED"); unmapped branches get "[]" (no PR).
//
// FAKE_FAULT=remove-noop with FAKE_FAULT_TARGET=<substring>: makes `git worktree remove` throw and
// makes the pwsh Remove-Item fallback succeed WITHOUT deleting, for paths containing the target.
// This simulates a removal that reports success while the folder still exists.
"use strict";
const cp = require("node:child_process");
const nodeModule = require("node:module");

const realExecFileSync = cp.execFileSync;

function ghResponse(args) {
  let spec;
  try {
    spec = JSON.parse(process.env.FAKE_GH_JSON || "[]");
  } catch (error) {
    return "[]";
  }
  if (Array.isArray(spec)) return JSON.stringify(spec);
  const headIndex = args.indexOf("--head");
  const branch = headIndex >= 0 ? args[headIndex + 1] : "";
  if (Object.prototype.hasOwnProperty.call(spec, branch)) {
    return JSON.stringify([{ state: spec[branch] }]);
  }
  return "[]";
}

cp.execFileSync = function patchedExecFileSync(file, args, options) {
  const argv = Array.isArray(args) ? args : [];
  if (file === "gh") return ghResponse(argv);

  if (process.env.FAKE_FAULT === "remove-noop") {
    const target = process.env.FAKE_FAULT_TARGET || "";
    const touchesTarget = argv.some((arg) => String(arg).includes(target));
    if (file === "git" && argv[0] === "worktree" && argv[1] === "remove" && touchesTarget) {
      throw new Error("simulated failure: git worktree remove");
    }
    if (file === "pwsh" && touchesTarget) return "";
  }
  return realExecFileSync.call(this, file, args, options);
};

// Named ESM imports of node:child_process must see the patched function.
nodeModule.syncBuiltinESMExports();
