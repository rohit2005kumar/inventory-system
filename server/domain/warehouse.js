export const statuses = {
  draft: "Draft",
  short: "Stock shortage",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  received: "Return inspected",
  new: "Shipment booked",
  assigned_for_pickup: "Pickup assigned",
  assigned_for_seller_pickup: "Pickup assigned",
  picked: "Picked up",
  recd_at_fwd_hub: "In transit",
  assigned_for_delivery: "Delivery assigned",
  ofd: "Out for delivery",
  cid: "Customer unavailable",
  nc: "Not contactable",
  na: "Delivery delayed",
  on_hold: "On hold",
  reopen_ndr: "Reattempt requested",
  delivered: "Delivered",
  cancelled_by_customer: "Cancelled by customer",
  rto: "Returning to origin",
  rts: "Returning to seller",
  rto_d: "Return awaiting receipt",
  rts_d: "Return awaiting receipt",
  lost: "Lost · review",
};
export const choices = {
  split: "Booking advance + COD",
  cod: "Full COD",
  prepaid: "Full prepaid",
};
export const kinds = ["Product", "Sample", "Packaging", "Combo"];
export const day = (v = Date.now()) =>
  new Date(+new Date(v) + 19800000).toISOString().slice(0, 10);
export const sum = (xs, fn) => xs.reduce((n, x) => n + fn(x), 0);
export const low = (p) =>
  !p.archived && p.kind !== "Combo" && p.available <= p.threshold;
export function availability(p, products) {
  if (p.kind !== "Combo") return p.available;
  return Math.min(
    ...p.components.map((c) =>
      Math.floor(
        (products.find((s) => s.sku === c.sku && !s.archived)?.available || 0) /
          c.qty,
      ),
    ),
  );
}
export function expand(items) {
  const needs = new Map(),
    packs = new Map();
  function add(p, n) {
    const v = needs.get(p.sku) || {
      sku: p.sku,
      name: p.name,
      kind: p.kind,
      qty: 0,
    };
    v.qty += n;
    needs.set(p.sku, v);
  }
  function rules(p, n) {
    for (const r of p.rules || []) {
      const a = packs.get(r.sku) || { ...r, unit: 0, parcel: 0 };
      if (r.basis === "parcel") a.parcel = Math.max(a.parcel, r.qty);
      else a.unit += n * r.qty;
      packs.set(r.sku, a);
    }
  }
  for (const p of items) {
    rules(p, p.qty);
    if (p.kind === "Combo")
      for (const c of p.components) {
        add(c, p.qty * c.qty);
        rules(c, p.qty * c.qty);
      }
    else add(p, p.qty);
  }
  for (const p of packs.values()) add(p, p.unit + p.parcel);
  return [...needs.values()];
}
export function snapshot(p, products, qty) {
  const row = ({ sku, name, kind }) => ({ sku, name, kind });
  const get = (sku) => products.find((x) => x.sku === sku && !x.archived);
  const base = (x) => ({
    ...row(x),
    rules: x.rules.map((r) => ({ ...row(get(r.sku)), ...r })),
  });
  return {
    ...base(p),
    price: p.price,
    qty,
    components: p.components.map((c) => ({ ...base(get(c.sku)), ...c })),
  };
}
export function money(o) {
  const verified = o.payments.filter((p) => p.state === "verified");
  const value = (kind) =>
    sum(
      verified.filter((p) => p.kind === kind),
      (p) => p.amount,
    );
  const upfront = value("advance") + value("prepaid"),
    collected = value("collection"),
    refunded = value("refund");
  const pending = o.payments.find((p) => p.state === "pending");
  const unsettled = o.payments.some(
    (p) => p.kind === "additional" && ["held", "correcting"].includes(p.state),
  );
  const due = o.stopped ? 0 : o.total - upfront - collected;
  const booked = o.shipment?.correctedCod ?? o.shipment?.cod;
  const refund = o.stopped && upfront > 0 && !o.refundDecision;
  const payable =
    !!o.delivered &&
    collected > 0 &&
    !verified.some((p) => p.kind === "payout");
  const ready =
    !pending &&
    !unsettled &&
    !o.stopped &&
    (o.shipment?.correctedCod != null
      ? o.total - upfront === booked
      : o.choice === "cod"
        ? upfront === 0
        : o.choice === "split"
          ? upfront > 0 && upfront < o.total
          : upfront === o.total);
  const customer = unsettled
    ? "Payment on hold"
    : pending
      ? "Awaiting verification"
      : refund
        ? "Refund review"
        : o.stopped
          ? refunded
            ? "Refund recorded"
            : "Closed"
          : !due
            ? "Fully paid"
            : o.delivered
              ? "Check collection"
              : upfront
                ? "Part paid"
                : o.choice === "cod"
                  ? "COD due"
                  : "Awaiting receipt";
  const settlement = o.stopped
    ? "Stopped"
    : unsettled || !ready || o.shipment?.issue
      ? "Booking blocked"
      : booked === 0 || (!due && !collected)
        ? "No COD"
        : !o.delivered
          ? "Awaiting collection"
          : !collected
            ? "Awaiting confirmation"
            : payable
              ? "Payout pending"
              : "Settled";
  return {
    upfront,
    collected,
    pending,
    due,
    booked,
    refund,
    refunded,
    payable,
    ready,
    customer,
    settlement,
    unsettled,
    fee: sum(verified, (p) => p.fee),
    payout: value("payout"),
  };
}
export const matchDate = (v, f) =>
  !!v && (!f.from || day(v) >= f.from) && (!f.to || day(v) <= f.to);
export function filterRows(type, data, f = {}) {
  const search = (...fields) =>
    fields
      .join(" ")
      .toLowerCase()
      .includes((f.q || "").trim().toLowerCase());
  if (type === "inventory")
    return data.products.filter(
      (p) =>
        search(p.name, p.sku) &&
        (!f.kind || p.kind === f.kind) &&
        (f.metric === "low"
          ? low(p)
          : f.metric === "stock"
            ? !p.archived && p.kind !== "Combo"
            : p.archived === (f.archive === "yes")),
    );
  if (type === "movements")
    return data.movements.filter(
      (m) =>
        matchDate(m.date, f) &&
        (!f.sku || m.sku === f.sku) &&
        (!f.type || m.type === f.type) &&
        search(m.orderId, m.sku, m.awb),
    );
  const orders = data.orders.filter((o) => {
    const m = money(o);
    return (
      search(o.id, o.customer.name, o.customer.mobile, o.shipment?.awb) &&
      (!f.status || statuses[o.status] === f.status) &&
      (!f.customer || m.customer === f.customer) &&
      (!f.settlement || m.settlement === f.settlement) &&
      (!f.choice || o.choice === f.choice) &&
      ({
        sales: !!o.delivered,
        advances: m.upfront > 0 && o.choice !== "prepaid",
        awaiting: m.settlement === "Awaiting collection" && m.due > 0,
        unconfirmed: m.settlement === "Awaiting confirmation",
        pending: m.payable,
        refund: m.refund,
        review: !!(
          o.shortage ||
          o.shipment?.review ||
          o.shipment?.warning ||
          o.shipment?.issue ||
          m.unsettled
        ),
      }[f.metric] ??
        true)
    );
  });
  if (type === "payments")
    return orders
      .flatMap((o) =>
        o.payments
          .filter((p) => matchDate(p.date, f))
          .map((p) => ({ ...p, o })),
      )
      .sort((a, b) => new Date(b.date) - new Date(a.date));
  return orders.filter((o) =>
    matchDate(
      type === "sales" || f.metric === "sales" ? o.delivered : o.created,
      f,
    ),
  );
}
