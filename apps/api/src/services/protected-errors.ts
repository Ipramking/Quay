// quay-protect's error codes (9.14) as API responses.
import { HttpError } from "./link-service";

const BY_CODE: Record<number, [number, string]> = {
  2: [422, "invalid_amount"],
  3: [422, "amount_above_cap"],
  4: [422, "accept_window_out_of_bounds"],
  5: [422, "release_window_out_of_bounds"],
  6: [409, "order_exists"],
  7: [404, "not_found"],
  8: [409, "not_held"],
  9: [409, "not_accepted"],
  10: [409, "order_closed"],
  11: [409, "accept_deadline_passed"],
  12: [409, "accept_deadline_not_passed"],
  13: [409, "release_not_due"],
  14: [409, "refund_exceeds_remaining"],
  15: [422, "self_payment"],
};

export function protectContractHttpError(code: number): HttpError {
  const [status, error] = BY_CODE[code] ?? [422, "contract_error"];
  return new HttpError(status, error, { code });
}
