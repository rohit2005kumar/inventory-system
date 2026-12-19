import { write, db } from "../config/database.js";
import { order } from "../repositories/warehouse.repository.js";
import { check, field, amount } from "../utils/validation.js";
import { money } from "../domain/warehouse.js";
const env = process.env;
const staging = "https://dale.staging.shadowfax.in";
export function config() {
  const live = env.SFX_LIVE === "yes";
  const host = live ? env.SFX_HOST : staging;
  check(
    env.SFX_TOKEN &&
      env.SFX_CLIENT_ID &&
      /^https:\/\/[a-z0-9.-]+\.shadowfax\.in$/.test(host),
    "Configure Shadowfax credentials and host on the server first.",
    503,
  );
  check(
    !live || env.SFX_STAGING_VERIFIED === "yes",
    "Verify the account in staging before live dispatch.",
  );
  return { host, live };
}
export async function api(path, data) {
  const { host } = config();
  const r = await fetch(host + "/api/" + path, {
    method: data ? "POST" : "GET",
    headers: {
      Authorization: "Token " + env.SFX_TOKEN,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(data),
    redirect: "error",
    signal: AbortSignal.timeout(9000),
  });
  check(
    r.ok,
    "Shadowfax returned HTTP " +
      r.status +
      ". Check account settings or retry sync.",
    502,
  );
  return r.json();
}
function warehouse() {
  let w;
  try {
    w = JSON.parse(env.SFX_WAREHOUSE || "{}");
  } catch {}
  check(
    w?.name &&
      w?.address_line_1 &&
      w?.city &&
      w?.contact &&
      /^\d{6}$/.test(w?.pincode),
    "Set the warehouse address and PIN on the server.",
  );
  return w;
}
export async function service(o) {
  config();
  const w = warehouse(),
    surface = env.SFX_SERVICE === "Surface";
  for (const [service, pin, tier] of [
    [
      "warehouse_pickup",
      w.pincode,
      surface ? "surface_dc_pickup" : "dc_pickup",
    ],
    ["warehouse_return", w.pincode, surface ? "surface_RTO" : "RTO"],
    ["customer_delivery", o.customer.pin, surface ? "Surface" : "Regular"],
  ]) {
    const rows = await api(
      "v1/clients/serviceability/?service=" + service + "&pincodes=" + pin,
    );
    check(
      Array.isArray(rows) &&
        rows.some(
          (r) => String(r.code) === String(pin) && r.services?.includes(tier),
        ),
      service + " unavailable for " + pin + " (" + tier + ").",
    );
  }
  return { ok: true };
}
const mode = (cod) => (cod ? "cod" : "prepaid");
export function payload(o, parcel) {
  const c = o.customer,
    w = warehouse(),
    cod = money(o).due;
  const weight = Number(parcel.weight);
  check(weight > 0 && weight <= 1000, "Enter actual weight in kg.");
  const details = {
    client_order_id: o.id,
    product_value: (o.total - o.delivery) / 100,
    total_amount: o.total / 100,
    payment_mode: mode(cod),
    cod_amount: cod / 100,
    actual_weight: weight,
    order_service: env.SFX_SERVICE === "Surface" ? "Surface" : "Regular",
  };
  if (o.total - o.delivery >= 5000000) {
    check(/^\d{12}$/.test(parcel.eway), "Supply a 12 digit e-way bill.");
    Object.assign(details, {
      eway_bill: parcel.eway,
      gstin_number: field(parcel.gstin, "GSTIN", 50),
    });
  }
  return {
    order_details: details,
    customer_details: {
      name: c.name,
      contact: c.mobile,
      address_line_1: c.address,
      city: c.city,
      state: c.state,
      pincode: Number(c.pin),
    },
    pickup_details: { ...w, pickup_type: "warehouse" },
    return_details: { ...w, return_type: "origin" },
    product_details: o.items.map((p) => ({
      sku_name: p.name,
      sku_id: p.sku,
      price: p.price / 100,
      invoice_no: o.id,
      additional_details: { quantity: p.qty },
    })),
  };
}
export function agrees(d, cod) {
  try {
    return d.payment_mode === mode(cod) && amount(d.cod_amount) === cod;
  } catch {
    return false;
  }
}
export const validAwb = (v) =>
  typeof v === "string" && /^[A-Za-z0-9]{1,25}$/.test(v);
export async function book(id, parcel) {
  const original = await order(db, id);
  check(
    original.status === "confirmed" &&
      money(original).ready &&
      !original.shipment,
    "Confirm stock and verify all required receipts first.",
  );
  await service(original);
  const request = await write(async (t) => {
    const o = await order(t, id),
      m = money(o);
    check(
      o.status === "confirmed" &&
        m.ready &&
        !o.shipment &&
        parcel.expected === m.due,
      "Order changed. Check the final balance.",
    );
    check(
      !config().live ||
        o.choice !== "split" ||
        env.SFX_SPLIT_VERIFIED === "yes",
      "Verify reduced COD with this account in staging first.",
    );
    const body = payload(o, parcel);
    await t.shipment.create({
      data: {
        orderId: id,
        phase: "pending",
        total: o.total,
        advance: m.upfront,
        cod: m.due,
        parcel: { ...body.order_details, host: config().host },
        history: [],
        issue: "Booking in progress. Do not dispatch.",
      },
    });
    return body;
  }, id);
  let r;
  try {
    r = await api("v3/clients/orders/", request);
  } catch {}
  return write(async (t) => {
    const o = await order(t, id),
      s = o.shipment;
    if (s.phase !== "pending") return;
    const d = r?.data,
      duplicate = r?.message === "Failure" && r.AWB && r.COID === id;
    const awb = duplicate
      ? r.AWB
      : d?.client_order_id === id
        ? d.awb_number
        : null;
    const valid = validAwb(awb),
      ok = valid && r.message === "Success" && agrees(d, s.cod);
    let issue =
      "Booking uncertain. Check Shadowfax 360 for an existing AWB before proceeding.";
    if (valid)
      issue = duplicate
        ? "Duplicate response. Verify original AWB through Sync now."
        : "Payment or booking mismatch. Stop dispatch and verify with Shadowfax.";
    if (r?.message === "Failure" && !r.AWB && !d?.awb_number)
      issue =
        "Booking rejected. Check Shadowfax 360 and resolve before dispatch. " +
        JSON.stringify(r.errors || "").slice(0, 240);
    if (money(o).unsettled)
      issue =
        "Additional receipt. Stop dispatch and correct COD with Shadowfax.";
    else if (ok) issue = null;
    await t.shipment.update({
      where: { orderId: id },
      data: {
        awb: valid ? awb : null,
        phase: ok ? "active" : valid ? "review" : "uncertain",
        issue,
        lastSync: ok ? new Date() : null,
      },
    });
    if (ok) await t.order.update({ where: { id }, data: { status: "new" } });
    return { lookup: !!duplicate };
  }, id);
}
export function environment(s) {
  check(
    config().host === s.parcel.host,
    "Use the original booking environment.",
  );
}
export async function requestCancel(id) {
  const o = await order(db, id),
    s = o.shipment;
  check(s?.awb && !o.stopped && !o.delivered, "Cannot request cancellation.");
  environment(s);
  const r = await api("v3/clients/orders/cancel/", {
    request_id: s.awb,
    cancel_remarks: "Owner requested cancellation",
  });
  check(
    r.responseCode === 200,
    "Cancellation unconfirmed. Check Shadowfax 360.",
  );
  await db.shipment.update({
    where: { orderId: id },
    data: {
      review: "Cancellation requested. Hold dispatch until tracking confirms.",
      nextSync: new Date(),
    },
  });
}
export async function readLabel(bytes, awb, cod) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    useSystemFonts: false,
    verbosity: 0,
  }).promise;
  try {
    let text = "";
    for (let i = 1; i <= doc.numPages; i++)
      text +=
        " " +
        (await (await doc.getPage(i)).getTextContent()).items
          .map((x) => x.str)
          .join(" ");
    const found = [
      ...text.matchAll(
        /(?:\bCOD\b|cash on delivery|to collect|collect(?:able)? amount|amount payable|amount to collect)\s*(?:amount|amt|value)?[\s:.\-]*(?:₹|INR|Rs\.?)?\s*([\d,]+(?:\.\d+)?)/gi,
      ),
    ];
    const amounts = found.map((x) => amount(x[1].replaceAll(",", "")));
    const wrong =
      amounts.some((v) => v !== cod) || (/\bprepaid\b/i.test(text) && cod > 0);
    return wrong
      ? "wrong"
      : text.replace(/\s/g, "").includes(awb) &&
          (amounts.length || (!cod && /\bprepaid\b/i.test(text)))
        ? "ok"
        : "manual";
  } finally {
    await doc.destroy();
  }
}
export async function resolveMissing(id, b) {
  return write(async (t) => {
    const o = await order(t, id),
      s = o.shipment;
    check(
      s &&
        !s.awb &&
        o.status === "confirmed" &&
        b.checked === true &&
        (s.phase === "uncertain" ||
          (s.phase === "pending" && Date.now() - s.created.getTime() > 600000)),
      "Verify an unbooked order with Shadowfax before clearing it.",
    );
    for (const p of o.payments.filter(
      (p) =>
        p.kind === "additional" && ["held", "correcting"].includes(p.state),
    )) {
      await t.payment.update({
        where: { ref: p.ref },
        data: {
          state: p.state === "correcting" ? "verified" : "pending",
          kind: "advance",
        },
      });
      if (o.choice === "cod")
        await t.order.update({ where: { id }, data: { choice: "split" } });
    }
    const confirmation = field(b.reference, "Shadowfax support reference");
    await t.$executeRawUnsafe(
      'INSERT INTO "Unbooked" ("orderId","reference","snapshot") VALUES ($1,$2,$3::jsonb)',
      id,
      confirmation,
      JSON.stringify(s),
    );
    await t.shipment.delete({ where: { orderId: id } });
  }, id);
}
export async function label(id, verification) {
  const o = await db.order.findUniqueOrThrow({
    where: { id },
    include: { shipment: true, payments: true },
  });
  const s = o.shipment,
    m = money(o);
  check(
    s?.phase === "active" &&
      !s.issue &&
      (!s.review || s.review.startsWith("Label mismatch")) &&
      !o.stopped &&
      !o.picked &&
      !m.unsettled,
    "Dispatch is blocked. Verify shipment and payment first.",
  );
  environment(s);
  if (s.labelChecked && s.label) return s.label;
  let bytes = s.label;
  if (!bytes) {
    const r = await api("client/generate_label/", {
      awb_number: s.awb,
      file_type: "pdf",
    });
    check(r?.message === "Success" && r.data?.label_url, "Label unavailable.");
    const url = new URL(r.data.label_url);
    check(
      url.protocol === "https:" &&
        [
          "storage.googleapis.com",
          ...(env.SFX_LABEL_HOSTS || "").split(","),
        ].includes(url.hostname),
      "Verify and allow the official label host in server settings.",
    );
    const file = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
    check(
      file.ok && Number(file.headers.get("content-length")) < 8000000,
      "Could not load label.",
    );
    bytes = Buffer.from(await file.arrayBuffer());
    check(
      bytes.length <= 8000000 && bytes.subarray(0, 5).toString() === "%PDF-",
      "Invalid courier PDF.",
    );
  }
  const result = await readLabel(bytes, s.awb, m.booked);
  const checked =
    result === "ok" ||
    (result === "manual" &&
      verification &&
      verification.awb === s.awb &&
      amount(verification.amount) === m.booked);
  const wrong = result === "wrong" || (verification && !checked);
  await write(async (t) => {
    const current = await order(t, id);
    check(
      !current.shipment.issue &&
        (!current.shipment.review ||
          current.shipment.review.startsWith("Label mismatch")) &&
        !current.picked &&
        !current.stopped &&
        money(current).booked === m.booked &&
        !money(current).unsettled,
      "Shipment changed. Recheck before dispatch.",
    );
    await t.shipment.update({
      where: { orderId: id },
      data: {
        label: wrong ? null : bytes,
        labelChecked: !!checked,
        review: wrong
          ? "Label mismatch. Stop dispatch and correct the courier label."
          : null,
      },
    });
  }, id);
  check(!wrong, "Label mismatch. Dispatch blocked.");
  check(
    checked,
    "Check the official PDF in Shadowfax 360, then enter the printed AWB and collection amount to unlock printing.",
    409,
  );
  return bytes;
}
