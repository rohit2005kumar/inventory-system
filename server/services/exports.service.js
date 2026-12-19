import ExcelJS from "exceljs";
import {
  matchDate,
  sum,
  filterRows,
  availability,
  statuses,
  choices,
  money,
  day,
} from "../domain/warehouse.js";

import { check } from "../utils/validation.js";
const orderCols = [
  "Order",
  "Created",
  "Delivered",
  "Customer",
  "Mobile",
  "AWB",
  "Status",
  "Payment choice",
  "Total INR",
  "Delivery INR",
  "Verified upfront INR",
  "Original COD INR",
  "Booked COD INR",
  "Collection INR",
  "Customer payment",
  "Settlement",
  "Fees INR",
  "Refund INR",
  "Payout INR",
  "Payout reference",
  "Difference INR",
];
function orderRow(o) {
  const m = money(o),
    p = o.payments.find((x) => x.kind === "payout");
  return [
    o.id,
    day(o.created),
    o.delivered ? day(o.delivered) : "",
    o.customer.name,
    o.customer.mobile,
    o.shipment?.awb,
    statuses[o.status],
    choices[o.choice],
    o.total / 100,
    o.delivery / 100,
    m.upfront / 100,
    o.shipment ? o.shipment.cod / 100 : null,
    m.booked == null ? null : m.booked / 100,
    m.collected / 100,
    m.customer,
    m.settlement,
    m.fee / 100,
    m.refunded / 100,
    m.payout / 100,
    p?.payoutId,
    (m.collected - m.fee - m.payout) / 100,
  ];
}
export async function workbook(type, data, f) {
  const specs = {
    inventory: [
      [
        "SKU",
        "Name",
        "Type",
        "Available",
        "Reserved",
        "In transit",
        "Low threshold",
        "Price INR",
      ],
      (p) => [
        p.sku,
        p.name,
        p.kind,
        availability(p, data.products),
        p.reserved,
        p.transit,
        p.threshold,
        p.price / 100,
      ],
    ],
    movements: [
      [
        "Timestamp IST",
        "SKU",
        "Movement",
        "Quantity",
        "Order",
        "AWB",
        "Reason",
        "Available before",
        "Available after",
        "Reserved before",
        "Reserved after",
        "Transit before",
        "Transit after",
      ],
      (m) => [
        new Date(m.date).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }),
        m.sku,
        m.type,
        m.qty,
        m.orderId,
        m.awb,
        m.reason,
        ...["available", "reserved", "transit"].flatMap((k) => [
          m.before[k],
          m.after[k],
        ]),
      ],
    ],
    orders: [orderCols, orderRow],
    sales: [orderCols, orderRow],
    payments: [
      [
        "Payment date",
        "Order",
        "AWB",
        "Entry",
        "Reference",
        "Source",
        "State",
        "Amount INR",
        "Fee INR",
        "Payout reference",
        "Booked COD INR",
        "Refund decision",
      ],
      (p) => [
        day(p.date),
        p.orderId,
        p.o.shipment?.awb,
        p.kind,
        p.ref,
        p.source,
        p.state,
        p.amount / 100,
        p.fee / 100,
        p.payoutId,
        money(p.o).booked == null ? null : money(p.o).booked / 100,
        p.kind === "refund" ? p.o.refundDecision : "",
      ],
    ],
  };
  check(Object.hasOwn(specs, type), "Unknown export.");
  const [cols, row] = specs[type],
    book = new ExcelJS.Workbook(),
    sheet = book.addWorksheet(type, {
      views: [{ state: "frozen", ySplit: 4, xSplit: 1 }],
    });
  const rows = filterRows(type, data, f);
  sheet.mergeCells(2, 1, 2, Math.min(8, cols.length));
  sheet.getCell("A2").value =
    "Ayudravya   /   " +
    type.toUpperCase() +
    "     •     " +
    (f.from || "Start") +
    " to " +
    (f.to || "Today") +
    " IST     •     " +
    (type === "inventory" ? "Current balance, " : "") +
    new Date(data.asOf).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
  sheet.getCell("A2").font = {
    bold: true,
    size: 14,
    color: { argb: "FF164738" },
  };
  sheet.getRow(2).height = 30;
  sheet.getRow(4).values = cols;
  sheet.getRow(4).height = 24;
  sheet.getRow(4).eachCell((c) => {
    c.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF235646" },
    };
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
  });
  const values = rows.map(row);
  for (const r of values) sheet.addRow(r);
  cols.forEach((h, i) => {
    const c = sheet.getColumn(i + 1);
    c.width = values.reduce(
      (n, r) => Math.max(n, Math.min(55, String(r[i] ?? "").length + 3)),
      Math.max(15, h.length + 5),
    );
    if (h.endsWith("INR")) c.numFmt = '"₹"#,##0.00;[Red]("₹"#,##0.00);"-"';
    if (/AWB|Reference|reference|Mobile|SKU/.test(h)) c.numFmt = "@";
  });
  sheet.autoFilter = {
    from: { row: 4, column: 1 },
    to: { row: 4, column: cols.length },
  };
  if (type === "payments") {
    const payouts = book.addWorksheet("Bank reconciliation", {
      views: [{ state: "frozen", ySplit: 1 }],
    });
    payouts.columns = [
      "Payout ref",
      "Settlement IST",
      "Bank reference",
      "Gross INR",
      "Fee INR",
      "Expected INR",
      "Credit INR",
      "Difference INR",
      "Status",
      "AWBs",
    ].map((header, i) => ({ header, width: i > 7 ? 55 : 23 }));
    payouts.getRow(1).font = { bold: true };
    payouts.getColumn(1).numFmt = "@";
    payouts.getColumn(3).numFmt = "@";
    for (let i = 4; i <= 8; i++) payouts.getColumn(i).numFmt = '"₹"#,##0.00';
    for (const p of data.payouts.filter((p) => matchDate(p.date, f))) {
      const gross = sum(p.lines, (x) => x.gross),
        fee = sum(p.lines, (x) => x.fee);
      payouts.addRow([
        p.ref,
        day(p.date),
        p.source,
        gross / 100,
        fee / 100,
        (gross - fee) / 100,
        p.credit / 100,
        (p.credit - gross + fee) / 100,
        p.issue || "Settled",
        p.lines.map((x) => x.awb).join(", "),
      ]);
    }
  }
  return book.xlsx.writeBuffer();
}
