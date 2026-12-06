/**
 * @file xml-utils.ts
 * @description XML entity escaping, linear XML block extraction (ReDoS-free),
 * SWIFT date normalization, and fixed-point currency amount formatting.
 * @module @atlas/scm/engines/swift-iso20022/xml-utils
 * @see {@link docs/adr/0040-financial-settlement-automated-clearing-and-outbox-event-bus.md}
 */

// ============================================================================
// 1. XML ENCODING & SECURITY UTILITIES
// ============================================================================

/**
 * Escapes XML special characters according to W3C XML 1.0 specification.
 */
export function escapeXml(str: string): string {
  if (!str) return "";
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Normalizes SWIFT YYMMDD date format to ISO-8601 YYYY-MM-DD.
 * Assumes 20xx century for years 00-79, 19xx for 80-99.
 */
export function parseSwiftDate(yymmdd: string): string {
  const clean = yymmdd.replace(/\D/g, "");
  if (clean.length !== 6) return new Date().toISOString().slice(0, 10);

  const yy = parseInt(clean.slice(0, 2), 10);
  const mm = clean.slice(2, 4);
  const dd = clean.slice(4, 6);
  const century = yy < 80 ? "20" : "19";

  return `${century}${clean.slice(0, 2)}-${mm}-${dd}`;
}

/**
 * Formats monetary amounts for ISO 20022 XML (two decimals fixed point).
 */
export function formatXmlAmount(amount: number): string {
  return amount.toFixed(2);
}

/**
 * Safely extracts an XML block between `<tag>` and `</tag>` using linear index search (zero ReDoS).
 */
export function extractXmlBlock(
  source: string,
  tagName: string,
): string | null {
  const openTag = `<${tagName}>`;
  const closeTag = `</${tagName}>`;
  const startIdx = source.indexOf(openTag);
  if (startIdx === -1) return null;
  const contentStart = startIdx + openTag.length;
  const endIdx = source.indexOf(closeTag, contentStart);
  if (endIdx === -1) return null;
  return source.substring(contentStart, endIdx);
}

/**
 * Safely extracts all XML blocks between `<tag>` and `</tag>` using linear index search (zero ReDoS).
 */
export function extractAllXmlBlocks(source: string, tagName: string): string[] {
  const blocks: string[] = [];
  const openTag = `<${tagName}>`;
  const closeTag = `</${tagName}>`;
  let searchPos = 0;
  while (searchPos < source.length) {
    const startIdx = source.indexOf(openTag, searchPos);
    if (startIdx === -1) break;
    const contentStart = startIdx + openTag.length;
    const endIdx = source.indexOf(closeTag, contentStart);
    if (endIdx === -1) break;
    blocks.push(source.substring(contentStart, endIdx));
    searchPos = endIdx + closeTag.length;
  }
  return blocks;
}
