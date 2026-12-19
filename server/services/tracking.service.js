import { createHash } from "node:crypto";
import { db, write } from "../config/database.js";
import { order } from "../repositories/warehouse.repository.js";
import { field, check } from "../utils/validation.js";
import { statuses, money } from "../domain/warehouse.js";
import { all } from "./stock.service.js";
import { agrees, api, environment, validAwb } from "./shadowfax.service.js";
const pre = ["new", "assigned_for_pickup", "assigned_for_seller_pickup"];
const returns = ["rto", "rts", "rto_d", "rts_d"];
const known = Object.keys(statuses).slice(Object.keys(statuses).indexOf("new"));
function event(code, stamp, reason) {
  const date = new Date(stamp);
  check(
    stamp && Number.isFinite(+date) && +date < Date.now() + 300000,
    "Invalid event timestamp.",
  );
  return {
    code: field(code, "Event"),
    at: date.toISOString(),
    reason: String(reason || "").slice(0, 350),
  };
}
export async function enqueue(b) {
  check(
    process.env.SFX_CLIENT_ID &&
      String(b.client_id) === process.env.SFX_CLIENT_ID &&
      b.type === "FWD" &&
      validAwb(b.awb_number),
    "Invalid callback identity.",
  );
  const id = field(b.order_id),
    s = await db.shipment.findUnique({
      where: { orderId: id },
      omit: { label: true },
    });
  check(s && s.awb === b.awb_number, "Unknown shipment.", 404);
  environment(s);
  const payload = {
    id,
    awb: s.awb,
    ...event(b.event, b.event_timestamp, b.comments),
  };
  const key = createHash("sha256")
    .update(JSON.stringify(payload))
    .digest("hex");
  await db.callback.upsert({
    where: { key },
    create: { key, payload },
    update: {},
  });
}
const interval = () => Math.max(1, +process.env.SFX_POLL_MINUTES || 15) * 60000;
export async function apply(id, awb, events, details) {
  return write(async (t) => {
    const o = await order(t, id),
      s = o.shipment;
    check(
      s && (!s.awb || s.awb === awb) && validAwb(awb),
      "Tracking identity mismatch.",
    );
    const update = { awb },
      history = [...s.history];
    const now = new Date();
    if (details) {
      if (s.review?.startsWith("Tracking history disagrees"))
        update.review = null;
      check(
        details.awb_number === awb && details.client_order_id === id,
        "Wrong tracking details.",
      );
      Object.assign(update, {
        lastSync: now,
        warning: null,
        failures: 0,
        nextSync: new Date(+now + interval()),
      });
      const m = money(o),
        extra = o.payments.find((p) => p.state === "correcting");
      const expected = m.booked - (extra?.amount || 0);
      if (agrees(details, expected) && (!m.unsettled || extra)) {
        if (extra) {
          await t.payment.update({
            where: { ref: extra.ref },
            data: { kind: "advance", state: "verified" },
          });
          update.correctedCod = expected;
          update.label = null;
          update.labelChecked = false;
        }
        Object.assign(update, { phase: "active", issue: null });
        if (s.phase !== "active" && o.status === "confirmed") o.status = "new";
      } else if (
        !m.unsettled &&
        (s.phase !== "active" ||
          details.cod_amount != null ||
          details.payment_mode != null)
      ) {
        update.issue =
          "Courier COD or payment mode could not be verified. Stop dispatch.";
        update.labelChecked = false;
        update.label = null;
      }
    } else update.lastSync = now;
    let last = s.lastEvent,
      needSync = false;
    for (const e of events.sort((a, b) => a.at.localeCompare(b.at))) {
      const at = new Date(e.at),
        code = e.code;
      if (
        (last && at < last) ||
        history.some((h) => h.at === e.at && h.code === code) ||
        o.status === "received"
      )
        continue;
      if (o.delivered) {
        if (code !== "delivered")
          update.review = "Conflicting update after delivery: " + code;
        continue;
      }
      if (!known.includes(code)) {
        update.review = "Unknown courier status: " + code;
        continue;
      }
      const cancelled = code === "cancelled_by_customer";
      if (
        (o.picked && code === "picked") ||
        (code === o.status && history.some((h) => h.code === code) && !e.reason)
      )
        continue;
      if (
        (pre.includes(o.status) && o.status !== "new" && code === "new") ||
        (o.picked && pre.includes(code)) ||
        (o.stopped && !returns.includes(code) && !cancelled) ||
        (["rto_d", "rts_d"].includes(o.status) && code !== o.status) ||
        (!o.picked && code === "lost")
      ) {
        update.review = "Conflicting courier status: " + code;
        continue;
      }
      if (!o.picked && !pre.includes(code) && code !== "picked") {
        if (
          !cancelled ||
          !details ||
          !events.some((h) => pre.includes(h.code) && h.at <= e.at) ||
          events.some(
            (h) => !pre.includes(h.code) && h.code !== "cancelled_by_customer",
          )
        ) {
          update.review =
            "Verify pickup history before changing stock (" + code + ").";
          needSync = true;
          break;
        }
      }
      if (code === "picked" && !o.picked) {
        await all(t, o, "Pickup", at);
        o.picked = at;
        if (s.review?.startsWith("Verify pickup")) update.review = null;
      }
      if (code === "delivered") {
        await all(t, o, "Sale", at);
        o.delivered = at;
      }
      if (cancelled || returns.includes(code)) {
        if (!o.picked && !o.stopped) await all(t, o, "Release", at);
        o.stopped = true;
        if (s.issue?.startsWith("Booking in progress")) update.issue = null;
        if (!update.review) update.review = null;
        const held = o.payments.find((p) => p.state === "correcting");
        if (held)
          await t.payment.update({
            where: { ref: held.ref },
            data: { kind: "advance", state: "verified" },
          });
      }
      if (code === "lost")
        update.review = "Lost in transit. Review with Shadowfax.";
      last = at;
      o.status = code;
      history.push(e);
    }
    if (needSync && !details) update.nextSync = now;
    await t.order.update({
      where: { id },
      data: {
        status: o.status,
        picked: o.picked,
        delivered: o.delivered,
        stopped: o.stopped,
      },
    });
    await t.shipment.update({
      where: { orderId: id },
      data: { ...update, history, lastEvent: last },
    });
  }, id);
}
export async function sync(id, manualAwb) {
  const o = await order(db, id),
    s = o.shipment,
    awb = s?.awb || manualAwb;
  check(s && validAwb(awb), "Find the AWB in Shadowfax 360 before syncing.");
  environment(s);
  try {
    const r = await api("v4/clients/orders/" + awb + "/track/"),
      d = r.order_details;
    check(
      r.message === "Success" &&
        d?.awb_number === awb &&
        d.client_order_id === id &&
        Array.isArray(r.tracking_details),
      "Tracking did not match this order.",
    );
    const events = r.tracking_details.map((h) => {
      check(
        !h.awb_number || h.awb_number === awb,
        "Unexpected AWB in tracking history.",
      );
      return event(h.status_id, h.created, h.remarks);
    });
    const latest = events.sort((a, b) => a.at.localeCompare(b.at)).at(-1);
    if (!latest || latest.code !== d.status) {
      await db.shipment.update({
        where: { orderId: id },
        data: {
          review:
            "Tracking history disagrees with current status. Check Shadowfax.",
        },
      });
      check(false, "Incomplete or conflicting tracking history.");
    }
    await apply(id, awb, events, d);
  } catch (e) {
    await db.shipment.update({
      where: { orderId: id },
      data: {
        warning: e.status
          ? e.message
          : "Tracking unavailable. Last status retained.",
        failures: { increment: 1 },
        nextSync: new Date(
          Date.now() +
            Math.min(86400000, interval() * 2 ** Math.min(7, s.failures)),
        ),
      },
    });
    throw e;
  }
}
export async function processCallbacks() {
  const rows = await db.callback.findMany({
    where: { done: false },
    orderBy: { received: "asc" },
    take: 50,
  });
  for (const { key, payload: p } of rows) {
    await apply(p.id, p.awb, [p]);
    await db.callback.update({ where: { key }, data: { done: true } });
  }
}
