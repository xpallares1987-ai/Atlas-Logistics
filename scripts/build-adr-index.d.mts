export interface AdrRecord {
  number: string;
  fileName: string;
  page: string;
  title: string;
  status: string;
  date: string | null;
  dateInferred?: boolean;
}

export const WIKI_PAGE_OVERRIDES: Record<string, string>;

export function wikiPageName(fileName: string): string;

export function readField(lines: string[], field: string): string | null;

export function parseTitle(lines: string[]): string | null;

export function parseAdr(fileName: string, content: string): AdrRecord | null;

export function gitAddedDate(filePath: string): string | null;

export function collectAdrs(
  adrDir: string,
  options?: { resolveDate?: (filePath: string) => string | null },
): AdrRecord[];

export function findDuplicateNumbers(adrs: AdrRecord[]): string[];

export function renderAdrIndex(adrs: AdrRecord[]): string;
