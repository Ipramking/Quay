import { describe, expect, it, vi } from "vitest";
import {
  Account,
  Address,
  Keypair,
  Networks,
  nativeToScVal,
  SorobanDataBuilder,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import { ProtectClient } from "../src/protect-client";
import { contractCodeOf } from "../src/errors";
import { createProtectConfigSource } from "../src/read-config";
import type { ProtectRpc } from "../src/rpc";

vi.mock("../src/generated/client", () => ({
  Client: class {
    config = async () => ({ result: { max_amount: 1n } });
  },
}));

const contractId = StrKey.encodeContract(Buffer.alloc(32, 1));
const usdc = StrKey.encodeContract(Buffer.alloc(32, 2));
const buyer = Keypair.random().publicKey();
const seller = Keypair.random().publicKey();
const orderId = "ab".repeat(32);

function invocation(contract: string, name: string, args: xdr.ScVal[], subs: xdr.SorobanAuthorizedInvocation[] = []) {
  return new xdr.SorobanAuthorizedInvocation({
    function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
      new xdr.InvokeContractArgs({
        contractAddress: new Address(contract).toScAddress(),
        functionName: name,
        args,
      }),
    ),
    subInvocations: subs,
  });
}

function sourceAuth(root: xdr.SorobanAuthorizedInvocation) {
  return new xdr.SorobanAuthorizationEntry({
    credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
    rootInvocation: root,
  });
}

const payAuth = () =>
  sourceAuth(
    invocation(contractId, "pay", [], [
      invocation(usdc, "transfer", [
        new Address(buyer).toScVal(),
        new Address(contractId).toScVal(),
        nativeToScVal(10n, { type: "i128" }),
      ]),
    ]),
  );

function success(auth: xdr.SorobanAuthorizationEntry[], minResourceFee = "100") {
  return {
    _parsed: true,
    id: "1",
    latestLedger: 1,
    events: [],
    minResourceFee,
    transactionData: new SorobanDataBuilder().setResourceFee(minResourceFee),
    result: { auth, retval: xdr.ScVal.scvVoid() },
  };
}

function client(simulation: unknown) {
  const rpc = {
    getAccount: async (address: string) => new Account(address, "1"),
    simulateTransaction: async () => simulation,
  } as unknown as ProtectRpc;
  return new ProtectClient({ contractId, usdc, rpc, networkPassphrase: Networks.TESTNET });
}

const failure = (error: string) => ({ _parsed: true, id: "1", latestLedger: 1, events: [], error });
const pay = { buyer, seller, orderId, amount: 10n, acceptSecs: 60, releaseSecs: 60 };

describe("ProtectClient", () => {
  it("builds an unsigned pay with the source as the buyer", async () => {
    const call = await client(success([payAuth()])).buildPay({ ...pay, maxTime: 2_000_000_000 });
    const tx = TransactionBuilder.fromXDR(call.xdr, Networks.TESTNET);
    expect("source" in tx && tx.source).toBe(buyer);
    expect(tx.signatures).toHaveLength(0);
    expect(call.expiresAt).toBe(2_000_000_000);
  });

  it("builds every other call, sourced from the address that must authorize it", async () => {
    const c = client(success([]));
    const calls = await Promise.all([
      c.buildAccept({ seller, orderId }),
      c.buildRefund({ seller, orderId, amount: 5n }),
      c.buildConfirm({ buyer, orderId }),
      c.buildReclaim({ source: buyer, orderId }),
      c.buildRelease({ source: seller, orderId }),
    ]);
    const sources = calls.map((call) => (TransactionBuilder.fromXDR(call.xdr, Networks.TESTNET) as { source: string }).source);
    expect(sources).toEqual([seller, seller, buyer, buyer, seller]);
  });

  it("names the contract's refusal", async () => {
    const refusing = client(failure("HostError: Error(Contract, #6)"));
    await expect(refusing.buildPay(pay)).rejects.toMatchObject({ name: "OrderExists", code: 6 });
    await expect(refusing.buildAccept({ seller, orderId })).rejects.toMatchObject({ code: 6 });
    expect(contractCodeOf("something else")).toBeNull();
  });

  it("refuses a failed simulation, a restore, a huge fee and foreign auth", async () => {
    await expect(client(failure("boom")).buildAccept({ seller, orderId })).rejects.toMatchObject({ reason: "simulation_failed" });
    const restore = { ...success([]), restorePreamble: { minResourceFee: "1", transactionData: new SorobanDataBuilder() } };
    await expect(client(restore).buildAccept({ seller, orderId })).rejects.toMatchObject({ reason: "restore_required" });
    await expect(client(success([], "99999999")).buildAccept({ seller, orderId })).rejects.toMatchObject({ reason: "fee_too_high" });
    const foreign = new xdr.SorobanAuthorizationEntry({
      credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
        new xdr.SorobanAddressCredentials({
          address: new Address(seller).toScAddress(),
          nonce: xdr.Int64.fromString("1"),
          signatureExpirationLedger: 1,
          signature: xdr.ScVal.scvVoid(),
        }),
      ),
      rootInvocation: invocation(contractId, "accept", []),
    });
    await expect(client(success([foreign])).buildAccept({ seller, orderId })).rejects.toMatchObject({ reason: "unsupported_auth" });
    await expect(client(success([foreign])).buildPay(pay)).rejects.toMatchObject({ reason: "unsupported_auth" });
  });

  it("refuses bad input before touching the network", async () => {
    const c = client(success([]));
    await expect(c.buildAccept({ seller, orderId: "XYZ" })).rejects.toMatchObject({ reason: "invalid_input" });
    expect(() => c.buildRefund({ seller, orderId, amount: 0n })).toThrow("invalid_input");
  });
});

describe("createProtectConfigSource", () => {
  it("returns the contract's config", async () => {
    const read = createProtectConfigSource({ contractId, networkPassphrase: Networks.TESTNET, rpcUrl: "https://example.test" });
    expect(await read()).toEqual({ max_amount: 1n });
  });
});
