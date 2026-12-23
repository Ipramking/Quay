import type { Account, rpc, Transaction } from "@stellar/stellar-sdk";

/** What `ProtectClient` needs; `rpc.Server` and the retrying client both satisfy it. */
export interface ProtectRpc {
  getAccount(address: string): Promise<Account>;
  simulateTransaction(tx: Transaction): Promise<rpc.Api.SimulateTransactionResponse>;
}
