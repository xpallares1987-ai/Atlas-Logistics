/**
 * @file download.ts
 * @description Saves a blob the app already holds as a file download.
 * @module @atlas/frontend/lib/download
 * @see docs/adr/0092-file-legs-documents-consolidations.md
 */

/** Downloads the blob under the given name through a temporary object URL. */
export function triggerBlobDownload(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // Revoking in the same task can cancel the download in Firefox and Safari.
  setTimeout(() => window.URL.revokeObjectURL(url), 0);
}
