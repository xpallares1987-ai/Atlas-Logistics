/**
 * @file rate-ingestion-csv.ts
 * @description CSV/TSV rate sheet parsing, column auto-detection, and canonical mapping options for RateIngestionModal.
 * @module @atlas/ui/components/utils
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

export interface ParsedRateRow {
  rowNumber: number;
  originRaw: string;
  destinationRaw: string;
  originLocode?: string;
  destinationLocode?: string;
  carrier: string;
  containerType: string;
  baseOceanFreight: number;
  baf: number;
  pss: number;
  thc: number;
  currency: string;
  serviceLine: string;
  transitDays: number;
  validFrom: string;
  validTo: string;
  status?: "NEW" | "UPDATE" | "SAME" | "INVALID";
  validationError?: string;
}

export const RATE_MAPPING_FIELDS = [
  {
    key: "origin",
    label: "Puerto de Carga (POL / Origen) *",
    required: true,
  },
  {
    key: "destination",
    label: "Puerto de Descarga (POD / Destino) *",
    required: true,
  },
  {
    key: "oceanFreight",
    label: "Flete Básico Marítimo (Base Rate) *",
    required: true,
  },
  {
    key: "containerType",
    label: "Tipo de Contenedor (20GP, 40HC)",
    required: false,
  },
  {
    key: "carrier",
    label: "Carrier / Naviera",
    required: false,
  },
  {
    key: "baf",
    label: "BAF (Bunker Surcharge)",
    required: false,
  },
  { key: "pss", label: "PSS (Peak Season)", required: false },
  {
    key: "thc",
    label: "THC (Gastos Terminales)",
    required: false,
  },
  {
    key: "transitDays",
    label: "Transit Time (Días)",
    required: false,
  },
  {
    key: "validTo",
    label: "Fecha de Vigencia / Validez",
    required: false,
  },
] as const;

export const UNLOCODE_PORT_OPTIONS = [
  { value: "ESBCN", label: "ESBCN - Barcelona, España" },
  { value: "ESVLC", label: "ESVLC - Valencia, España" },
  { value: "ESALG", label: "ESALG - Algeciras, España" },
  { value: "CNSHA", label: "CNSHA - Shanghai, China" },
  { value: "CNNGB", label: "CNNGB - Ningbo, China" },
  { value: "CNSZX", label: "CNSZX - Shenzhen (Yantian), China" },
  { value: "NLRTM", label: "NLRTM - Rotterdam, Países Bajos" },
  { value: "BEANR", label: "BEANR - Amberes, Bélgica" },
  { value: "DEHAM", label: "DEHAM - Hamburgo, Alemania" },
  { value: "SGSIN", label: "SGSIN - Singapur" },
  { value: "USNYC", label: "USNYC - Nueva York, EE.UU." },
  { value: "USLAX", label: "USLAX - Los Ángeles, EE.UU." },
  { value: "AEDXB", label: "AEDXB - Dubai / Jebel Ali, EAU" },
] as const;

export function parseRateCsvText(text: string): {
  headers: string[];
  rows: Record<string, string>[];
} {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) {
    throw new Error("El archivo no contiene suficientes filas de datos.");
  }

  const firstLine = lines[0];
  const delimiter = firstLine.includes(";")
    ? ";"
    : firstLine.includes("\t")
      ? "\t"
      : ",";

  const splitLine = (line: string) => {
    const result: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (c === '"') {
        inQuotes = !inQuotes;
      } else if (c === delimiter && !inQuotes) {
        result.push(cur.trim().replace(/^"|"$/g, ""));
        cur = "";
      } else {
        cur += c;
      }
    }
    result.push(cur.trim().replace(/^"|"$/g, ""));
    return result;
  };

  const headers = splitLine(lines[0]);
  const rows = lines.slice(1).map((line) => {
    const values = splitLine(line);
    const rowObj: Record<string, string> = {};
    headers.forEach((h, i) => {
      rowObj[h] = values[i] || "";
    });
    return rowObj;
  });

  return { headers, rows };
}

const COLUMN_SYNONYMS: Array<[string, string[]]> = [
  ["origin", ["pol", "origin", "puertoorigen", "origen", "loadingport"]],
  [
    "destination",
    ["pod", "destination", "puertodestino", "destino", "dischargeport"],
  ],
  ["carrier", ["carrier", "naviera", "linea", "shippingline"]],
  ["containerType", ["containertype", "equipo", "type", "size", "cntr"]],
  ["oceanFreight", ["oceanfreight", "baserate", "flete", "fletebase", "ocean"]],
  ["baf", ["baf", "fuel", "bunker"]],
  ["pss", ["pss", "peaksurcharge", "peakseason"]],
  ["thc", ["thc", "terminal", "handling"]],
  ["transitDays", ["transittime", "transitdays", "tt", "dias"]],
  ["validTo", ["validuntil", "validto", "validity", "vigencia"]],
];

export function detectRateColumnMapping(
  headers: string[],
  currentMapping: Record<string, string>,
): Record<string, string> {
  const mapping: Record<string, string> = { ...currentMapping };
  for (const h of headers) {
    const cleanH = h.toLowerCase().replace(/[\s\-_]+/g, "");
    for (const [key, keywords] of COLUMN_SYNONYMS) {
      if (!mapping[key] && keywords.some((s) => cleanH.includes(s))) {
        mapping[key] = h;
      }
    }
  }
  return mapping;
}
