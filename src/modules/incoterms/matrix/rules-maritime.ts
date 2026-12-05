/**
 * @file rules-maritime.ts
 * @description ICC Incoterms 2020 rules restricted to sea and inland waterway transport (FAS, FOB, CFR, CIF).
 * @module @atlas/backend/modules/incoterms/matrix/rules-maritime
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import type { IncotermCode, IncotermRuleDefinition } from "./types.js";

export type MaritimeIncotermCode = Extract<
  IncotermCode,
  "FAS" | "FOB" | "CFR" | "CIF"
>;

export const MARITIME_INCOTERM_RULES: Record<
  MaritimeIncotermCode,
  IncotermRuleDefinition
> = {
  FAS: {
    code: "FAS",
    name: "Free Alongside Ship / Franco al Costado del Buque",
    transportCategory: "MARITIME_ONLY",
    riskTransferPoint:
      "Al costado del buque en el muelle o barcaza del puerto de embarque designado.",
    costTransferPoint:
      "Al costado del buque en el puerto de embarque designado.",
    insuranceRequirement: "NONE",
    customsExportBy: "SELLER",
    customsImportBy: "BUYER",
    description:
      "Uso marítimo exclusivo para carga no contenedorizada o a granel. Entrega junto al buque.",
    stages: [
      {
        stage: "PACKAGING",
        name: "Embalaje y Verificación",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "LOADING_ORIGIN",
        name: "Carga en Origen",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "PRE_CARRIAGE",
        name: "Transporte Interior Origen",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "EXPORT_CUSTOMS",
        name: "Despacho de Exportación",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "ORIGIN_TERMINAL",
        name: "Manipulación Terminal Origen (OTHC)",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador (carga a bordo).",
      },
      {
        stage: "MAIN_CARRIAGE",
        name: "Flete Internacional Principal",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "INSURANCE",
        name: "Seguro de Carga",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador si lo desea.",
      },
      {
        stage: "DEST_TERMINAL",
        name: "Manipulación Terminal Destino (DTHC)",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "IMPORT_CUSTOMS",
        name: "Despacho de Importación y Aranceles",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "ON_CARRIAGE",
        name: "Transporte Interior Destino",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "UNLOADING_DEST",
        name: "Descarga en Destino",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
    ],
  },
  FOB: {
    code: "FOB",
    name: "Free on Board / Franco a Bordo",
    transportCategory: "MARITIME_ONLY",
    riskTransferPoint: "A bordo del buque en el puerto de embarque designado.",
    costTransferPoint: "A bordo del buque en el puerto de embarque designado.",
    insuranceRequirement: "NONE",
    customsExportBy: "SELLER",
    customsImportBy: "BUYER",
    description:
      "Regla marítima tradicional. El vendedor entrega estibada a bordo del buque. Si es contenedor, usar FCA.",
    stages: [
      {
        stage: "PACKAGING",
        name: "Embalaje y Verificación",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "LOADING_ORIGIN",
        name: "Carga en Origen",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "PRE_CARRIAGE",
        name: "Transporte Interior Origen",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "EXPORT_CUSTOMS",
        name: "Despacho de Exportación",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "ORIGIN_TERMINAL",
        name: "Manipulación Terminal Origen (OTHC)",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor (hasta estiba a bordo).",
      },
      {
        stage: "MAIN_CARRIAGE",
        name: "Flete Internacional Principal",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "INSURANCE",
        name: "Seguro de Carga",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador si lo desea.",
      },
      {
        stage: "DEST_TERMINAL",
        name: "Manipulación Terminal Destino (DTHC)",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "IMPORT_CUSTOMS",
        name: "Despacho de Importación y Aranceles",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "ON_CARRIAGE",
        name: "Transporte Interior Destino",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "UNLOADING_DEST",
        name: "Descarga en Destino",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
    ],
  },
  CFR: {
    code: "CFR",
    name: "Cost and Freight / Coste y Flete",
    transportCategory: "MARITIME_ONLY",
    riskTransferPoint: "A bordo del buque en el puerto de embarque en origen.",
    costTransferPoint:
      "En el puerto de destino convenido (flete marítimo pagado por el vendedor).",
    insuranceRequirement: "NONE",
    customsExportBy: "SELLER",
    customsImportBy: "BUYER",
    description:
      "El vendedor paga el flete marítimo, pero el riesgo se transfiere en origen una vez a bordo.",
    stages: [
      {
        stage: "PACKAGING",
        name: "Embalaje y Verificación",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "LOADING_ORIGIN",
        name: "Carga en Origen",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "PRE_CARRIAGE",
        name: "Transporte Interior Origen",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "EXPORT_CUSTOMS",
        name: "Despacho de Exportación",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "ORIGIN_TERMINAL",
        name: "Manipulación Terminal Origen (OTHC)",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "MAIN_CARRIAGE",
        name: "Flete Internacional Principal",
        costBearer: "SELLER",
        riskBearer: "BUYER",
        description: "Coste Vendedor, Riesgo Comprador tras carga a bordo.",
      },
      {
        stage: "INSURANCE",
        name: "Seguro de Carga",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador si lo desea.",
      },
      {
        stage: "DEST_TERMINAL",
        name: "Manipulación Terminal Destino (DTHC)",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador (salvo si incluido en flete).",
      },
      {
        stage: "IMPORT_CUSTOMS",
        name: "Despacho de Importación y Aranceles",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "ON_CARRIAGE",
        name: "Transporte Interior Destino",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "UNLOADING_DEST",
        name: "Descarga en Destino",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
    ],
  },
  CIF: {
    code: "CIF",
    name: "Cost, Insurance and Freight / Coste, Seguro y Flete",
    transportCategory: "MARITIME_ONLY",
    riskTransferPoint: "A bordo del buque en el puerto de embarque en origen.",
    costTransferPoint:
      "En el puerto de destino convenido (flete + seguro marítimo básico pagados por el vendedor).",
    insuranceRequirement: "MANDATORY_CLAUSE_C",
    customsExportBy: "SELLER",
    customsImportBy: "BUYER",
    description:
      "El vendedor paga el flete marítimo y seguro básico Institute Cargo Clauses (C) por el 110% del valor. Riesgo se transfiere a bordo en origen.",
    stages: [
      {
        stage: "PACKAGING",
        name: "Embalaje y Verificación",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "LOADING_ORIGIN",
        name: "Carga en Origen",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "PRE_CARRIAGE",
        name: "Transporte Interior Origen",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "EXPORT_CUSTOMS",
        name: "Despacho de Exportación",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "ORIGIN_TERMINAL",
        name: "Manipulación Terminal Origen (OTHC)",
        costBearer: "SELLER",
        riskBearer: "SELLER",
        description: "A cargo del vendedor.",
      },
      {
        stage: "MAIN_CARRIAGE",
        name: "Flete Internacional Principal",
        costBearer: "SELLER",
        riskBearer: "BUYER",
        description: "Coste Vendedor, Riesgo Comprador tras carga a bordo.",
      },
      {
        stage: "INSURANCE",
        name: "Seguro de Carga (Cláusula C)",
        costBearer: "SELLER",
        riskBearer: "BUYER",
        description: "Vendedor obligado a contratar seguro mínimo (ICC C).",
      },
      {
        stage: "DEST_TERMINAL",
        name: "Manipulación Terminal Destino (DTHC)",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador (salvo si pactado en flete).",
      },
      {
        stage: "IMPORT_CUSTOMS",
        name: "Despacho de Importación y Aranceles",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "ON_CARRIAGE",
        name: "Transporte Interior Destino",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
      {
        stage: "UNLOADING_DEST",
        name: "Descarga en Destino",
        costBearer: "BUYER",
        riskBearer: "BUYER",
        description: "A cargo del comprador.",
      },
    ],
  },
};
