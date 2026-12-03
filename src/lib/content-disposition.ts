/**
 * @file content-disposition.ts
 * @description Builds a safe Content-Disposition value from a caller-supplied
 * reference, so quotes, semicolons or path characters cannot change the header.
 */

/** Keeps letters, digits, dot, dash and underscore; caps the stem at 80 chars. */
export function safeFilenameStem(raw: unknown, fallback = "document"): string {
  const stem = String(raw ?? "")
    .replace(/[^A-Za-z0-9._-]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, 80);
  return stem || fallback;
}

export function attachmentDisposition(
  prefix: string,
  reference: unknown,
  extension: string,
): string {
  return `attachment; filename="${prefix}${safeFilenameStem(reference)}.${extension}"`;
}
