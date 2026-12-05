/**
 * @file schemas.ts
 * @description Shared OpenAPI schemas and route tags for FuelEU Maritime and EU ETS endpoints.
 * @module @atlas/api/modules/fueleu/schemas
 * @see {@link docs/adr/0020-modular-frontend-decomposition-and-naming-standards.md}
 */

import {
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "../../routes/openapi.schemas.js";

export const FUELEU_TAG = ["FuelEU Maritime & EU ETS"] as const;

export const CALCULATE_FUELEU_SCHEMA = {
  tags: [...FUELEU_TAG],
  summary:
    "Simulate FuelEU Maritime Well-to-Wake GHG intensity, compliance balance, and penalty exposure",
  body: openApiObject({
    reportingYear: { type: "number" },
    fuelConsumptions: { type: "array", items: OPENAPI_FLEXIBLE_OBJECT_SCHEMA },
    fuelCode: { type: "string" },
    consumedTonnes: { type: "number" },
    opsElectricityKwh: { type: "number" },
  }),
  response: {
    200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
    ...buildErrorResponses([400, 401, 403, 500]),
  },
};

export const CALCULATE_ETS_SCHEMA = {
  tags: [...FUELEU_TAG],
  summary:
    "Simulate EU ETS Maritime carbon allowance liability and Green BAF surcharge per TEU",
  body: openApiObject({
    co2EmissionsTonnes: { type: "number" },
    co2Tonnes: { type: "number" },
    ch4EmissionsTonnes: { type: "number" },
    ch4Tonnes: { type: "number" },
    n2oEmissionsTonnes: { type: "number" },
    n2oTonnes: { type: "number" },
    scope: { type: "string" },
    geographicScope: { type: "string" },
    euaPriceEurPerTonne: { type: "number" },
    euaPriceEur: { type: "number" },
    carriedTeus: { type: "number" },
    fueleuPenaltyEur: { type: "number" },
  }),
  response: {
    200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
    ...buildErrorResponses([400, 401, 403, 500]),
  },
};

export const UPDATE_VOYAGE_STATUS_SCHEMA = {
  tags: [...FUELEU_TAG],
  summary: "Update marine voyage verification status and lead auditor verifier",
  params: OPENAPI_ID_PARAMS_SCHEMA,
  body: openApiObject({
    status: {
      type: "string",
      enum: ["PLANNED", "UNDERWAY", "COMPLETED_VERIFIED", "AUDITED_THETIS"],
    },
    leadAuditorVerifier: { type: "string" },
  }),
  response: {
    200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
    ...buildErrorResponses([400, 401, 403, 404, 500]),
  },
};
