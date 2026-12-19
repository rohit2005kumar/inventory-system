import { cleanup } from "./neon.js";
import { test, after } from "node:test";
import assert from "node:assert/strict";

import request from "supertest";
import ExcelJS from "exceljs";
import { day, money } from "../server/domain/warehouse.js";
Object.assign(process.env, {
  SFX_TOKEN: "fake",
  SFX_LIVE: "no",
  SFX_CLIENT_ID: "44",
  SFX_WEBHOOK_TOKEN: "callback-test",
  SFX_WAREHOUSE: JSON.stringify({
    pincode: 560008,
    name: "Test",
    address_line_1: "Test",
    city: "City",
    contact: "9876543210",
  }),
});
const { db } = await import("../server/config/database.js");
const { order } =
  await import("../server/repositories/warehouse.repository.js");
const { default: app } = await import("../server/app.js");
const { processCallbacks } =
  await import("../server/services/tracking.service.js");
const agent = request.agent(app),
  date = day();
after(async () => {
  await cleanup();
});
const post = async (path, body = {}, code = 200) => {
  const r = await agent.post("/api/" + path).send(body);
  assert.equal(r.status, code, path + " " + JSON.stringify(r.body));
  return r.body;
};
let timeline = [],
  last,
  wrong = false,
  timeout = false;
let labelCalls = 0,
  printed = 1999;
function pdfFixture(text) {
  const ops = "BT /F1 16 Tf 10 80 Td (" + text + ") Tj ET";
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 450 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Length " + ops.length + " >>\nstream\n" + ops + "\nendstream",
  ];
  let pdf = "%PDF-1.4\n",
    xref = "xref\n0 6\n0000000000 65535 f \n";
  objs.forEach((s, i) => {
    xref += String(pdf.length).padStart(10, "0") + " 00000 n \n";
    pdf += i + 1 + " 0 obj\n" + s + "\nendobj\n";
  });
  return Buffer.from(
    pdf +
      xref +
      "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" +
      pdf.length +
      "\n%%EOF",
  );
}
const details = new Map();
global.fetch = async (uri, options) => {
  const u = new URL(uri);
  if (u.host === "storage.googleapis.com")
    return new Response(
      pdfFixture(u.pathname.slice(1) + " COD Amount Rs. " + printed),
    );
  assert.equal(u.host, "dale.staging.shadowfax.in");
  if (uri.includes("generate_label")) {
    labelCalls++;
    return Response.json({
      message: "Success",
      data: {
        label_url:
          "https://storage.googleapis.com/" +
          JSON.parse(options.body).awb_number,
      },
    });
  }
  if (uri.includes("serviceability"))
    return Response.json([
      {
        code: u.searchParams.get("pincodes"),
        services: ["Regular", "RTO", "dc_pickup"],
      },
    ]);
  if (uri.endsWith("orders/")) {
    last = JSON.parse(options.body).order_details;
    const awb = "SF" + last.client_order_id.slice(3);
    const data = {
      ...last,
      awb_number: awb,
      cod_amount: wrong ? 2499 : last.cod_amount,
    };
    details.set(awb, data);
    if (timeout) throw Error("Timeout");
    return Response.json({ message: "Success", data });
  }
  if (uri.includes("track/"))
    return Response.json({
      message: "Success",
      order_details: {
        ...details.get(uri.split("/").at(-3)),
        status: timeline.at(-1).status_id,
      },
      tracking_details: timeline,
    });
  throw Error(uri);
};
const product = (sku, opening, kind = "Product", more = {}) =>
  post("products", { name: sku, sku, opening, kind, price: 1000, ...more });
const customer = {
  name: "=1+2",
  mobile: "9876543210",
  pin: "560008",
  address: "Test",
  city: "Test",
  state: "Test",
};
const pay = (ref, amount = 500) => ({ ref, amount, date, source: "UPI" });
const draft = (
  payment,
  items = [{ sku: "DUO", qty: 1 }],
  choice = payment ? "split" : "cod",
  code = 200,
) =>
  post("orders", { customer, items, choice, payment }, code).then((o) => o.id);
const action = (id, a, b, code) => post("orders/" + id + "/" + a, b, code);
const get = (id) => order(db, id);
const stock = (sku) => db.product.findUnique({ where: { sku } });
const verify = (id, ref) => action(id, "payment", { action: "verify", ref });
const book = async (id, code = 200) =>
  action(id, "book", { weight: 1, expected: money(await get(id)).due }, code);
