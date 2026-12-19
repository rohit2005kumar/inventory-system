import { state } from "../repositories/warehouse.repository.js";
import { summary, list } from "../services/reports.service.js";
import { feed } from "../services/settlements.service.js";
import { workbook } from "../services/exports.service.js";
import { check } from "../utils/validation.js";
export async function snapshot(req, res) {
  res.json({ ...(await state()), feed });
}
export async function reports(req, res) {
  res.json(await summary(req.query));
}
export function listRows(type) {
  return async (req, res) => res.json(await list(type, req.query));
}
export async function download(req, res) {
  check(
    Object.values(req.query).every(
      (x) => typeof x === "string" && x.length < 200,
    ),
  );
  const bytes = await workbook(req.params.type, await state(), req.query);
  res
    .attachment("Ayudravya-" + req.params.type + ".xlsx")
    .send(Buffer.from(bytes));
}
