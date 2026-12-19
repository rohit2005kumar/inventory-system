import { state } from "../repositories/warehouse.repository.js";
import { sum, filterRows, availability, money } from "../domain/warehouse.js";
export async function summary({ from, to }) {
  const data = await state(),
    f = { from, to };
  const rows = (type) => filterRows(type, data, f);
  const paid = rows("payments").filter((p) => p.state === "verified");
  const total = (...kinds) =>
    sum(
      paid.filter((p) => kinds.includes(p.kind)),
      (p) => p.amount,
    );
  const metric = (key) => filterRows("orders", data, { metric: key });

  return {
    asOf: data.asOf,
    period: {
      ...f,
      orders: rows("orders").length,
      deliveredSales: sum(rows("sales"), (o) => o.total),
      receipts: total("advance", "prepaid", "collection"),
      advances: total("advance"),
      refunds: total("refund"),
      payouts: total("payout"),
      fees: sum(paid, (p) => p.fee),
    },
    current: {
      availableBySku: Object.fromEntries(
        filterRows("inventory", data, { metric: "stock" }).map((p) => [
          p.sku,
          p.available,
        ]),
      ),
      lowStock: filterRows("inventory", data, { metric: "low" }).map(
        (p) => p.sku,
      ),
      awaitingCollection: sum(metric("awaiting"), (o) => money(o).due),
      unconfirmed: sum(metric("unconfirmed"), (o) => money(o).due),
      pendingPayouts: sum(metric("pending"), (o) => money(o).collected),
      refundReviews: metric("refund").map((o) => o.id),
    },
  };
}
export async function list(type, filters) {
  const data = await state();
  return filterRows(type, data, filters).map((row) => {
    if (type === "inventory")
      return { ...row, available: availability(row, data.products) };
    if (type === "orders" || type === "sales")
      return { ...row, balance: money(row) };
    if (type === "payments") {
      const { o, ...p } = row;
      return p;
    }
    return row;
  });
}
