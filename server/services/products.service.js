import { write } from "../config/database.js";
import { field, amount, count, check, date } from "../utils/validation.js";
import { kinds } from "../domain/warehouse.js";
import { move } from "./stock.service.js";
export function saveProduct(b, original) {
  return write(async (t) => {
    const sku = field(b.sku, "SKU", 50).toUpperCase(),
      name = field(b.name, "Name"),
      kind = b.kind;
    check(
      /^[A-Z0-9][A-Z0-9_.-]*$/.test(sku) && kinds.includes(kind),
      "Invalid SKU or type.",
    );
    const products = await t.product.findMany(),
      get = (s) => products.find((p) => p.sku === s);
    const current = get(sku);
    check(
      original ? original === sku && current?.kind === kind : !current,
      "Use a unique SKU. SKU and type are permanent.",
    );
    const photo = b.photo || "";
    check(
      !photo ||
        (typeof photo === "string" &&
          photo.length < 750000 &&
          /^data:image\/(jpeg|png|webp);base64,[\w+/=]+$/.test(photo)),
      "Use a PNG, WebP or JPEG under 500 KB.",
    );
    const parts = (rows, pack) => {
      check(Array.isArray(rows) && rows.length <= 100, "Invalid item list.");
      const seen = new Set();
      return rows.map((r) => {
        const p = get(r.sku);
        check(
          p &&
            !p.archived &&
            (pack
              ? p.kind === "Packaging"
              : ["Product", "Sample"].includes(p.kind)),
          "Choose an active " + (pack ? "packaging" : "physical") + " SKU.",
        );
        const key = r.sku + (pack ? ":" + r.basis : "");
        check(!seen.has(key), "Combine repeated quantities for " + r.sku);
        seen.add(key);
        if (pack)
          check(
            ["unit", "parcel"].includes(r.basis),
            "Choose per unit or per parcel.",
          );
        return {
          sku: r.sku,
          qty: count(r.qty, 1, 10000),
          ...(pack ? { basis: r.basis } : {}),
        };
      });
    };
    const components = kind === "Combo" ? parts(b.components, false) : [],
      rules = kind === "Packaging" ? [] : parts(b.rules || [], true);
    check(
      kind !== "Combo" || components.length,
      "Add a component to this combo.",
    );
    const data = {
      name,
      kind,
      photo,
      components,
      rules,
      price: kind === "Packaging" ? 0 : amount(b.price),
      threshold: kind === "Combo" ? 0 : count(b.threshold ?? 0, 0),
    };
    if (original) await t.product.update({ where: { sku }, data });
    else {
      await t.product.create({ data: { sku, ...data } });
      if (kind !== "Combo")
        await move(
          t,
          sku,
          "Opening",
          count(b.opening ?? 0, 0),
          "Opening balance",
        );
    }
  });
}
export function archive(sku, archived) {
  return write(async (t) => {
    check(typeof archived === "boolean");
    const all = await t.product.findMany(),
      p = all.find((x) => x.sku === sku);
    check(
      p && !p.reserved && !p.transit,
      "Resolve reserved or in-transit stock first.",
    );
    const uses = (x) => [...x.components, ...x.rules];
    check(
      archived
        ? !all.some((x) => !x.archived && uses(x).some((c) => c.sku === sku))
        : !uses(p).some((c) => all.find((x) => x.sku === c.sku)?.archived),
      "Resolve linked combos or packaging rules first.",
    );
    await t.product.update({ where: { sku }, data: { archived } });
  });
}
export function adjust(sku, b) {
  return write(async (t) => {
    const p = await t.product.findUniqueOrThrow({ where: { sku } });
    check(
      !p.archived &&
        p.kind !== "Combo" &&
        ["Addition", "Correction", "Used", "Damage"].includes(b.type),
      "Choose an active physical SKU and movement.",
    );
    const n = count(b.qty, b.type === "Correction" ? -1000000 : 1);
    check(n !== 0, "Enter a non-zero adjustment.");
    await move(
      t,
      sku,
      b.type,
      n,
      field(b.reason, "Reason"),
      undefined,
      b.date ? date(b.date) : undefined,
    );
  });
}
