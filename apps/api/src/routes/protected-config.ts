import { Hono } from "hono";
import { env } from "../env";
import { protectedPaymentsGate } from "../middleware/protected-gate";
import type { Container } from "../services/container";

/** The cap and window bounds the create form offers (4.87). Public. */
export function protectedConfigRoutes(c: Container) {
  const app = new Hono();
  app.get("/config", protectedPaymentsGate(env.protectedPaymentsEnabled), async (ctx) => {
    const config = await c.protectConfig?.get();
    if (!config) return ctx.json({ error: "protection_unavailable" }, 503);
    ctx.header("Cache-Control", "public, max-age=300");
    return ctx.json({ ...config, network: c.config.network, audited: false });
  });
  return app;
}
