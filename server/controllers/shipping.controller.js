import { db } from "../config/database.js";
import { order } from "../repositories/warehouse.repository.js";
import * as courier from "../services/shadowfax.service.js";
import * as tracking from "../services/tracking.service.js";
export async function webhook(req, res) {
  await tracking.enqueue(req.body);
  res.sendStatus(200);
}
export async function label(req, res) {
  const bytes = await courier.label(req.params.id);
  res
    .type("pdf")
    .set(
      "Content-Disposition",
      (req.query.download ? "attachment" : "inline") +
        '; filename="Ayudravya-' +
        req.params.id +
        '.pdf"',
    )
    .send(Buffer.from(bytes));
}
export async function book(req, res) {
  const result = await courier.book(req.params.id, req.body);
  if (result?.lookup) await tracking.sync(req.params.id);
  res.json({});
}

export async function service(req, res) {
  res.json((await courier.service(await order(db, req.params.id))) ?? {});
}
export async function sync(req, res) {
  res.json((await tracking.sync(req.params.id, req.body.awb)) ?? {});
}
export async function clear(req, res) {
  res.json((await courier.resolveMissing(req.params.id, req.body)) ?? {});
}
export async function cancel(req, res) {
  res.json((await courier.requestCancel(req.params.id)) ?? {});
}
export async function verify(req, res) {
  await courier.label(req.params.id, req.body);
  res.json({});
}
