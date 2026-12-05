/**
 * @file scm-v1.routes.ts
 * @description SCM v1 operational controllers and route handlers covering Orders, Shipments, Route Planning, Cargo, Consolidation, Documents, Customs, Finance, Work Management, and Workflow Engine.
 * @module @atlas/routes/scm-v1
 * @see {@link docs/superpowers/plans/2026-11-15-issue-9-strict-eslint-restoration-routes.md}
 */

import { FastifyPluginAsync } from "fastify";
import { refuseTenantBoundCaller } from "../lib/tenancy/operator-only.js";
import { registerShipment360Projectors } from "../scm/contexts/operational-intelligence/shipment360.projector.js";
import { registerScmV1OrderAndShipmentRoutes } from "./scm-v1/orders-shipments.routes.js";
import { registerScmV1DecisionAndWorkflowRuntimeRoutes } from "./scm-v1/decisions-workflow.routes.js";
import { registerScmV1TradeConsolidationRoutes } from "./scm-v1/trade-consolidation.routes.js";
import { registerScmV1FinanceRoutes } from "./scm-v1/finance.routes.js";
import { registerScmV1CockpitRoutes } from "./scm-v1/cockpit.routes.js";
import { registerScmV1ShipmentDocumentRoutes } from "./scm-v1/shipment-documents.routes.js";
import { registerScmV1OperationalWorkRoutes } from "./scm-v1/operational-work.routes.js";
import { registerScmV1WorkflowEngineRoutes } from "./scm-v1/workflow-engine.routes.js";
/**
 * Per-shipment reads a customer may open on its own shipments. Each names the
 * shipment as `:shipmentId`, which the central tenant guard checks against
 * the caller's company before the handler runs.
 */
const TENANT_SHIPMENT_READS =
  /\/shipments\/:shipmentId\/(360|timeline|bol|green-compliance|carbon-certificate|cbam-report|cbam-xml|dua-pdf|dua-xml)$/;

const scmV1Routes: FastifyPluginAsync = async (fastify) => {
  registerShipment360Projectors();

  // The SCM v1 kernel is the operator's back office: orders, consolidations,
  // finance, customs, cockpit, exceptions, tasks, workflows and the outbox
  // span every customer. Tenant-bound callers only get read views of their
  // own shipments.
  fastify.addHook("preHandler", async (request, reply) => {
    const route = request.routeOptions.url ?? "";
    if (request.method === "GET" && TENANT_SHIPMENT_READS.test(route)) return;
    if (refuseTenantBoundCaller(reply, "SCM operational kernel records")) {
      return reply;
    }
  });

  registerScmV1OrderAndShipmentRoutes(fastify);
  registerScmV1DecisionAndWorkflowRuntimeRoutes(fastify);
  registerScmV1TradeConsolidationRoutes(fastify);
  registerScmV1FinanceRoutes(fastify);
  registerScmV1CockpitRoutes(fastify);
  registerScmV1ShipmentDocumentRoutes(fastify);
  registerScmV1OperationalWorkRoutes(fastify);
  registerScmV1WorkflowEngineRoutes(fastify);
};

export { scmV1Routes };
export default scmV1Routes;
