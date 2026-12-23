import type { LinkProtection, ProtectedOrder } from "@checkout/core";
import type { ProtectConfigView } from "../services/protect-config";

/**
 * The `protection` object on link responses (4.75). `null` for an ordinary link.
 * The public view leaves out the buyer: a link must not tie a wallet to a purchase.
 */
export function toProtectionView(
  link: { protection?: LinkProtection | null },
  orders: readonly ProtectedOrder[],
  config: { contractId: string; view: ProtectConfigView | null },
  audience: "public" | "seller",
) {
  if (!link.protection) return null;
  return {
    contractId: config.contractId,
    cap: config.view?.cap ?? null,
    acceptSecs: link.protection.acceptSecs,
    releaseSecs: link.protection.releaseSecs,
    orders: [...orders]
      .sort((a, b) => a.paidAt - b.paidAt)
      .map((order, index) => ({
        orderId: order.orderId,
        state: order.state,
        amount: order.amount,
        remaining: order.remaining,
        ...(audience === "seller" ? { buyer: order.buyer } : {}),
        acceptDeadline: order.acceptDeadline * 1000,
        releaseAt: order.releaseAt === null ? null : order.releaseAt * 1000,
        duplicate: index > 0,
      })),
  };
}
