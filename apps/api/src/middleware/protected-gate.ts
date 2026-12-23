import type { MiddlewareHandler } from "hono";

/**
 * Protected payments are off unless PROTECTED_PAYMENTS_ENABLED is set (4.85).
 * 501, not 502: nothing upstream failed, this deployment does not offer the
 * feature, and retrying will not change that.
 */
export function protectedPaymentsGate(enabled: boolean): MiddlewareHandler {
  return async (ctx, next) => {
    if (!enabled) return ctx.json({ error: "protected_payments_disabled" }, 501);
    await next();
  };
}
