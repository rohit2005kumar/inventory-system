import { write } from "../config/database.js";
import { order } from "../repositories/warehouse.repository.js";
import { field, amount, count, check } from "../utils/validation.js";
import { choices, expand, snapshot } from "../domain/warehouse.js";
import { move, all } from "./stock.service.js";
import { receipt } from "./payments.service.js";
export function create(b) {
  return write(async (t) => {
    const c = b.customer || {},
      customer = {};
    for (const k of ["name", "address", "city", "state", "mobile", "pin"])
      customer[k] = field(c[k], k, k === "address" ? 350 : 100);
    check(
      /^[6-9]\d{9}$/.test(customer.mobile) && /^[1-9]\d{5}$/.test(customer.pin),
      "Enter a 10-digit mobile and 6-digit PIN.",
    );
    check(
      Object.hasOwn(choices, b.choice) &&
        Array.isArray(b.items) &&
        b.items.length &&
        b.items.length <= 100,
      "Select products and a payment choice.",
    );
    const products = await t.product.findMany({ where: { archived: false } });
    const items = b.items.map((line) => {
      const p = products.find((x) => x.sku === line.sku);
      check(
        p && p.kind !== "Packaging",
        "Select an active item. Packaging is automatic.",
      );
      return snapshot(p, products, count(line.qty, 1, 10000));
    });
    const needs = expand(items),
      delivery = amount(b.delivery ?? 0),
      total = items.reduce((n, p) => n + p.qty * p.price, delivery);
    check(
      total > delivery &&
        total <= 2000000000 &&
        needs.every((n) => n.qty <= 1000000),
      "Check the merchandise value and quantities.",
    );
    if (b.expected !== undefined)
      check(
        b.expected === total,
        "Prices changed. Refresh and review the total.",
      );
    const [{ n }] = await t.$queryRawUnsafe(
      "SELECT nextval('\"Order_number_seq\"')::int AS n",
    );
    const id = "AY-" + n;
    const o = await t.order.create({
      data: {
        id,
        number: n,
        customer,
        items,
        needs,
        total,
        delivery,
        choice: b.choice,
      },
      include: { payments: true },
    });
    if (b.payment) await receipt(t, o, b.payment);
    return { id };
  });
}
export function confirm(id) {
  return write(async (t) => {
    const o = await order(t, id);
    check(
      ["draft", "short"].includes(o.status),
      "This order cannot be confirmed again.",
    );
    const stock = await t.product.findMany();
    const shortage = o.needs.flatMap((n) => {
      const p = stock.find((x) => x.sku === n.sku),
        missing = n.qty - (p && !p.archived ? p.available : 0);
      return missing > 0 ? [n.sku + " short by " + missing] : [];
    });
    if (!shortage.length) await all(t, o, "Reserve");
    await t.order.update({
      where: { id },
      data: {
        shortage: shortage.join(", ") || null,
        status: shortage.length ? "short" : "confirmed",
      },
    });
  }, id);
}
export function cancel(id) {
  return write(async (t) => {
    const o = await order(t, id);
    check(
      !o.shipment && !o.stopped && !o.delivered,
      "Verify courier cancellation through tracking first.",
    );
    if (o.status === "confirmed") await all(t, o, "Release");
    await t.order.update({
      where: { id },
      data: { status: "cancelled", shortage: null, stopped: true },
    });
  }, id);
}
export function inspect(id, b) {
  return write(async (t) => {
    const o = await order(t, id);
    check(
      o.picked &&
        ["rto_d", "rts_d", "cancelled_by_customer"].includes(o.status) &&
        b.received === true,
      "Confirm physical receipt first.",
    );
    for (const p of o.needs.filter((n) => n.kind !== "Packaging")) {
      const row = b.items?.[p.sku] || {};
      const good = count(row.good, 0),
        bad = count(row.bad, 0),
        missing = count(row.missing, 0);
      check(
        good + bad + missing === p.qty,
        "Account for all " + p.qty + " units of " + p.sku,
      );
      for (const [type, n] of Object.entries({
        Restock: good,
        Damaged: bad,
        Missing: missing,
      }))
        if (n) await move(t, p.sku, type, n, "Physical return inspection", id);
    }
    await t.order.update({ where: { id }, data: { status: "received" } });
  }, id);
}
