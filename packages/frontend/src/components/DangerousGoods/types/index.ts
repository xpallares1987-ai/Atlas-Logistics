/**
 * @file index.ts
 * @description Types, tab definitions, and canonical UN dangerous goods catalog data.
 * @module @atlas/frontend/components/DangerousGoods/types
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export interface DgShipmentRecord {
  id: string;
  shipmentReference: string;
  transportMode: string;
  carrierName: string;
  vesselOrFlightOrVehiclePlate: string;
  originPortOrLocation: string;
  destinationPortOrLocation: string;
  shipperName: string;
  consigneeName: string;
  emergencyContactPhone: string;
  aircraftType: string;
  totalPackages: number;
  totalNetQuantityKg: number;
  totalGrossMassKg: number;
  segregationStatus: string;
  status: string;
}

export interface UnCatalogItem {
  unNumber: string;
  properShippingName: string;
  technicalName: string;
  primaryClass: string;
  packingGroup: string;
  flashPoint: number | null;
  isMarinePollutant: boolean;
  emsFire: string;
  emsSpillage: string;
  kemler: string;
  tunnel: string;
  adrCategory: number;
  lqLimit: string;
}

export const UN_CATALOG_DATA: UnCatalogItem[] = [
  {
    unNumber: "UN 1203",
    properShippingName: "GASOLINE",
    technicalName: "Gasolina Auto Octanaje 95",
    primaryClass: "3",
    packingGroup: "PG II",
    flashPoint: -45,
    isMarinePollutant: true,
    emsFire: "F-E",
    emsSpillage: "S-E",
    kemler: "33",
    tunnel: "D/E",
    adrCategory: 2,
    lqLimit: "1.0 L",
  },
  {
    unNumber: "UN 1789",
    properShippingName: "HYDROCHLORIC ACID",
    technicalName: "Ácido Clorhídrico 37%",
    primaryClass: "8",
    packingGroup: "PG II",
    flashPoint: null,
    isMarinePollutant: false,
    emsFire: "F-A",
    emsSpillage: "S-B",
    kemler: "80",
    tunnel: "E",
    adrCategory: 2,
    lqLimit: "1.0 L",
  },
  {
    unNumber: "UN 1993",
    properShippingName: "FLAMMABLE LIQUID, N.O.S.",
    technicalName: "Etanol e Isopropanol",
    primaryClass: "3",
    packingGroup: "PG III",
    flashPoint: 24,
    isMarinePollutant: false,
    emsFire: "F-E",
    emsSpillage: "S-E",
    kemler: "30",
    tunnel: "D/E",
    adrCategory: 3,
    lqLimit: "5.0 L",
  },
  {
    unNumber: "UN 3480",
    properShippingName: "LITHIUM ION BATTERIES",
    technicalName: "Baterías recargables Ion-Litio 150 Wh",
    primaryClass: "9",
    packingGroup: "NONE",
    flashPoint: null,
    isMarinePollutant: false,
    emsFire: "F-A",
    emsSpillage: "S-I",
    kemler: "90",
    tunnel: "E",
    adrCategory: 2,
    lqLimit: "0 (No permitida)",
  },
  {
    unNumber: "UN 3082",
    properShippingName: "ENVIRONMENTALLY HAZARDOUS SUBSTANCE, LIQUID, N.O.S.",
    technicalName: "Biocida industrial",
    primaryClass: "9",
    packingGroup: "PG III",
    flashPoint: null,
    isMarinePollutant: true,
    emsFire: "F-A",
    emsSpillage: "S-F",
    kemler: "90",
    tunnel: "-",
    adrCategory: 3,
    lqLimit: "5.0 L",
  },
  {
    unNumber: "UN 1072",
    properShippingName: "OXYGEN, COMPRESSED",
    technicalName: "Oxígeno medicinal comprimido",
    primaryClass: "2.2 (5.1)",
    packingGroup: "NONE",
    flashPoint: null,
    isMarinePollutant: false,
    emsFire: "F-C",
    emsSpillage: "S-W",
    kemler: "25",
    tunnel: "E",
    adrCategory: 3,
    lqLimit: "120 mL",
  },
];

export type DangerousGoodsTabId =
  | "catalog_segregation"
  | "exemptions_adr"
  | "declarations"
  | "stowage_checker"
  | "marine_pollutant_spill";

export const VALID_DG_TABS: readonly DangerousGoodsTabId[] = [
  "catalog_segregation",
  "exemptions_adr",
  "declarations",
  "stowage_checker",
  "marine_pollutant_spill",
];
