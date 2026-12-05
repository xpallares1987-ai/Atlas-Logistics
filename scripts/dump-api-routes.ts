/**
 * @file dump-api-routes.ts
 * @description Boots the Fastify app in test mode (no listen, Redis mock) and prints every
 * registered route as JSON `[{ method, url }]` on stdout. Used by scripts/check-api-contracts.mjs,
 * which compares the frontend's /api calls against this real route table.
 * @module @atlas/scripts/dump-api-routes
 */

process.env.NODE_ENV ??= "test";
process.env.USE_REDIS_MOCK ??= "true";
process.env.JWT_SECRET ??= "route-dump-jwt-secret-min-32-chars-long";
process.env.COOKIE_SECRET ??= "route-dump-cookie-secret-min-32-chars-long";
process.env.LOG_LEVEL ??= "silent";

const { default: app } = await import("../src/app.js");

const routes: Array<{ method: string; url: string }> = [];
app.addHook("onRoute", (route) => {
  const methods = Array.isArray(route.method) ? route.method : [route.method];
  for (const method of methods)
    routes.push({ method: String(method).toUpperCase(), url: route.url });
});

await app.ready();
process.stdout.write(`${JSON.stringify(routes)}\n`);
await app.close();
process.exit(0);
