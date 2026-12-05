export interface FileSizeViolation {
  file: string;
  fileName: string;
  lines: number;
  limit: number;
  excess: number;
}

export interface ScanFileSizesResult {
  scannedCount: number;
  violations: FileSizeViolation[];
  passed: boolean;
}

export interface ScanFileSizesOptions {
  targetDir: string;
  maxLines?: number;
  extensions?: string[];
  exclude?: string[];
}

export interface FileSizeAllowlist {
  maxLines: number;
  warnLines?: number;
  files: Record<string, number>;
}

export interface FileSizeProblem {
  file: string;
  kind: "over-limit" | "grew" | "stale-entry";
  lines: number | null;
  allowed: number | null;
  message: string;
}

export interface FileSizeWarning {
  file: string;
  lines: number;
  message: string;
}

export interface RepositoryFileSizeResult {
  scannedCount: number;
  maxLines: number;
  warnLines: number;
  problems: FileSizeProblem[];
  warnings: FileSizeWarning[];
  allowlisted: Array<{ file: string; lines: number; allowed: number }>;
  passed: boolean;
}

export const DEFAULT_MAX_LINES: number;
export const DEFAULT_WARN_LINES: number;
export const SOURCE_EXTENSIONS: string[];

export function countFileLines(filePath: string): number;

export function scanFileSizes(
  options: ScanFileSizesOptions,
): ScanFileSizesResult;

export function listSourceFiles(rootDir: string): string[];

export function loadAllowlist(allowlistPath?: string): FileSizeAllowlist;

export function checkRepositoryFileSizes(options?: {
  rootDir?: string;
  allowlist?: FileSizeAllowlist;
  files?: string[];
}): RepositoryFileSizeResult;
