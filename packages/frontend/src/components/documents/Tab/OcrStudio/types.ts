/**
 * @file types.ts
 * @description Props contract of the OCR Studio tab, shared with its panels.
 * @module @atlas/frontend/components/documents/Tab/OcrStudio/types
 * @see ../OcrStudio.tsx
 */

import type React from "react";
import type {
  CommercialInvoiceData,
  PackingListData,
  TransportDocumentData,
  CustomsDeclarationData,
  TripartiteCrossCheckResult,
} from "@atlas/shared";
import type {
  OcrAttachment,
  OcrAiProvenance,
} from "../../../../types/document-vault.types";

export interface DocumentOcrStudioTabProps {
  ocrDocType: "INVOICE" | "PACKING_LIST" | "TRANSPORT" | "DECLARATION";
  onOcrDocTypeChange: (
    type: "INVOICE" | "PACKING_LIST" | "TRANSPORT" | "DECLARATION",
  ) => void;
  ocrRawText: string;
  onOcrRawTextChange: (text: string) => void;
  isProcessingOcr: boolean;
  extractedInvoice: CommercialInvoiceData | null;
  extractedPackingList: PackingListData | null;
  extractedTransport: TransportDocumentData | null;
  extractedDeclaration: CustomsDeclarationData | null;
  crossCheckResult: TripartiteCrossCheckResult | null;
  ocrNotification: string | null;
  onClearNotification: () => void;
  ocrAttachment: OcrAttachment | null;
  ocrAiProvenance: OcrAiProvenance | null;
  shipmentsList: Array<{
    id: string;
    trackingNumber?: string;
    referenceNumber?: string;
    bookingId?: string;
    origin?: string;
    destination?: string;
    originPort?: string;
    destinationPort?: string;
  }>;
  selectedShipmentId: string;
  onSelectedShipmentIdChange: (id: string) => void;
  onAuditShipmentDocuments: (id: string) => void;
  onLoadPreset: (
    type: "INVOICE" | "PACKING_LIST" | "TRANSPORT" | "DECLARATION",
  ) => void;
  onOcrFileSelect: (e: React.ChangeEvent<HTMLInputElement>) => void;
  ocrFileInputRef: React.RefObject<HTMLInputElement>;
  onTriggerGeminiExtract: (forceLive: boolean) => void;
  onTriggerLocalExtract: () => void;
  onTriggerCrossCheck: () => void;
  onResetAll: () => void;
  copyToClipboard: (text: string) => void;
}
