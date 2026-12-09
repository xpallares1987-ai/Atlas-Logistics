export declare const IGNORED_DIRS: Set<string>;
export declare function collectSourceFiles(
  dirPath: string,
  results?: string[],
): string[];
export interface InnerHtmlViolation {
  file: string;
  line: number;
  rule: string;
  snippet: string;
}
export declare function scanFile(filePath: string): InnerHtmlViolation[];
