import { Error as PROTECT_ERRORS } from "./generated/types";

/** The contract refused a call. `name` is the Rust variant, for example `OrderExists`. */
export class ProtectContractError extends Error {
  constructor(readonly code: number) {
    super(`quay-protect error ${code}`);
    this.name = (PROTECT_ERRORS as Record<number, { message: string }>)[code]?.message ?? "UnknownContractError";
  }
}

export class ProtectClientError extends Error {
  constructor(
    readonly reason:
      | "invalid_input"
      | "simulation_failed"
      | "unsupported_auth"
      | "restore_required"
      | "fee_too_high",
    detail?: string,
  ) {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = "ProtectClientError";
  }
}

export function contractCodeOf(simulationError: string): number | null {
  const match = /Error\(Contract, #(\d+)\)/.exec(simulationError);
  return match ? Number(match[1]) : null;
}
