import { parse } from "csv-parse/sync";
import { money, sum } from "../domain/warehouse.js";
import { write } from "../config/database.js";
import { order } from "../repositories/warehouse.repository.js";
import { check, field, amount, date } from "../utils/validation.js";
const reference = (v) => field(v, "Reference", 100).toUpperCase();
function details(b) {
  return {
    ref: reference(b.ref),
    source: field(b.source, "Payment source"),
    date: date(b.date),
    amount: amount(b.amount),
  };
}
export async function receipt(t, o, b) {
  const p = details(b),
    m = money(o);
  check(
    !o.stopped && !o.delivered && !m.pending && !m.unsettled,
    "Resolve any open payment before adding a receipt.",
  );
  check(
    p.amount > 0 && p.amount <= m.due,
    "Amount must be positive and within the remaining balance.",
  );
  check(
    o.shipment || o.choice !== "cod",
    "Confirm a change from full COD before recording a receipt.",
  );
  const kind = o.shipment
    ? "additional"
    : o.choice === "prepaid"
      ? "prepaid"
      : "advance";
  await t.payment.create({
    data: { ...p, orderId: o.id, kind, state: o.shipment ? "held" : "pending" },
  });
  if (o.shipment)
    await t.shipment.update({
      where: { orderId: o.id },
      data: {
        issue:
          "Additional receipt. Stop dispatch and correct COD with Shadowfax.",
        label: null,
        labelChecked: false,
      },
    });
}
export function payment(id, b) {
  return write(async (t) => {
    const o = await order(t, id),
      m = money(o);
    if (b.action === "add") return receipt(t, o, b);
    if (b.action === "choice") {
      check(
        !o.stopped && !o.shipment && !m.pending && b.confirmed === true,
        "Confirm this payment change.",
      );
      const choice =
        m.upfront === o.total ? "prepaid" : m.upfront ? "split" : b.choice;
      check(["cod", "prepaid", "split"].includes(choice));
      if (choice === "prepaid" && m.upfront === o.total)
        await t.payment.updateMany({
          where: { orderId: id, kind: "advance", state: "verified" },
          data: { kind: "prepaid" },
        });
      await t.order.update({ where: { id }, data: { choice } });
      return;
    }
    if (["verify", "fail"].includes(b.action)) {
      const p = o.payments.find((x) => x.ref === b.ref);
      check(
        p && ["pending", "held"].includes(p.state),
        "Receipt already reviewed.",
      );
      if (p.state === "held" && b.action === "verify") {
        // The receipt stays outside the balance until tracking verifies the corrected COD.
        check(!o.delivered, "Review collection evidence first.");
        if (!o.stopped) {
          await t.payment.update({
            where: { ref: p.ref },
            data: { state: "correcting" },
          });
          return;
        }
      }
      await t.payment.update({
        where: { ref: p.ref },
        data: {
          state: b.action === "verify" ? "verified" : "failed",
          kind: p.kind === "additional" ? "advance" : p.kind,
        },
      });
      return;
    }
    const p = details(b);
    if (b.action === "collect") {
      check(
        o.delivered &&
          !m.unsettled &&
          !o.shipment.issue &&
          m.booked > 0 &&
          p.amount === m.booked &&
          !m.collected,
        "Check delivery evidence and match the courier COD exactly.",
      );
      await t.payment.create({
        data: { ...p, kind: "collection", state: "verified", orderId: id },
      });
    } else {
      check(
        b.action === "refund" &&
          m.refund &&
          !m.pending &&
          !m.unsettled &&
          p.amount <= m.upfront,
        "Resolve pending receipts or check the refund.",
      );
      await t.payment.create({
        data: { ...p, kind: "refund", state: "verified", orderId: id },
      });
      await t.order.update({
        where: { id },
        data: { refundDecision: field(b.decision, "Refund decision", 300) },
      });
    }
  }, id);
}
export function payout(b) {
  return write(async (t) => {
    const ref = reference(b.ref),
      credit = amount(b.credit),
      source = field(b.source, "Bank credit reference"),
      at = date(b.date);
    const existing = await t.payout.findUnique({ where: { ref } });
    check(!existing || existing.issue, "This payout was already allocated.");
    check(
      !(await t.payout.findFirst({
        where: { source: { equals: source, mode: "insensitive" }, issue: null },
      })),
      "Bank reference already allocated.",
    );
    let lines = b.lines;
    if (b.csv) {
      try {
        lines = parse(b.csv, {
          columns: true,
          skip_empty_lines: true,
          trim: true,
          bom: true,
          max_record_size: 2000,
        });
      } catch {
        check(false, "Use CSV columns awb,order,gross,fee.");
      }
    }
    check(
      Array.isArray(lines) && lines.length > 0 && lines.length <= 500,
      "Supply 1–500 payout lines.",
    );
    const errors = [],
      seen = new Set(),
      allocations = [];
    for (const row of lines) {
      const awb = field(row.awb, "AWB"),
        id = field(row.order, "Order number"),
        gross = amount(row.gross),
        fee = amount(row.fee);
      const o = await t.order.findUnique({
        where: { id },
        include: { shipment: { omit: { label: true } }, payments: true },
      });
      if (seen.has(awb) || !o || o.shipment?.awb !== awb)
        errors.push(awb + " duplicate or unmatched");
      else {
        const m = money(o);
        if (
          !m.payable ||
          m.booked !== gross ||
          gross !== m.collected ||
          gross < fee
        )
          errors.push(awb + " check collection, deductions or prior payout");
      }
      seen.add(awb);
      allocations.push({ awb, id, gross, fee });
    }
    const diff = credit - sum(allocations, (x) => x.gross - x.fee);
    if (diff) errors.push("Bank difference ₹" + (diff / 100).toFixed(2));
    if (b.confirmed !== true) errors.push("Confirm the bank credit");
    const data = {
      ref,
      source,
      credit,
      date: at,
      lines: allocations,
      issue: errors.join(" · ") || null,
    };
    await t.payout.upsert({ where: { ref }, create: data, update: data });
    if (!errors.length)
      for (const a of allocations)
        await t.payment.create({
          data: {
            ref: "PAYOUT/" + ref + "/" + a.awb,
            orderId: a.id,
            kind: "payout",
            state: "verified",
            amount: a.gross - a.fee,
            fee: a.fee,
            payoutId: ref,
            date: at,
            source,
          },
        });
    return { issue: data.issue };
  });
}
