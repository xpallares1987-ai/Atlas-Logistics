/**
 * @file uncefact-schemas.ts
 * @description Official UN/CEFACT XML schemas catalog (SCRDM, MMT-RDM, CII, and Customs).
 * @module @atlas/db/seeds/unece/uncefact-schemas
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export const OFFICIAL_UNCEFACT_XML_SCHEMAS = [
  {
    code: "CII",
    name: "Cross Industry Invoice (CII)",
    standardFamily: "SCRDM",
    releaseVersion: "D23B",
    rootElement: "rsm:CrossIndustryInvoice",
    namespaceUri:
      "urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["INVOIC", "COACSU"],
    applicableEntityTypes: [
      "MCC",
      "FFC",
      "OCA",
      "ACA",
      "RCA",
      "CBA",
      "OHA",
      "DHA",
    ],
    supportsLiveGenerator: true,
    description:
      "Official UN/CEFACT Cross Industry Invoice XML schema (EN 16931 European e-Invoicing / Factur-X / ZUGFeRD compliant).",
  },
  {
    code: "MMT_CONSIGNMENT",
    name: "Multimodal Transport Consignment (MMT-RDM)",
    standardFamily: "MMT-RDM",
    releaseVersion: "D23B",
    rootElement: "rsm:SupplyChainConsignment",
    namespaceUri:
      "urn:un:unece:uncefact:data:standard:MultimodalTransportReferenceDataModel:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["IFTMIN", "IFTMBC", "IFTSTA", "IFCSUM"],
    applicableEntityTypes: [
      "MCC",
      "FFC",
      "OCA",
      "ACA",
      "RCA",
      "CLA",
      "OAG",
      "DAG",
      "POL",
      "POD",
      "TSP",
      "PLL",
      "PDL",
    ],
    supportsLiveGenerator: true,
    description:
      "UN/CEFACT Multimodal Transport Reference Data Model XML consignment structure unifying Ocean, Air, Rail, and Road waybills.",
  },
  {
    code: "MMT_EBL",
    name: "Electronic Bill of Lading (eBL — MMT-RDM)",
    standardFamily: "MMT-RDM",
    releaseVersion: "D23B",
    rootElement: "rsm:MaritimeBillOfLading",
    namespaceUri:
      "urn:un:unece:uncefact:data:standard:MaritimeBillOfLading:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["IFTMIN", "IFTMCS"],
    applicableEntityTypes: ["OCA", "CLA", "FFC", "MCC", "POL", "POD", "TSP"],
    supportsLiveGenerator: false,
    description:
      "UN/CEFACT semantic eBL schema aligned with DCSA eBL 3.0 and UNCITRAL MLETR electronic transferable records.",
  },
  {
    code: "MMT_ECMR",
    name: "Electronic Road Consignment Note (e-CMR — MMT-RDM)",
    standardFamily: "MMT-RDM",
    releaseVersion: "D23B",
    rootElement: "rsm:RoadConsignmentNote",
    namespaceUri: "urn:un:unece:uncefact:data:standard:RoadConsignmentNote:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["IFTMIN", "IFTSTA"],
    applicableEntityTypes: [
      "OHA",
      "DHA",
      "PLL",
      "PDL",
      "OWO",
      "DWO",
      "OEW",
      "DEW",
    ],
    supportsLiveGenerator: false,
    description:
      "UN/CEFACT XML schema for electronic road freight CMR notes under the eFTI EU Regulation 2020/1056.",
  },
  {
    code: "CIDA",
    name: "Cross Industry Despatch Advice (CIDA)",
    standardFamily: "SCRDM",
    releaseVersion: "D23B",
    rootElement: "rsm:CrossIndustryDespatchAdvice",
    namespaceUri:
      "urn:un:unece:uncefact:data:standard:CrossIndustryDespatchAdvice:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["DESADV", "INSDES"],
    applicableEntityTypes: ["MCC", "PLL", "PDL", "OWO", "DWO", "OEW", "DEW"],
    supportsLiveGenerator: false,
    description:
      "UN/CEFACT XML Despatch Advice / Advance Shipping Notice (ASN) schema for warehouse & CFS receiving.",
  },
  {
    code: "CIO",
    name: "Cross Industry Order (CIO)",
    standardFamily: "SCRDM",
    releaseVersion: "D23B",
    rootElement: "rsm:CrossIndustryOrder",
    namespaceUri: "urn:un:unece:uncefact:data:standard:CrossIndustryOrder:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["ORDERS", "ORDCHG", "ORDRSP"],
    applicableEntityTypes: ["MCC", "FFC", "PLL", "PDL"],
    supportsLiveGenerator: false,
    description:
      "UN/CEFACT XML Purchase Order & Order Response schema linking upstream PO management to freight booking.",
  },
  {
    code: "CIQ",
    name: "Cross Industry Quotation (CIQ)",
    standardFamily: "SCRDM",
    releaseVersion: "D23B",
    rootElement: "rsm:CrossIndustryQuotation",
    namespaceUri:
      "urn:un:unece:uncefact:data:standard:CrossIndustryQuotation:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["QUOTES", "REQOTE"],
    applicableEntityTypes: ["FFC", "OCA", "ACA", "RCA", "MCC"],
    supportsLiveGenerator: false,
    description:
      "UN/CEFACT XML commercial quotation & RFQ response schema for freight tenders and rate offers.",
  },
  {
    code: "CIR",
    name: "Cross Industry Remittance Advice (CIR)",
    standardFamily: "SCRDM",
    releaseVersion: "D23B",
    rootElement: "rsm:CrossIndustryRemittanceAdvice",
    namespaceUri:
      "urn:un:unece:uncefact:data:standard:CrossIndustryRemittanceAdvice:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["REMADV", "PAYORD"],
    applicableEntityTypes: ["MCC", "FFC", "OAG", "DAG", "OCA"],
    supportsLiveGenerator: false,
    description:
      "UN/CEFACT XML payment remittance & inter-agent settlement reconciliation schema.",
  },
  {
    code: "DGD",
    name: "Dangerous Goods Declaration (UN/CEFACT BRS)",
    standardFamily: "MMT-RDM",
    releaseVersion: "D23B",
    rootElement: "rsm:DangerousGoodsDeclaration",
    namespaceUri:
      "urn:un:unece:uncefact:data:standard:DangerousGoodsDeclaration:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["IFTDGN", "DGRECA", "IFTIAG"],
    applicableEntityTypes: ["MCC", "PLL", "FFC", "OCA", "ACA", "RCA", "SPT"],
    supportsLiveGenerator: false,
    description:
      "UN/CEFACT XML dangerous goods declaration aligned with IMDG Code, ADR, RID, and IATA DGR.",
  },
  {
    code: "CUSDEC_XML",
    name: "Single Window Customs Declaration (WCO / UN/CEFACT)",
    standardFamily: "CUSTOMS",
    releaseVersion: "D23B",
    rootElement: "rsm:CustomsDeclaration",
    namespaceUri: "urn:un:unece:uncefact:data:standard:CustomsDeclaration:100",
    schemaUrl: "https://unece.org/trade/uncefact/xml-schemas",
    edifactEquivalents: ["CUSDEC", "CUSCAR", "CUSRES", "SANCRT"],
    applicableEntityTypes: ["CBA", "FFC", "POL", "POD", "SPT"],
    supportsLiveGenerator: false,
    description:
      "UN/CEFACT & WCO Data Model harmonized XML customs import/export/transit declaration.",
  },
] as const;