const timelineStart = Date.now() - 100000;
const at = (i) => new Date(timelineStart + i * 1000).toISOString();
async function hook(id, event, i, code = 200) {
  const r = await request(app)
    .post("/api/v1/webhooks/shadowfax")
    .set("Authorization", code === 401 ? "bad" : "callback-test")
    .send({
      client_id: 44,
      order_id: id,
      awb_number: "SF" + id.slice(3),
      type: "FWD",
      event,
      event_timestamp: at(i),
    });
  assert.equal(r.status, code, JSON.stringify(r.body));
  await processCallbacks();
}
const track = (...codes) => {
  timeline = codes.map((status_id, i) => ({ status_id, created: at(i) }));
};
let first;
test("private API, owner setup and isolated product catalog", async () => {
  await request(app).get("/api/export/orders").expect(401);
  await request(app).get("/api/state").expect(401);
  const password = "only-for-testing";
  await post("login", { password, setup: true }, 403);
  const email = "admin@example.com";
  await post("login", { email, password }, 401);
  const { createAdmin } = await import("../server/services/auth.service.js");
  await createAdmin(email, password);
  await assert.rejects(createAdmin("other@example.com", "another-password"), {
    code: "P2002",
  });
  await post("login", { password }, 400);
  await post("login", { email: "other@example.com", password }, 401);
  await post("login", { email, password: "wrong-password" }, 401);
  const grant = await post("login", { email: " ADMIN@EXAMPLE.COM ", password });
  assert.equal(grant.role, "ADMIN");
  agent.set("Authorization", "Bearer " + grant.accessToken);
  assert.equal(
    (await agent.get("/api/session").expect(200)).body.role,
    "ADMIN",
  );
  await product("BOX", 30, "Packaging");
  await product("E", 100, "Product", {
    rules: [{ sku: "BOX", qty: 1, basis: "parcel" }],
  });
  await product("R", 100);
  await product("DUO", 0, "Combo", {
    price: 2499,
    components: [
      { sku: "E", qty: 1 },
      { sku: "R", qty: 1 },
    ],
    rules: [{ sku: "BOX", qty: 1, basis: "parcel" }],
  });
});
test("exact advance and booking freeze, reject duplicates and overpayments", async () => {
  first = await draft(pay("A"));
  assert.equal((await stock("E")).available, 100);
  await action(first, "confirm");
  await book(first, 400);
  await draft(pay("A"), undefined, undefined, 409);
  await draft(pay("B", 2500), undefined, undefined, 400);
  await draft(pay("B", -1), undefined, undefined, 400);
  await verify(first, "A");
  await book(first);
  assert.equal(last.cod_amount, 1999);
  assert.equal(last.product_value, 2499);
  await book(first, 400);
  const before = await stock("BOX");
  printed = 2499;
  await agent.get("/api/orders/" + first + "/label").expect(400);
  printed = 1999;
  await agent.get("/api/orders/" + first + "/label").expect(200);
  await agent.get("/api/orders/" + first + "/label?download=1").expect(200);
  assert.equal(labelCalls, 2);
  assert.deepEqual(await stock("BOX"), before);
  await hook(first, "picked", 1, 401);
  await hook(first, "delivered", 2);
  assert.equal((await stock("E")).reserved, 1);
  track("new", "picked", "delivered");
  await action(first, "sync");
  await hook(first, "delivered", 3);
  await hook(first, "recd_at_fwd_hub", 1);
  assert.equal((await get(first)).status, "delivered");
  assert.equal((await stock("BOX")).reserved, 0);
  assert.equal(
    await db.movement.count({ where: { type: "Sale", orderId: first } }),
    2,
  );
  assert.equal(money(await get(first)).settlement, "Awaiting confirmation");
});
test("bank reconciliation, partial, repeated and literal Excel cells", async () => {
  await action(first, "payment", { ...pay("cash", 1999), action: "collect" });
  const o = await get(first);
  const p = {
    ref: "p01",
    source: "bank0001",
    credit: 1900,
    date,
    confirmed: true,
    csv: "awb,order,gross,fee\n" + o.shipment.awb + "," + first + ",1999,49",
  };
  assert.ok((await post("payouts", p)).issue);
  p.credit = 1950;
  assert.equal((await post("payouts", p)).issue, null);
  await post("payouts", p, 400);
  assert.equal(money(await get(first)).payout, 195000);
  const r = await agent
    .get(
      "/api/export/sales?from=" + day(o.delivered) + "&to=" + day(o.delivered),
    )
    .buffer(true)
    .parse((res, cb) => {
      const parts = [];
      res.on("data", (c) => parts.push(c));
      res.on("end", () => cb(null, Buffer.concat(parts)));
    })
    .expect(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(r.body);
  const sheet = workbook.worksheets[0];
  assert.equal(sheet.rowCount, 5);
  assert.equal(sheet.getCell("D5").value, "=1+2");
  assert.equal(sheet.getCell("I5").value, 2499);
  assert.equal(sheet.getCell("S5").value, 1950);
});
test("fractional receipt and incorrect COD block dispatch", async () => {
  const id = await draft(pay("B", 499.5));
  await action(id, "confirm");
  await verify(id, "B");
  wrong = true;
  await book(id);
  wrong = false;
  assert.equal(last.cod_amount, 1999.5);
  assert.ok((await get(id)).shipment.issue);
  await agent.get("/api/orders/" + id + "/label").expect(400);
});
test("combo overlap, one box, repeated pickup, return inspection, refund review", async () => {
  const id = await draft(pay("C"), [
    { sku: "DUO", qty: 2 },
    { sku: "E", qty: 1 },
  ]);
  const e = await stock("E"),
    box = await stock("BOX");
  await action(id, "confirm");
  await verify(id, "C");
  await book(id);
  await hook(id, "picked", 1);
  await hook(id, "picked", 2);
  assert.equal((await stock("E")).available, e.available - 3);
  assert.equal((await stock("BOX")).available, box.available - 1);
  await hook(id, "rto_d", 3);
  assert.equal(money(await get(id)).refund, true);
  await action(id, "inspect", {
    received: true,
    items: {
      E: { good: 2, bad: 1, missing: 0 },
      R: { good: 1, bad: 0, missing: 1 },
    },
  });
  assert.equal((await stock("E")).available, e.available - 1);
  assert.equal((await stock("BOX")).available, box.available - 1);
  await action(id, "payment", {
    ...pay("refund"),
    decision: "Full refund",
    action: "refund",
  });
  assert.equal(money(await get(id)).refund, false);
});
test("competing reservations and shortage preserve receipts", async () => {
  await product("LAST", 1, "Sample", { price: 0 });
  const items = [
    { sku: "E", qty: 1 },
    { sku: "LAST", qty: 1 },
  ];
  const ids = await Promise.all(
    ["D", "F"].map((ref) => draft(pay(ref), items)),
  );
  const e = await stock("E");
  await Promise.all(ids.map((id) => action(id, "confirm")));
  const result = await Promise.all(ids.map(get));
  assert.equal(
    result.filter((o) => o.status === "short" && o.payments.length === 1)
      .length,
    1,
  );
  assert.equal((await stock("E")).available, e.available - 1);
});
test("booking timeout, AWB recovery, full COD and verified pre-pickup cancellation", async () => {
  const id = await draft();
  await action(id, "confirm");
  timeout = true;
  await book(id);
  timeout = false;
  assert.equal((await get(id)).shipment.phase, "uncertain");
  await action(id, "cancel", {}, 400);
  track("new", "cancelled_by_customer");
  await action(id, "sync", { awb: "SF" + id.slice(3) });
  assert.ok((await get(id)).stopped);
  assert.equal(last.cod_amount, 2499);
});
test("prepaid and additional receipt held until corrected AWB", async () => {
  const id = await draft(pay("G", 2499), undefined, "prepaid");
  await action(id, "confirm");
  await verify(id, "G");
  await book(id);
  assert.equal(last.payment_mode, "prepaid");
  assert.equal(last.cod_amount, 0);
  const b = await draft();
  await action(b, "confirm");
  await book(b);
  await action(b, "payment", { ...pay("H"), action: "add" });
  await verify(b, "H");
  track("new");
  await action(b, "sync");
  assert.ok((await get(b)).shipment.issue);
  details.get("SF" + b.slice(3)).cod_amount = 1999;
  await action(b, "sync");
  assert.equal(money(await get(b)).booked, 199900);
  assert.equal((await get(b)).shipment.cod, 249900);
});

test("uncertain attempt cannot be repeated until absence is confirmed", async () => {
  const id = await draft();
  await action(id, "confirm");
  timeout = true;
  await book(id);
  timeout = false;
  await book(id, 400);
  await action(
    id,
    "clear-unbooked",
    { checked: false, reference: "TEST" + id },
    400,
  );
  await action(id, "clear-unbooked", { checked: true, reference: "TEST" + id });
  await book(id);
  assert.equal((await get(id)).shipment.phase, "active");
});
test("two AWBs, one payout credit and exactly one allocation per collection", async () => {
  const lines = [];
  for (const ref of ["MULTI1", "MULTI2"]) {
    const id = await draft();
    await action(id, "confirm");
    await book(id);
    await hook(id, "picked", 1);
    await hook(id, "delivered", 2);
    await action(id, "payment", { ...pay(ref, 2499), action: "collect" });
    lines.push({
      order: id,
      awb: (await get(id)).shipment.awb,
      gross: 2499,
      fee: 49,
    });
  }
  const batch = {
    source: "bank02",
    credit: 4900,
    ref: "multi",
    date,
    confirmed: true,
    lines,
  };
  assert.equal((await post("payouts", batch)).issue, null);
  assert.ok(
    (await post("payouts", { ...batch, ref: "multi-copy", source: "bank03" }))
      .issue,
  );
  assert.equal(await db.payment.count({ where: { payoutId: "MULTI" } }), 2);
});
test("optional feed matches by AWB and requires corresponding bank credit", async () => {
  const { ingest } = await import("../server/services/settlements.service.js");
  const id = await draft();
  await action(id, "confirm");
  await book(id);
  await hook(id, "picked", 1);
  await hook(id, "delivered", 2);
  await action(id, "payment", { ...pay("FEED-COD", 2499), action: "collect" });
  const batch = {
    ref: "SFX-P03",
    date,
    lines: [
      { order: id, awb: (await get(id)).shipment.awb, gross: 2499, fee: 49 },
    ],
  };
  await ingest([batch]);
  assert.ok(money(await get(id)).payable);
  batch.bank = {
    date,
    confirmed: true,
    payoutReference: batch.ref,
    reference: "BANK03",
    amount: 2450,
  };
  await ingest([batch, batch]);
  assert.equal(money(await get(id)).payout, 245000);
});
