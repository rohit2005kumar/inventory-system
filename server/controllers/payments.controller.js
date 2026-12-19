import * as payments from "../services/payments.service.js";
export async function record(req, res) {
  res.json((await payments.payment(req.params.id, req.body)) ?? {});
}
export async function reconcile(req, res) {
  res.json((await payments.payout(req.body)) ?? {});
}
