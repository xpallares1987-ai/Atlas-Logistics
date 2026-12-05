/**
 * @file addresses.routes.ts
 * @description Master logistics addresses directory, Corporate Groups hierarchy, contacts management, and geocoding.
 * @module @atlas/api/routes/addresses
 * @see {@link docs/adr/0022-enterprise-freight-forwarding-organization-schema-and-governance.md}
 */

import { FastifyPluginAsync } from "fastify";
import {
  listEnterpriseGroupsHandler,
  handleUnlocodeLookup,
  handleAddressAutocomplete,
  handleAddressGeocode,
  handleListAddressTypes,
  handleCreateCorporateGroup,
  handleAssignCorporateGroup,
} from "./addresses/master-handlers.js";
import {
  handleListAddresses,
  handleGetAddressById,
  handleDeleteAddress,
} from "./addresses/query-handlers.js";
import {
  handleCreateAddress,
  handleUpdateAddress,
} from "./addresses/mutation-handlers.js";
import { refuseTenantBoundCaller } from "../lib/tenancy/operator-only.js";
import {
  OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
  OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
  OPENAPI_ID_PARAMS_SCHEMA,
  OPENAPI_SUCCESS_FLAG_SCHEMA,
  buildErrorResponses,
  openApiObject,
} from "./openapi.schemas.js";

const ADDRESSES_TAG = ["Addresses & Master Entities"] as const;

const addressesRoutes: FastifyPluginAsync = async (fastify, _opts) => {
  // The address book and corporate groups are the operator's party master:
  // every company's addresses, contacts and credit limits. Only operator
  // staff may read or change them. UN/LOCODE lookup, address autocomplete,
  // geocoding and the address type catalogue are reference data.
  fastify.addHook("preHandler", async (request, reply) => {
    const route = request.routeOptions.url ?? "";
    if (/\/(unlocode-lookup|autocomplete|geocode|types)$/.test(route)) return;
    if (refuseTenantBoundCaller(reply, "Address book and corporate groups")) {
      return reply;
    }
  });

  // UN/LOCODE Lookup
  fastify.get<{
    Querystring: { q?: string; country?: string; mode?: string };
  }>(
    "/unlocode-lookup",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Search UN/LOCODE port and multimodal terminal directory entries",
        querystring: openApiObject({
          q: { type: "string" },
          country: { type: "string" },
          mode: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleUnlocodeLookup,
  );

  // Smart Autocomplete Address Search (Hybrid: Google Maps + OSM Nominatim / Photon)
  fastify.get<{
    Querystring: { q?: string; country?: string };
  }>(
    "/autocomplete",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Hybrid address autocomplete search via Google Maps and OSM Photon/Nominatim",
        querystring: openApiObject({
          q: { type: "string" },
          country: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleAddressAutocomplete,
  );

  // Geocode address structured fields
  fastify.post(
    "/geocode",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Geocode structured postal address fields into latitude and longitude",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleAddressGeocode,
  );

  // GET /api/addresses/types - Master Address Types catalog (CUS, CB, AG, HAU, CAR, INS, CAA, WH, FW, TRM)
  fastify.get(
    "/types",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "List canonical 3-letter logistics address taxonomy definitions",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListAddressTypes,
  );

  fastify.get(
    "/groups",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "List Corporate Holding Groups and linked operational subsidiary counts",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    listEnterpriseGroupsHandler,
  );
  fastify.get(
    "/companies",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Alias to list Corporate Holding Groups and linked subsidiary counts",
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    listEnterpriseGroupsHandler,
  );

  // POST /api/addresses/groups - Create or update a Corporate Group (Restricted to ACCOUNTING, CONTROLLING, ADMIN)
  fastify.post<{
    Body: {
      name?: string;
      id?: string;
      groupCode?: string;
      sector?: string;
      headquartersCountry?: string;
      taxId?: string;
      creditLimit?: number | string;
    };
  }>(
    "/groups",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Create or update a Corporate Holding Group (Accounting/Controlling/Admin)",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 500]),
        },
      },
    },
    handleCreateCorporateGroup,
  );

  // PATCH /api/addresses/:id/corporate-group - Link a registered Address to a Corporate Group (Restricted to ACCOUNTING, CONTROLLING, ADMIN)
  fastify.patch<{
    Params: { id: string };
    Body: { companyId?: string; groupId?: string };
  }>(
    "/:id/corporate-group",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Link an operational address entity to a Corporate Holding Group",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleAssignCorporateGroup,
  );

  // GET /api/addresses - List addresses with optional filters
  fastify.get<{
    Querystring: {
      companyId?: string;
      groupId?: string;
      type?: string;
      addressType?: string;
      search?: string;
      unLocode?: string;
      isDefaultShipper?: string;
      isDefaultConsignee?: string;
      isDefaultNotify?: string;
      limit?: string;
    };
  }>(
    "/",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "List master operational logistics addresses with taxonomy and UN/LOCODE filters",
        querystring: openApiObject({
          companyId: { type: "string" },
          groupId: { type: "string" },
          type: { type: "string" },
          addressType: { type: "string" },
          search: { type: "string" },
          unLocode: { type: "string" },
          isDefaultShipper: { type: "string" },
          isDefaultConsignee: { type: "string" },
          isDefaultNotify: { type: "string" },
          limit: { type: "string" },
        }),
        response: {
          200: OPENAPI_FLEXIBLE_ARRAY_SCHEMA,
          ...buildErrorResponses([401, 403, 500]),
        },
      },
    },
    handleListAddresses,
  );

  // POST /api/addresses - Create address with duplicate detection & contacts
  fastify.post<{
    Body: Record<string, unknown>;
  }>(
    "/",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Register a canonical logistics address with fuzzy duplicate detection and contacts",
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          201: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 409, 500]),
        },
      },
    },
    handleCreateAddress,
  );

  // GET /api/addresses/:id - Get address with contacts and B/L format blocks
  fastify.get<{
    Params: { id: string };
  }>(
    "/:id",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Retrieve a logistics address with contacts and formatted Bill of Lading blocks",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleGetAddressById,
  );

  // PUT /api/addresses/:id - Update address & sync contacts
  fastify.put<{
    Params: { id: string };
    Body: Record<string, unknown>;
  }>(
    "/:id",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary:
          "Update a master logistics address and synchronize associated contacts",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        body: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
        response: {
          200: OPENAPI_FLEXIBLE_OBJECT_SCHEMA,
          ...buildErrorResponses([400, 401, 403, 404, 500]),
        },
      },
    },
    handleUpdateAddress,
  );

  // DELETE /api/addresses/:id - Delete address and cascade contacts
  fastify.delete<{
    Params: { id: string };
  }>(
    "/:id",
    {
      schema: {
        tags: [...ADDRESSES_TAG],
        summary: "Delete a logistics address and cascade remove its contacts",
        params: OPENAPI_ID_PARAMS_SCHEMA,
        response: {
          200: OPENAPI_SUCCESS_FLAG_SCHEMA,
          ...buildErrorResponses([401, 403, 404, 500]),
        },
      },
    },
    handleDeleteAddress,
  );
};

export default addressesRoutes;
