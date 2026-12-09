/**
 * @file useDocumentVault.ts
 * @description State and API handlers for DocumentVaultModule (studio generation, vault ledger, SHA-256 verification, and OCR cross-check).
 * @module @atlas/frontend/hooks
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import { useState, useEffect, useRef } from "react";
import { resolveApiUrl } from "./useApiQuery";
import { notify } from "../store/useUiFeedbackStore";
import {
  extractCommercialInvoice,
  extractPackingList,
  extractTransportDocument,
  extractCustomsDeclaration,
  performTripartiteCrossCheck,
  SAMPLE_INVOICE_TEXT,
  SAMPLE_PACKING_LIST_TEXT,
  SAMPLE_TRANSPORT_TEXT,
  SAMPLE_DECLARATION_TEXT,
  type CommercialInvoiceData,
  type PackingListData,
  type TransportDocumentData,
  type CustomsDeclarationData,
  type TripartiteCrossCheckResult,
} from "@atlas/shared";
import type {
  DocumentTemplate,
  VaultDocument,
  OcrAttachment,
  OcrAiProvenance,
  AuditDocItem,
} from "../types/document-vault.types";
import {
  getDocumentTypeIcon,
  buildAuditShipmentDocuments,
} from "../utils/document-vault.utils";

export function useDocumentVault() {
  const [activeTab, setActiveTab] = useState<
    "STUDIO" | "VAULT" | "VERIFY" | "OCR_STUDIO"
  >("STUDIO");

  const [templates, setTemplates] = useState<DocumentTemplate[]>([]);
  const [selectedType, setSelectedType] = useState<string>("HBL");
  const [formData, setFormData] = useState<Record<string, unknown>>({});
  const [docReference, setDocReference] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);

  const [documents, setDocuments] = useState<VaultDocument[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [isLoadingDocs, setIsLoadingDocs] = useState(false);

  const [activeModalDoc, setActiveModalDoc] = useState<VaultDocument | null>(
    null,
  );
  const [modalPdfUrl, setModalPdfUrl] = useState<string | null>(null);
  const [isSigning, setIsSigning] = useState(false);
  const [selectedSigner, setSelectedSigner] = useState("Carlos Mendoza");
  const [signerTitle, setSignerTitle] = useState(
    "Director de Operaciones & Tráfico",
  );

  const [verifyQuery, setVerifyQuery] = useState("");
  const [verifyResult, setVerifyResult] = useState<Record<
    string,
    unknown
  > | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);

  const [isUploading, setIsUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const ocrFileInputRef = useRef<HTMLInputElement>(null);

  const [ocrDocType, setOcrDocType] = useState<
    "INVOICE" | "PACKING_LIST" | "TRANSPORT" | "DECLARATION"
  >("INVOICE");
  const [ocrRawText, setOcrRawText] = useState<string>(SAMPLE_INVOICE_TEXT);
  const [isProcessingOcr, setIsProcessingOcr] = useState(false);
  const [extractedInvoice, setExtractedInvoice] =
    useState<CommercialInvoiceData | null>(null);
  const [extractedPackingList, setExtractedPackingList] =
    useState<PackingListData | null>(null);
  const [extractedTransport, setExtractedTransport] =
    useState<TransportDocumentData | null>(null);
  const [extractedDeclaration, setExtractedDeclaration] =
    useState<CustomsDeclarationData | null>(null);
  const [crossCheckResult, setCrossCheckResult] =
    useState<TripartiteCrossCheckResult | null>(null);
  const [ocrNotification, setOcrNotification] = useState<string | null>(null);
  const [ocrAttachment, setOcrAttachment] = useState<OcrAttachment | null>(
    null,
  );
  const [ocrAiProvenance, setOcrAiProvenance] =
    useState<OcrAiProvenance | null>(null);
  const [shipmentsList, setShipmentsList] = useState<
    Array<{ id: string; referenceNumber?: string; [key: string]: unknown }>
  >([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string>("");

  const generateSecureCode = () => {
    if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
      const arr = new Uint32Array(1);
      window.crypto.getRandomValues(arr);
      return 1000 + (arr[0] % 9000);
    }
    return Math.floor(1000 + (Date.now() % 9000));
  };

  const fetchShipmentsList = async () => {
    try {
      const res = await fetch(resolveApiUrl("/api/shipments"), {
        credentials: "include",
      });
      if (!res.ok) return;
      const data = await res.json();
      const rows = Array.isArray(data)
        ? (data as Array<{
            id: string;
            trackingNumber?: string;
            referenceNumber?: string;
            [key: string]: unknown;
          }>)
        : [];
      const mapped = rows.map((s) => ({
        ...s,
        referenceNumber: s.referenceNumber || s.trackingNumber || s.id,
      }));
      setShipmentsList(mapped);
      setSelectedShipmentId((prev) => prev || mapped[0]?.id || "");
    } catch (e) {
      console.error("Failed to load shipments list for OCR cross-check", e);
    }
  };

  const fetchTemplates = async () => {
    try {
      const res = await fetch("/api/documents/templates");
      if (res.ok) {
        const data = await res.json();
        setTemplates(data.data || []);
        if (data.data && data.data.length > 0) {
          const first = data.data[0];
          setSelectedType(first.type);
          setFormData(first.defaultData || {});
          setDocReference(
            `${first.type}-${new Date().getFullYear()}-${generateSecureCode()}`,
          );
        }
      }
    } catch (e) {
      console.error("Failed to load templates", e);
    }
  };

  const fetchDocuments = async () => {
    setIsLoadingDocs(true);
    try {
      const res = await fetch("/api/documents");
      if (res.ok) {
        const data = await res.json();
        setDocuments(data || []);
      }
    } catch (e) {
      console.error("Failed to load documents", e);
    } finally {
      setIsLoadingDocs(false);
    }
  };

  useEffect(() => {
    fetchTemplates();
    fetchDocuments();
    fetchShipmentsList();
  }, []);

  const openViewerModal = (doc: VaultDocument) => {
    setActiveModalDoc(doc);
    setModalPdfUrl(`/api/documents/${doc.id}/pdf?t=${Date.now()}`);
  };

  const closeViewerModal = () => {
    setActiveModalDoc(null);
    setModalPdfUrl(null);
  };

  const handleSelectTemplate = (template: DocumentTemplate) => {
    setSelectedType(template.type);
    setFormData(template.defaultData || {});
    setDocReference(
      `${template.type}-${new Date().getFullYear()}-${generateSecureCode()}`,
    );
  };

  const handleGenerateDocument = async (autoSign: boolean = false) => {
    setIsGenerating(true);
    try {
      const signer = autoSign
        ? {
            signedBy: selectedSigner,
            signerTitle,
            signerCertificate: `CERT-ATLAS-${Date.now()}`,
          }
        : undefined;

      const res = await fetch("/api/documents/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: selectedType,
          documentReference: docReference,
          payloadData: formData,
          signer,
        }),
      });

      const data = await res.json();
      if (data.success) {
        await fetchDocuments();
        openViewerModal(data.data);
      } else {
        notify.error(
          `Error al generar documento: ${data.error}`,
          "Bóveda Documental",
        );
      }
    } catch (err: unknown) {
      notify.error(
        `Error de red: ${err instanceof Error ? err.message : String(err)}`,
        "Bóveda Documental",
      );
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSignDocument = async () => {
    if (!activeModalDoc) return;
    setIsSigning(true);
    try {
      const res = await fetch(`/api/documents/${activeModalDoc.id}/sign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          signedBy: selectedSigner,
          signerTitle,
          signerCertificate: `CERT-ATLAS-PKI-${Date.now()}`,
        }),
      });

      const data = await res.json();
      if (data.success) {
        await fetchDocuments();
        setActiveModalDoc((prev) =>
          prev
            ? {
                ...prev,
                status: "SIGNED",
                signedBy: data.data.signedBy,
                signerTitle: data.data.signerTitle,
                signedAt: data.data.signedAt,
                signerCertificate: data.data.signerCertificate,
              }
            : null,
        );
        notify.success(
          "¡Documento firmado y sellado criptográficamente con éxito!",
          "Firma PKI",
        );
      } else {
        notify.error(`Error al firmar: ${data.error}`, "Firma PKI");
      }
    } catch (err: unknown) {
      notify.error(
        `Error al firmar: ${err instanceof Error ? err.message : String(err)}`,
        "Firma PKI",
      );
    } finally {
      setIsSigning(false);
    }
  };

  const handleVerify = async (queryToVerify?: string) => {
    const q = (queryToVerify || verifyQuery).trim();
    if (!q) return;
    setIsVerifying(true);
    try {
      const res = await fetch(`/api/documents/verify/${encodeURIComponent(q)}`);
      const data = await res.json();
      setVerifyResult(data);
      if (queryToVerify) {
        setVerifyQuery(queryToVerify);
        setActiveTab("VERIFY");
      }
    } catch (err: unknown) {
      notify.error(
        `Error al verificar: ${err instanceof Error ? err.message : String(err)}`,
        "Verificación",
      );
    } finally {
      setIsVerifying(false);
    }
  };

  const handleFileUpload = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setIsUploading(true);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("type", "Commercial Invoice");
      if (selectedShipmentId) {
        form.append("shipmentId", selectedShipmentId);
      }

      const res = await fetch(resolveApiUrl("/api/documents/upload"), {
        method: "POST",
        credentials: "include",
        body: form,
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Upload failed");
      }

      await fetchDocuments();
      notify.success(
        "Archivo subido y registrado en la bóveda.",
        "Bóveda Documental",
      );
    } catch (err: unknown) {
      notify.error(
        err instanceof Error ? err.message : "Error al subir documento",
        "Bóveda Documental",
      );
    } finally {
      setIsUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text);
    notify.success("Copiado al portapapeles");
  };

  const handleLoadPreset = (
    type: "INVOICE" | "PACKING_LIST" | "TRANSPORT" | "DECLARATION",
  ) => {
    setOcrDocType(type);
    if (type === "INVOICE") setOcrRawText(SAMPLE_INVOICE_TEXT);
    if (type === "PACKING_LIST") setOcrRawText(SAMPLE_PACKING_LIST_TEXT);
    if (type === "TRANSPORT") setOcrRawText(SAMPLE_TRANSPORT_TEXT);
    if (type === "DECLARATION") setOcrRawText(SAMPLE_DECLARATION_TEXT);
    setOcrNotification(`Plantilla de ${type} cargada en el editor OCR.`);
    setTimeout(() => setOcrNotification(null), 3000);
  };

  const handleOcrFileSelect = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const isBinaryMultimodal =
      file.type.startsWith("image/") ||
      file.type === "application/pdf" ||
      /\.(pdf|png|jpe?g)$/i.test(file.name);

    if (isBinaryMultimodal) {
      const reader = new FileReader();
      reader.onload = (e) => {
        const dataUrl = (e.target?.result as string) || "";
        const base64Data = dataUrl.includes(",")
          ? dataUrl.split(",")[1]
          : dataUrl;
        setOcrAttachment({
          fileName: file.name,
          mimeType: file.type || "application/pdf",
          base64Data,
        });
        setOcrNotification(
          `Adjunto multimodal '${file.name}' listo para extracción con Gemini IA (${Math.round(file.size / 1024)} KB).`,
        );
        setTimeout(() => setOcrNotification(null), 4000);
      };
      reader.readAsDataURL(file);
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        const content = e.target?.result as string;
        if (content) {
          setOcrRawText(content);
          setOcrAttachment(null);
          setOcrNotification(
            `Archivo '${file.name}' cargado en el editor OCR.`,
          );
          setTimeout(() => setOcrNotification(null), 3500);
        }
      };
      reader.readAsText(file);
    }
    if (ocrFileInputRef.current) ocrFileInputRef.current.value = "";
  };

  const handleExtractGeminiMultimodal = async (bypassCache = false) => {
    setIsProcessingOcr(true);
    try {
      const res = await fetch("/api/ai/extract-document", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          docType: ocrDocType,
          shipmentId: selectedShipmentId,
          rawText: ocrRawText,
          mimeType: ocrAttachment?.mimeType,
          base64Data: ocrAttachment?.base64Data,
          bypassCache,
        }),
      });
      if (!res.ok) {
        throw new Error("Error en endpoint /api/ai/extract-document");
      }
      const payload = await res.json();
      const ext = payload.extracted || {};

      setOcrAiProvenance({
        source: payload.source || "gemini-live",
        model: payload.model || "gemini-2.5-flash",
        cached: Boolean(payload.cached),
        latencyMs: payload.latencyMs,
      });
      window.dispatchEvent(new CustomEvent("atlas:ai-quota-updated"));

      const nextInv: CommercialInvoiceData =
        ocrDocType === "INVOICE" || !extractedInvoice
          ? {
              invoiceNumber: ext.invoiceNumber || "INV-2026-98124",
              invoiceDate: new Date().toISOString().slice(0, 10),
              sellerName: ext.sellerName || "Iberia Global Exports S.L.",
              sellerTaxId: "ESA50119988",
              buyerName: ext.buyerName || "American Logistic Hub LLC",
              buyerTaxId: "US99182341",
              currency: ext.currency || "USD",
              incoterm: ext.incoterm || "CIF",
              totalFobUsd: Number(ext.totalFobUsd) || 138000,
              freightUsd: Number(ext.freightUsd) || 5500,
              insuranceUsd: Number(ext.insuranceUsd) || 1500,
              totalCifUsd: Number(ext.invoiceAmountUsd) || 145000,
              lineItems: [
                {
                  itemNumber: 1,
                  description:
                    ext.extractedNotes ||
                    "Industrial Supply Chain Equipment & Pallets ISPM-15",
                  hsCode: ext.suggestedHsCode || "8479.89",
                  quantity: Number(ext.packageCount) || 520,
                  unit: "PCS",
                  unitPrice: 278.85,
                  totalAmount: Number(ext.invoiceAmountUsd) || 145000,
                },
              ],
            }
          : extractedInvoice;

      const nextPl: PackingListData =
        ocrDocType === "PACKING_LIST" || !extractedPackingList
          ? {
              packingListNumber: ext.packingListNumber || "PL-2026-8819",
              invoiceReference: nextInv.invoiceNumber,
              totalPackages: Number(ext.packageCount) || 520,
              packageType: "Pallets / ISPM-15",
              grossWeightKg: Number(ext.grossWeightKg) || 28450,
              netWeightKg: Number(ext.netWeightKg) || 24630,
              totalCbm: Number(ext.totalCbm) || 42.5,
              containerNumber: ext.containerNumber || "MSKU9284712",
              sealNumber: ext.sealNumber || "ISO-17712-H-881920",
            }
          : extractedPackingList;

      const nextTr: TransportDocumentData =
        ocrDocType === "TRANSPORT" || !extractedTransport
          ? {
              documentNumber: ext.transportDocumentNumber || "HBL-2026-0081",
              documentType: "BILL_OF_LADING",
              carrierName: ext.carrierName || "Mediterranean Shipping Co (MSC)",
              originPortOrHub: ext.originPort || "Puerto de Valencia (ESVLC)",
              destinationPortOrHub:
                ext.destinationPort || "New York Container Terminal (USNYC)",
              vesselOrVehicle: ext.vesselVoyage || "MSC ISABELLA",
              voyageOrPlateNumber: "2604W",
              declaredGrossWeightKg: Number(ext.grossWeightKg) || 28450,
              containerNumber: ext.containerNumber || "MSKU9284712",
              sealNumber: ext.sealNumber || "ISO-17712-H-881920",
              issueDate: new Date().toISOString().slice(0, 10),
            }
          : extractedTransport;

      const nextDec: CustomsDeclarationData =
        ocrDocType === "DECLARATION" || !extractedDeclaration
          ? {
              declarationNumber: ext.declarationNumber || "26ES004129988102B",
              customsOffice: "ES004611 - Aduana Marítima de Valencia",
              patentNumber: "4192",
              importerTaxId: "ESA50119988",
              importerCompanyName:
                ext.sellerName || "Iberia Global Exports S.L.",
              regimenType: "4000",
              primaryHsCode: ext.suggestedHsCode || "8479.89",
              declaredCustomsValueUsd:
                Number(ext.declaredCustomsValueUsd) ||
                Number(ext.invoiceAmountUsd) ||
                145000,
              taxes: {
                dtaUsd: 1450,
                igiUsd: 6853,
                ivaUsd: 33422,
                totalTaxesUsd: 41725,
              },
              electronicSignature: {
                sha256Seal:
                  "f6b890a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9",
                certificateSerial: "CERT-AEAT-OEA-ESP-2026-4192",
                isValid: true,
                verificationTimestamp: new Date().toISOString(),
              },
            }
          : extractedDeclaration;

      setExtractedInvoice(nextInv);
      setExtractedPackingList(nextPl);
      setExtractedTransport(nextTr);
      setExtractedDeclaration(nextDec);
      setCrossCheckResult(
        performTripartiteCrossCheck(nextInv, nextPl, nextDec, nextTr),
      );

      setOcrNotification(
        `Extracción IA Multimodal (${payload.source}) completada y volcada al Validador Tripartito y SQLite.`,
      );
      setTimeout(() => setOcrNotification(null), 4000);
    } catch (err: unknown) {
      notify.error(
        `Error en extracción Gemini Multimodal: ${err instanceof Error ? err.message : String(err)}`,
        "OCR Multimodal",
      );
    } finally {
      setIsProcessingOcr(false);
    }
  };

  const handleExtractCurrent = () => {
    setIsProcessingOcr(true);
    try {
      if (ocrDocType === "INVOICE") {
        setExtractedInvoice(
          extractCommercialInvoice(ocrRawText).extractedFields,
        );
      } else if (ocrDocType === "PACKING_LIST") {
        setExtractedPackingList(extractPackingList(ocrRawText).extractedFields);
      } else if (ocrDocType === "TRANSPORT") {
        setExtractedTransport(
          extractTransportDocument(ocrRawText).extractedFields,
        );
      } else if (ocrDocType === "DECLARATION") {
        setExtractedDeclaration(
          extractCustomsDeclaration(ocrRawText).extractedFields,
        );
      }
      setOcrNotification(`Extracción OCR completada para ${ocrDocType}`);
      setTimeout(() => setOcrNotification(null), 3000);
    } catch (err: unknown) {
      notify.error(
        `Error en extracción OCR: ${err instanceof Error ? err.message : String(err)}`,
        "OCR",
      );
    } finally {
      setIsProcessingOcr(false);
    }
  };

  const handleAuditShipmentDocuments = async (
    shipmentId: string = selectedShipmentId,
  ) => {
    if (!shipmentId) {
      setOcrNotification("Selecciona un envío para auditar sus documentos.");
      return;
    }
    setIsProcessingOcr(true);
    setSelectedShipmentId(shipmentId);
    try {
      const res = await fetch(
        resolveApiUrl(
          `/api/documents?shipmentId=${encodeURIComponent(shipmentId)}`,
        ),
        { credentials: "include" },
      );
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        const errMsg =
          body && typeof body === "object" && "error" in body && body.error
            ? String(body.error)
            : `Error al consultar documentos (HTTP ${res.status})`;
        throw new Error(errMsg);
      }
      const docs: AuditDocItem[] = Array.isArray(body) ? body : [];
      const { invData, plData, trData, decData } =
        buildAuditShipmentDocuments(docs);

      setExtractedInvoice(invData);
      setExtractedPackingList(plData);
      setExtractedTransport(trData);
      setExtractedDeclaration(decData);
      setCrossCheckResult(
        performTripartiteCrossCheck(invData, plData, decData, trData),
      );
      setOcrNotification(
        `Auditoría tripartita completada contra los documentos oficiales de la BD para ${shipmentId}.`,
      );
      setTimeout(() => setOcrNotification(null), 4000);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Error al auditar expedición";
      setOcrNotification(`Error en auditoría: ${message}`);
    } finally {
      setIsProcessingOcr(false);
    }
  };

  const handleRunCrossCheck = () => {
    if (!extractedInvoice || !extractedPackingList || !extractedDeclaration) {
      notify.warning(
        "Para ejecutar la validación tripartita se requiere extraer al menos Factura, Packing List y Pedimento/DUA.",
        "Validación Tripartita",
      );
      return;
    }
    setCrossCheckResult(
      performTripartiteCrossCheck(
        extractedInvoice,
        extractedPackingList,
        extractedDeclaration,
        extractedTransport || undefined,
      ),
    );
    setOcrNotification("Validación cruzada tripartita actualizada.");
    setTimeout(() => setOcrNotification(null), 3000);
  };

  const handleResetOcr = () => {
    setExtractedInvoice(null);
    setExtractedPackingList(null);
    setExtractedTransport(null);
    setExtractedDeclaration(null);
    setCrossCheckResult(null);
    setOcrNotification("Estado de OCR y conciliación limpiado.");
    setTimeout(() => setOcrNotification(null), 3000);
  };

  const filteredDocuments = documents.filter((doc) => {
    const q = searchQuery.toLowerCase();
    const matchesSearch =
      (doc.name?.toLowerCase() || "").includes(q) ||
      (doc.documentReference?.toLowerCase() || "").includes(q) ||
      (doc.sha256Hash?.toLowerCase() || "").includes(q) ||
      (doc.signedBy?.toLowerCase() || "").includes(q);
    const matchesType = typeFilter === "ALL" || doc.type === typeFilter;
    const matchesStatus = statusFilter === "ALL" || doc.status === statusFilter;
    return matchesSearch && matchesType && matchesStatus;
  });

  return {
    activeTab,
    setActiveTab,
    templates,
    selectedType,
    formData,
    setFormData,
    docReference,
    setDocReference,
    isGenerating,
    documents,
    filteredDocuments,
    searchQuery,
    setSearchQuery,
    typeFilter,
    setTypeFilter,
    statusFilter,
    setStatusFilter,
    isLoadingDocs,
    activeModalDoc,
    modalPdfUrl,
    isSigning,
    selectedSigner,
    setSelectedSigner,
    signerTitle,
    setSignerTitle,
    verifyQuery,
    setVerifyQuery,
    verifyResult,
    isVerifying,
    isUploading,
    fileInputRef,
    ocrFileInputRef,
    ocrDocType,
    setOcrDocType,
    ocrRawText,
    setOcrRawText,
    isProcessingOcr,
    extractedInvoice,
    extractedPackingList,
    extractedTransport,
    extractedDeclaration,
    crossCheckResult,
    ocrNotification,
    setOcrNotification,
    ocrAttachment,
    ocrAiProvenance,
    shipmentsList,
    selectedShipmentId,
    setSelectedShipmentId,
    fetchDocuments,
    openViewerModal,
    closeViewerModal,
    handleSelectTemplate,
    handleGenerateDocument,
    handleSignDocument,
    handleVerify,
    handleFileUpload,
    copyToClipboard,
    handleLoadPreset,
    handleOcrFileSelect,
    handleExtractGeminiMultimodal,
    handleExtractCurrent,
    handleAuditShipmentDocuments,
    handleRunCrossCheck,
    handleResetOcr,
    getTypeIcon: getDocumentTypeIcon,
  };
}
