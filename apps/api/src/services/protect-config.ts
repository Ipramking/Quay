// The contract's cap and window bounds (4.87). The contract is the authority:
// nothing here falls back to hard-coded values.
import { fromStroops } from "@checkout/core";

export interface ProtectConfigView {
  contractId: string;
  cap: string;
  acceptSecs: { min: number; max: number };
  releaseSecs: { min: number; max: number };
}

interface RawConfig {
  token: string;
  max_amount: bigint;
  min_accept_secs: bigint;
  max_accept_secs: bigint;
  min_release_secs: bigint;
  max_release_secs: bigint;
}

const RETRY_MS = 30_000;

export class ProtectConfigReader {
  private cached: ProtectConfigView | null = null;
  private failedAt = 0;
  private pending: Promise<ProtectConfigView | null> | null = null;

  constructor(
    private readonly deps: {
      contractId: string;
      /** This network's USDC Stellar Asset Contract. */
      usdc: string;
      read: () => Promise<RawConfig>;
      onError?: (event: "protect.config.read_failed" | "protect.config.token_mismatch", detail: string) => void;
      now?: () => number;
    },
  ) {}

  /** The config, or `null` while it cannot be read. Cached for good once read. */
  get(): Promise<ProtectConfigView | null> {
    if (this.cached) return Promise.resolve(this.cached);
    const now = (this.deps.now ?? Date.now)();
    if (this.failedAt && now - this.failedAt < RETRY_MS) return Promise.resolve(null);
    this.pending ??= this.load().finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  private async load(): Promise<ProtectConfigView | null> {
    const fail = (event: "protect.config.read_failed" | "protect.config.token_mismatch", detail: string) => {
      this.failedAt = (this.deps.now ?? Date.now)();
      this.deps.onError?.(event, detail);
      return null;
    };
    let raw: RawConfig;
    try {
      raw = await this.deps.read();
    } catch (err) {
      return fail("protect.config.read_failed", err instanceof Error ? err.message : String(err));
    }
    // A different token means PROTECT_CONTRACT_ID points at the wrong deployment.
    if (raw.token !== this.deps.usdc) return fail("protect.config.token_mismatch", raw.token);
    this.cached = {
      contractId: this.deps.contractId,
      cap: fromStroops(raw.max_amount),
      acceptSecs: { min: Number(raw.min_accept_secs), max: Number(raw.max_accept_secs) },
      releaseSecs: { min: Number(raw.min_release_secs), max: Number(raw.max_release_secs) },
    };
    return this.cached;
  }
}
