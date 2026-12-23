// `config()` as a simulation: nothing is built for signing and nothing is submitted.
import { Client } from "./generated/client";
import type { ReadContractOrderOptions } from "./read-order";

export function createProtectConfigSource(options: ReadContractOrderOptions) {
  const client = new Client({ ...options, allowHttp: options.rpcUrl.startsWith("http://localhost") });
  return async () => (await client.config()).result;
}
