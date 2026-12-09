/**
 * @file lazyPdf.ts
 * @description Dynamically imports jsPDF and jspdf-autotable on user export actions to keep initial route chunks lean.
 * @module @atlas/frontend/utils/lazyPdf
 */

export async function loadPdfLibraries() {
  const [{ jsPDF }, { default: autoTable }] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  return { jsPDF, autoTable };
}
