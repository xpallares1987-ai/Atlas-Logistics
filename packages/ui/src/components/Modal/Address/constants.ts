/**
 * @file constants.ts
 * @description Address type catalog (25-code canonical taxonomy) and contact role options for the address modal.
 * @module @atlas/ui/components/Modal/Address/constants
 * @see ../Address.tsx
 */

export const ADDRESS_TYPES = [
  {
    value: "MCC",
    label: "MCC — Main Customer Company (Cliente / BCO / Cargador)",
  },
  { value: "OCA", label: "OCA — Ocean Carrier (Naviera / Línea Marítima)" },
  { value: "ACA", label: "ACA — Airline Carrier (Aerolínea de Carga)" },
  { value: "RCA", label: "RCA — Rail Carrier (Operador Ferroviario)" },
  {
    value: "CLA",
    label: "CLA — Carrier Line Agency (Agencia Consignataria Naviera)",
  },
  {
    value: "CBA",
    label: "CBA — Customs Broker Agency (Agencia de Aduanas / OEA)",
  },
  {
    value: "OAG",
    label: "OAG — Representative Agent Origin (Agente en Origen)",
  },
  {
    value: "DAG",
    label: "DAG — Representative Agent Destination (Agente en Destino)",
  },
  {
    value: "FFC",
    label: "FFC — Freight Forwarding Company (Transitario / NVOCC)",
  },
  {
    value: "SPT",
    label: "SPT — Seaport Terminal (Terminal Portuaria Marítima)",
  },
  {
    value: "RST",
    label: "RST — Railway Station Terminal (Terminal Ferroviaria)",
  },
  {
    value: "OIC",
    label: "OIC — Inland Container Terminal Origin (Depósito Origen)",
  },
  {
    value: "DIC",
    label: "DIC — Inland Container Terminal Destination (Depósito Destino)",
  },
  {
    value: "OEW",
    label: "OEW — External Warehouse Origin (Almacén Externo 3PL Origen)",
  },
  {
    value: "DEW",
    label: "DEW — External Warehouse Destination (Almacén Externo 3PL Destino)",
  },
  {
    value: "OWO",
    label: "OWO — Owned Warehouse Origin (Almacén Propio Origen)",
  },
  {
    value: "DWO",
    label: "DWO — Owned Warehouse Destination (Almacén Propio Destino)",
  },
  {
    value: "OHA",
    label: "OHA — Haulier Origin (Transportista Acarreo Origen)",
  },
  {
    value: "DHA",
    label: "DHA — Haulier Destination (Transportista Acarreo Destino)",
  },
  { value: "INS", label: "INS — Insurance (Aseguradora Marítima / P&I)" },
  {
    value: "PLL",
    label: "PLL — Place of Loading Location (Lugar / Instalación de Carga)",
  },
  {
    value: "PDL",
    label: "PDL — Place of Delivery Location (Lugar / Instalación de Entrega)",
  },
  {
    value: "POL",
    label: "POL — Port of Loading (Puerto / Aeropuerto de Carga)",
  },
  {
    value: "POD",
    label: "POD — Port of Discharge (Puerto / Aeropuerto de Descarga)",
  },
  {
    value: "TSP",
    label: "TSP — Transhipment Port (Puerto / Hub de Transbordo)",
  },
] as const;

export const CONTACT_ROLES = [
  { value: "OPERATIONS", label: "Operaciones Marítimas / Terrestres" },
  { value: "SALES", label: "Comercial / Ventas" },
  { value: "FINANCE_BILLING", label: "Facturación y Cobranzas" },
  { value: "CUSTOMS", label: "Aduanas y Despacho" },
  { value: "PORT_OPERATIONS", label: "Operaciones Portuarias / Muelle" },
  { value: "DISPATCH_TRACKING", label: "Tráfico y Seguimiento" },
  { value: "LEGAL_CLAIMS", label: "Legal y Siniestros (Claims)" },
  { value: "MANAGEMENT", label: "Dirección y Gerencia" },
] as const;
