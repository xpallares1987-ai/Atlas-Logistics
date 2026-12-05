export interface ApiCall {
  file: string;
  line: number;
  /** null when the method cannot be read statically (only the path is checked). */
  method: string | null;
  path: string;
  raw: string;
}

export interface BackendRoute {
  method: string;
  url: string;
}

export interface ApiContractMismatch extends ApiCall {
  kind: "unknown-path" | "method-not-allowed";
  allowed: string[];
}

export interface ApiContractResult {
  checked: number;
  mismatches: ApiContractMismatch[];
}

export const HTTP_METHODS: string[];

export function normalizePath(raw: string): string;

export function extractApiCalls(source: string, file?: string): ApiCall[];

export function listFrontendFiles(rootDir?: string): string[];

export function compareContracts(
  calls: ApiCall[],
  routes: BackendRoute[],
): ApiContractResult;

export function loadBackendRoutes(rootDir?: string): BackendRoute[];

export function checkApiContracts(options?: {
  rootDir?: string;
  routes?: BackendRoute[];
  files?: string[];
}): ApiContractResult & { routeCount: number };
