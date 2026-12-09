import { motion, Variants } from "framer-motion";
import { FileText, ShieldCheck, Layers, Sparkles, Scan } from "lucide-react";
import { useDocumentVault } from "../hooks/useDocumentVault";

import {
  DocumentStudioTab,
  DocumentVaultTab,
  DocumentVerifyTab,
  DocumentOcrStudioTab,
  DocumentViewerModal,
} from "../components/documents/index";

const containerVariants: Variants = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.05 },
  },
};

const itemVariants: Variants = {
  hidden: { opacity: 0, y: 15 },
  show: {
    opacity: 1,
    y: 0,
    transition: { type: "spring", stiffness: 300, damping: 24 },
  },
};

export default function DocumentVaultModule() {
  const {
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
    getTypeIcon,
  } = useDocumentVault();

  return (
    <motion.div
      variants={containerVariants}
      initial="hidden"
      animate="show"
      className="p-6 max-w-[1600px] mx-auto flex flex-col gap-6"
    >
      {/* Top Hero Header */}
      <motion.div
        variants={itemVariants}
        className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 shadow-xl relative overflow-hidden"
      >
        <div className="absolute top-0 right-0 w-96 h-96 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 relative z-10">
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="p-2 rounded-xl bg-indigo-500/20 text-indigo-400">
                <FileText size={20} />
              </span>
              <span className="text-xs font-bold uppercase tracking-wider text-indigo-400">
                Gobernanza & Cumplimiento Normativo
              </span>
            </div>
            <h1 className="text-2xl font-black text-white">
              Bóveda Documental Legal & Centro de Emisión Digital
            </h1>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Generación de documentos de transporte internacional (B/L, CMR,
              AWB), sellado criptográfico SHA-256 e interoperabilidad con firma
              avanzada (SAT e.firma / WebCrypto).
            </p>
          </div>

          {/* Quick Metrics */}
          <div className="flex items-center gap-3">
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-white/5 flex flex-col items-center min-w-[100px]">
              <span className="text-slate-400 text-[10px] font-bold uppercase">
                Emitidos
              </span>
              <span className="text-white text-lg font-black font-mono">
                {documents.length}
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-white/5 flex flex-col items-center min-w-[100px]">
              <span className="text-emerald-400 text-[10px] font-bold uppercase">
                Firmados
              </span>
              <span className="text-emerald-400 text-lg font-black font-mono">
                {documents.filter((d) => d.status === "SIGNED").length}
              </span>
            </div>
            <div className="p-3.5 rounded-2xl bg-slate-950/80 border border-white/5 flex flex-col items-center min-w-[100px]">
              <span className="text-amber-400 text-[10px] font-bold uppercase">
                Plantillas
              </span>
              <span className="text-amber-400 text-lg font-black font-mono">
                {templates.length}
              </span>
            </div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 mt-8 border-t border-white/10 pt-4">
          <button
            onClick={() => setActiveTab("STUDIO")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === "STUDIO"
                ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/30"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <Sparkles size={16} />
            Centro de Emisión (Studio)
          </button>
          <button
            onClick={() => setActiveTab("VAULT")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === "VAULT"
                ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/30"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <Layers size={16} />
            Bóveda de Documentos ({documents.length})
          </button>
          <button
            onClick={() => setActiveTab("VERIFY")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === "VERIFY"
                ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/30"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <ShieldCheck size={16} />
            Verificador de Autenticidad SHA-256
          </button>
          <button
            onClick={() => setActiveTab("OCR_STUDIO")}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
              activeTab === "OCR_STUDIO"
                ? "bg-indigo-600 text-white shadow-lg shadow-indigo-600/30"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            }`}
          >
            <Scan size={16} />
            OCR Ingestion & Cross-Check Studio
          </button>
        </div>
      </motion.div>

      {/* TAB 1: EMISSION STUDIO */}
      {activeTab === "STUDIO" && (
        <DocumentStudioTab
          templates={templates}
          selectedType={selectedType}
          onSelectTemplate={handleSelectTemplate}
          formData={formData}
          onFormDataChange={setFormData}
          docReference={docReference}
          onDocReferenceChange={setDocReference}
          isGenerating={isGenerating}
          onGenerateDocument={handleGenerateDocument}
          getTypeIcon={getTypeIcon}
        />
      )}

      {/* TAB 2: VAULT LEDGER */}
      {activeTab === "VAULT" && (
        <DocumentVaultTab
          documents={documents}
          filteredDocuments={filteredDocuments}
          templates={templates}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          typeFilter={typeFilter}
          onTypeFilterChange={setTypeFilter}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          isLoadingDocs={isLoadingDocs}
          onRefresh={fetchDocuments}
          onOpenViewer={openViewerModal}
          onVerifyDocument={handleVerify}
          onFileUpload={handleFileUpload}
          isUploading={isUploading}
          fileInputRef={fileInputRef as React.RefObject<HTMLInputElement>}
          getTypeIcon={getTypeIcon}
        />
      )}

      {/* TAB 3: VERIFICATION */}
      {activeTab === "VERIFY" && (
        <DocumentVerifyTab
          verifyQuery={verifyQuery}
          onVerifyQueryChange={setVerifyQuery}
          verifyResult={verifyResult}
          isVerifying={isVerifying}
          onVerify={handleVerify}
        />
      )}

      {/* TAB 4: OCR INGESTION & TRIPARTITE CROSS-CHECK STUDIO */}
      {activeTab === "OCR_STUDIO" && (
        <DocumentOcrStudioTab
          ocrDocType={ocrDocType}
          onOcrDocTypeChange={setOcrDocType}
          ocrRawText={ocrRawText}
          onOcrRawTextChange={setOcrRawText}
          isProcessingOcr={isProcessingOcr}
          extractedInvoice={extractedInvoice}
          extractedPackingList={extractedPackingList}
          extractedTransport={extractedTransport}
          extractedDeclaration={extractedDeclaration}
          crossCheckResult={crossCheckResult}
          ocrNotification={ocrNotification}
          onClearNotification={() => setOcrNotification(null)}
          ocrAttachment={ocrAttachment}
          ocrAiProvenance={ocrAiProvenance}
          shipmentsList={shipmentsList}
          selectedShipmentId={selectedShipmentId}
          onSelectedShipmentIdChange={setSelectedShipmentId}
          onAuditShipmentDocuments={handleAuditShipmentDocuments}
          onLoadPreset={handleLoadPreset}
          onOcrFileSelect={handleOcrFileSelect}
          ocrFileInputRef={ocrFileInputRef as React.RefObject<HTMLInputElement>}
          onTriggerGeminiExtract={handleExtractGeminiMultimodal}
          onTriggerLocalExtract={handleExtractCurrent}
          onTriggerCrossCheck={handleRunCrossCheck}
          onResetAll={handleResetOcr}
          copyToClipboard={copyToClipboard}
        />
      )}

      {/* MODAL VIEWER & DIGITAL SIGNATURE */}
      <DocumentViewerModal
        doc={activeModalDoc}
        pdfUrl={modalPdfUrl}
        onClose={closeViewerModal}
        selectedSigner={selectedSigner}
        onSelectedSignerChange={setSelectedSigner}
        signerTitle={signerTitle}
        onSignerTitleChange={setSignerTitle}
        isSigning={isSigning}
        onSignDocument={handleSignDocument}
        copyToClipboard={copyToClipboard}
      />
    </motion.div>
  );
}
