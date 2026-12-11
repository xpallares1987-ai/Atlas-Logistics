/**
 * @file build-backend.mjs
 * @description Build-time esbuild bundler for production backend and worker entrypoints.
 * Bundles `src/`, workspace `@atlas/shared`, and any non-production pure-JS helper imports
 * into pure Node 26 ESM artifacts under `dist/`, while keeping runtime `package.json`
 * dependencies external in `/app/node_modules` so production Docker images run directly on
 * `node` without `tsx`, `esbuild`, or `typescript` binaries at runtime.
 * @module @atlas/scripts/build-backend
 */

import esbuild from "esbuild";
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(SCRIPT_DIR, "..");
const ROOT_PKG = JSON.parse(
  fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8"),
);

const NODE_BUILTINS = new Set(builtinModules);
const BUNDLED_WORKSPACE_PKGS = new Set([
  "@atlas/shared",
  "@atlas/client-sdk",
  "tsx",
]);
const RUNTIME_DEPENDENCIES = new Set(
  Object.keys(ROOT_PKG.dependencies || {}).filter(
    (dep) => !BUNDLED_WORKSPACE_PKGS.has(dep),
  ),
);

function getPackageRootName(specifier) {
  if (specifier.startsWith("@")) {
    return specifier.split("/").slice(0, 2).join("/");
  }
  return specifier.split("/")[0];
}

const ENTRY_POINTS = [
  { in: path.join(ROOT_DIR, "src/server.ts"), out: "server" },
  { in: path.join(ROOT_DIR, "src/worker-node.ts"), out: "worker-node" },
  {
    in: path.join(ROOT_DIR, "src/worker-healthcheck.ts"),
    out: "worker-healthcheck",
  },
  { in: path.join(ROOT_DIR, "src/db/migrate.ts"), out: "migrate" },
];

const externalizeRuntimeDepsPlugin = {
  name: "externalize-runtime-deps",
  setup(build) {
    // Bundle @atlas/shared directly from workspace TypeScript source
    build.onResolve({ filter: /^@atlas\/shared$/ }, () => ({
      path: path.join(ROOT_DIR, "packages/shared/src/index.ts"),
    }));

    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith("@atlas/shared/")) {
        const rawSubpath = args.path.slice("@atlas/shared/".length);
        const normalizedSubpath = rawSubpath.startsWith("src/")
          ? rawSubpath.slice("src/".length)
          : rawSubpath;
        const candidate = path.join(
          ROOT_DIR,
          "packages/shared/src",
          normalizedSubpath,
        );
        if (candidate.endsWith(".js")) {
          const tsCandidate = candidate.slice(0, -3) + ".ts";
          if (fs.existsSync(tsCandidate)) {
            return { path: tsCandidate };
          }
        }
        return { path: candidate };
      }

      if (path.isAbsolute(args.path)) {
        return null;
      }

      // Always keep Node built-ins external
      if (args.path.startsWith("node:") || NODE_BUILTINS.has(args.path)) {
        return { path: args.path, external: true };
      }

      // Keep declared root production dependencies external; bundle dev-only pure-JS helpers inline
      const pkgName = getPackageRootName(args.path);
      if (RUNTIME_DEPENDENCIES.has(pkgName)) {
        return { path: args.path, external: true };
      }

      return null;
    });
  },
};

async function main() {
  const start = Date.now();
  await esbuild.build({
    entryPoints: ENTRY_POINTS,
    outdir: path.join(ROOT_DIR, "dist"),
    outExtension: { ".js": ".mjs" },
    bundle: true,
    platform: "node",
    target: "node26",
    format: "esm",
    sourcemap: true,
    treeShaking: true,
    logLevel: "info",
    plugins: [externalizeRuntimeDepsPlugin],
  });

  console.log(
    `Built ${ENTRY_POINTS.length} backend production entrypoints to dist/*.mjs in ${Date.now() - start}ms`,
  );
}

main().catch((err) => {
  console.error("Backend production build failed:", err);
  process.exit(1);
});
