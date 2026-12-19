import { db } from "../config/database.js";
import { order } from "../repositories/warehouse.repository.js";
import { money } from "../domain/warehouse.js";
import * as orders from "../services/orders.service.js";
export async function get(req, res) {
  const o = await order(db, req.params.id);
  res.json({ ...o, balance: money(o) });
}
export async function create(req, res) {
  res.json((await orders.create(req.body)) ?? {});
}
export async function confirm(req, res) {
  res.json((await orders.confirm(req.params.id)) ?? {});
}
export async function cancel(req, res) {
  res.json((await orders.cancel(req.params.id)) ?? {});
}
export async function inspect(req, res) {
  res.json((await orders.inspect(req.params.id, req.body)) ?? {});
}
