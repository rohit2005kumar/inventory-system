import * as products from "../services/products.service.js";
export async function create(req, res) {
  res.json((await products.saveProduct(req.body)) ?? {});
}
export async function update(req, res) {
  res.json((await products.saveProduct(req.body, req.params.id)) ?? {});
}
export async function archive(req, res) {
  res.json((await products.archive(req.params.id, req.body.archived)) ?? {});
}
export async function adjust(req, res) {
  res.json((await products.adjust(req.params.id, req.body)) ?? {});
}
