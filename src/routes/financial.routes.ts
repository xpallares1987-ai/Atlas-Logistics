import { FastifyPluginAsync } from "fastify";
import { invoicesRoutes } from "./financial/invoices.routes.js";
import { settlementsRoutes } from "./financial/settlements.routes.js";
import { financialAnalyticsRoutes } from "./financial/analytics.routes.js";
import { o2cRoutes } from "./financial/o2c.routes.js";

const financialRoutes: FastifyPluginAsync = async (fastify) => {
  await fastify.register(financialAnalyticsRoutes);
  await fastify.register(invoicesRoutes);
  await fastify.register(settlementsRoutes);
  await fastify.register(o2cRoutes);
};

export {
  invoicesRoutes,
  settlementsRoutes,
  financialAnalyticsRoutes,
  o2cRoutes,
};
export default financialRoutes;
