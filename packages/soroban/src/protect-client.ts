// Builds unsigned `quay-protect` calls (9.20). Nothing here holds a key, signs or submits.
import { fromStroops, orderIdToBytes } from "@checkout/core";
import { prepareProtectedPay, ProtectedPaymentError } from "@checkout/stellar";
import {
  Address,
  Contract,
  nativeToScVal,
  rpc as sorobanRpc,
  type Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { contractCodeOf, ProtectClientError, ProtectContractError } from "./errors";
import type { ProtectRpc } from "./rpc";

export const PREPARE_TIMEOUT_SECS = 300;
/** 1 XLM: far above a real `quay-protect` call. */
const MAX_FEE_STROOPS = 10_000_000;

export interface ProtectClientOptions {
  contractId: string;
  networkPassphrase: string;
  rpc: ProtectRpc;
  /** The USDC Stellar Asset Contract the deployment holds. */
  usdc: string;
}

export interface UnsignedCall {
  xdr: string;
  hash: string;
  networkPassphrase: string;
  feeStroops: number;
  /** Unix seconds: the transaction's `maxTime`. */
  expiresAt: number;
}

type Common = { orderId: string; maxTime?: number };

export class ProtectClient {
  constructor(private readonly options: ProtectClientOptions) {}

  async buildPay(
    input: Common & { buyer: string; seller: string; amount: bigint; acceptSecs: number; releaseSecs: number },
  ): Promise<UnsignedCall> {
    this.assertOrderId(input.orderId);
    this.assertAmount(input.amount);
    const maxTime = input.maxTime ?? defaultMaxTime();
    try {
      const prepared = await prepareProtectedPay(
        {
          getAccount: (address) => this.options.rpc.getAccount(address),
          buildPayInvocation: (args) =>
            this.invocation("pay", [
              address(args.buyer),
              address(args.seller),
              orderIdArg(args.orderId),
              i128(args.amount),
              u64(args.acceptSecs),
              u64(args.releaseSecs),
            ]),
          simulateAndAssemble: async (tx) => {
            const simulation = await this.simulate(tx);
            if (typeof simulation === "number") return { contractError: simulation };
            return { transaction: simulation.assembled, auth: simulation.auth };
          },
          maxFeeStroops: MAX_FEE_STROOPS,
        },
        {
          ...input,
          amount: fromStroops(input.amount),
          maxTime,
          contractId: this.options.contractId,
          usdc: this.options.usdc,
          networkPassphrase: this.options.networkPassphrase,
        },
      );
      return {
        xdr: prepared.xdr,
        hash: prepared.hash,
        networkPassphrase: this.options.networkPassphrase,
        feeStroops: prepared.feeStroops,
        expiresAt: maxTime,
      };
    } catch (err) {
      if (!(err instanceof ProtectedPaymentError)) throw err;
      if (err.contractCode !== undefined) throw new ProtectContractError(err.contractCode);
      throw new ProtectClientError(
        err.reason === "unexpected_auth" ? "unsupported_auth" : err.reason === "fee_too_high" ? "fee_too_high" : "simulation_failed",
        err.message,
      );
    }
  }

  buildAccept(input: Common & { seller: string }): Promise<UnsignedCall> {
    return this.build("accept", input.seller, input);
  }

  buildRefund(input: Common & { seller: string; amount: bigint }): Promise<UnsignedCall> {
    this.assertAmount(input.amount);
    return this.build("refund", input.seller, input, [i128(input.amount)]);
  }

  buildConfirm(input: Common & { buyer: string }): Promise<UnsignedCall> {
    return this.build("confirm", input.buyer, input);
  }

  buildReclaim(input: Common & { source: string }): Promise<UnsignedCall> {
    return this.build("reclaim", input.source, input);
  }

  buildRelease(input: Common & { source: string }): Promise<UnsignedCall> {
    return this.build("release", input.source, input);
  }

  private async build(fn: string, source: string, input: Common, extra: xdr.ScVal[] = []): Promise<UnsignedCall> {
    this.assertOrderId(input.orderId);
    const maxTime = input.maxTime ?? defaultMaxTime();
    const account = await this.options.rpc.getAccount(source);
    const tx = new TransactionBuilder(account, {
      fee: "100",
      networkPassphrase: this.options.networkPassphrase,
      timebounds: { minTime: 0, maxTime },
    })
      .addOperation(this.invocation(fn, [orderIdArg(input.orderId), ...extra]))
      .build();

    const simulation = await this.simulate(tx);
    if (typeof simulation === "number") throw new ProtectContractError(simulation);
    // The wallet signs the envelope only, so every auth entry must be the source account's.
    for (const entry of simulation.auth) {
      if (entry.credentials().switch() !== xdr.SorobanCredentialsType.sorobanCredentialsSourceAccount()) {
        throw new ProtectClientError("unsupported_auth");
      }
    }
    const feeStroops = Number(simulation.assembled.fee);
    if (feeStroops > MAX_FEE_STROOPS) throw new ProtectClientError("fee_too_high", `${feeStroops}`);
    return {
      xdr: simulation.assembled.toXDR(),
      hash: simulation.assembled.hash().toString("hex"),
      networkPassphrase: this.options.networkPassphrase,
      feeStroops,
      expiresAt: maxTime,
    };
  }

  private invocation(fn: string, args: xdr.ScVal[]): xdr.Operation {
    return new Contract(this.options.contractId).call(fn, ...args);
  }

  /** A contract error code, or the assembled transaction with its auth entries. */
  private async simulate(tx: Transaction) {
    const simulation = await this.options.rpc.simulateTransaction(tx);
    if (sorobanRpc.Api.isSimulationError(simulation)) {
      const code = contractCodeOf(simulation.error);
      if (code !== null) return code;
      throw new ProtectClientError("simulation_failed", simulation.error);
    }
    if (sorobanRpc.Api.isSimulationRestore(simulation)) throw new ProtectClientError("restore_required");
    return {
      assembled: sorobanRpc.assembleTransaction(tx, simulation).build(),
      auth: simulation.result?.auth ?? [],
    };
  }

  private assertOrderId(orderId: string): void {
    if (!/^[0-9a-f]{64}$/.test(orderId)) throw new ProtectClientError("invalid_input", "orderId");
  }

  private assertAmount(amount: bigint): void {
    if (amount <= 0n) throw new ProtectClientError("invalid_input", "amount");
  }
}

function defaultMaxTime(): number {
  return Math.floor(Date.now() / 1000) + PREPARE_TIMEOUT_SECS;
}

const address = (value: string) => new Address(value).toScVal();
const orderIdArg = (hex: string) => xdr.ScVal.scvBytes(Buffer.from(orderIdToBytes(hex)));
const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
const u64 = (value: number) => nativeToScVal(BigInt(value), { type: "u64" });
