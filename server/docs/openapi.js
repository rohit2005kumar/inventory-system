import { choices, day, kinds, statuses } from "../domain/warehouse.js";
const str = { type: "string" },
  integer = { type: "integer" },
  bool = { type: "boolean" },
  date = { ...str, format: "date" };
const any = { type: "object", additionalProperties: true };
const cash = {
  type: "number",
  minimum: 0,
  description: "INR, up to two decimal places",
};
const paise = { ...integer, minimum: 0, description: "Integer paise" };
const list = (items) => ({ type: "array", items });
const values = (...items) => ({ ...str, enum: items });
const obj = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  ...(required.length ? { required } : {}),
});
const json = (schema) => ({ "application/json": { schema } });
const line = obj({ sku: str, qty: { ...integer, minimum: 1 } });
const choice = values(...Object.keys(choices));
const product = obj(
  {
    sku: str,
    name: str,
    kind: values(...kinds),
    price: cash,
    opening: integer,
    threshold: integer,
    photo: {
      ...str,
      description: "Optional base64 JPEG, PNG or WebP data URL",
    },
    components: list(line),
    rules: list(obj({ ...line.properties, basis: values("parcel", "unit") })),
  },
  ["sku", "name", "kind", "price"],
);
const receipt = obj({ ref: str, source: str, amount: cash, date });
const order = obj(
  {
    customer: obj({
      name: str,
      mobile: str,
      address: str,
      city: str,
      state: str,
      pin: str,
    }),
    items: list(line),
    delivery: cash,
    choice,
    payment: receipt,
    expected: paise,
  },
  ["customer", "items", "choice"],
);
const query = (name, schema = str) => ({ name, in: "query", schema });
const range = [query("from", date), query("to", date)];
const filters = [
  query("q"),
  ...range,
  query("status", values(...new Set(Object.values(statuses)))),
  query("customer"),
  query("settlement"),
  query("choice"),
  query(
    "metric",
    values(
      "sales",
      "advances",
      "awaiting",
      "unconfirmed",
      "pending",
      "refund",
      "review",
    ),
  ),
];
const stock = [
  query("q"),
  query("kind", values(...kinds)),
  query("archive", values("yes", "no")),
  query("metric", values("low", "stock")),
];
const moves = [query("q"), ...range, query("sku"), query("type")];
const file = (mime) => ({
  [mime]: { schema: { type: "string", format: "binary" } },
});
export function specification() {
  const paths = {};
  const auth = "Admin",
    catalog = "Inventory",
    orders = "Orders",
    payments = "Payments",
    shipping = "Shadowfax",
    reports = "Reports";
  function route(tag, path, summary, options = {}) {
    const {
      body,
      example,
      params = [],
      result = any,
      content,
      security,
      description,
    } = options;
    const method = body ? "post" : "get";
    const parameters = [...params];
    if (path.includes("{id}"))
      parameters.push({
        name: "id",
        in: "path",
        required: true,
        schema: str,
        example: tag === catalog ? "EM-01" : "AY-101",
        description: tag === catalog ? "Product SKU" : "Order ID",
      });
    const entry = (paths["/api/" + path] ??= {});
    entry[method] = {
      summary,
      tags: [tag],
      description,
      security,
      parameters,
      requestBody: body
        ? {
            required: true,
            content: { "application/json": { schema: body, example } },
          }
        : undefined,
      responses: {
        200: { description: "Success", content: content || json(result) },
        ...Object.fromEntries(
          [400, 401, 403, 404, 409, 429, 500, 502, 503].map((code) => [
            code,
            { $ref: "#/components/responses/Error" },
          ]),
        ),
      },
    };
  }
  const empty = obj({});
  const today = day();
  const pay = { ref: "UPI-001", source: "UPI", date: today, amount: 500 };
  const admin = obj({
    id: integer,
    email: { ...str, format: "email" },
    role: values("ADMIN"),
  });
  const tokens = obj({
    owner: bool,
    role: values("ADMIN"),
    admin,
    tokenType: values("Bearer"),
    accessToken: str,
    expiresIn: integer,
    refreshToken: str,
    refreshExpiresAt: { ...str, format: "date-time" },
  });
  route(auth, "session", "Check admin session", {
    security: [{ BearerAuth: [] }, {}],
    result: obj({ owner: bool, role: { ...str, nullable: true } }),
  });
  route(auth, "auth/login", "Sign in as administrator", {
    security: [],
    description:
      "Copy accessToken into Authorize → BearerAuth. Keep refreshToken private for renewal.",
    body: obj({
      email: { ...str, format: "email", maxLength: 254 },
      password: { ...str, format: "password", minLength: 12, maxLength: 200 },
    }),
    example: { email: "admin@example.com", password: "" },
    result: tokens,
  });
  route(auth, "auth/me", "Get the signed-in admin", { result: admin });
  route(auth, "auth/refresh", "Rotate your refresh token", {
    security: [],
    body: obj({ refreshToken: str }),
    example: { refreshToken: "" },
    result: tokens,
    description:
      "Send the current refresh token once. Replace both tokens and update Authorize. Renewal expires seven days after login.",
  });
  route(auth, "auth/logout", "Revoke this login and both tokens", {
    body: empty,
    example: {},
    result: obj({ success: bool }),
  });
  for (const name of ["login", "logout"]) {
    paths["/api/" + name] = {
      post: {
        ...paths["/api/auth/" + name].post,
        summary: "Alias for POST /api/auth/" + name,
      },
    };
  }
  route(catalog, "inventory", "Search stock and combo availability", {
    params: stock,
    result: list(any),
  });
  route(catalog, "movements", "Read inventory history", {
    params: moves,
    result: list(any),
  });
  const sample = {
    sku: "EM-01",
    name: "Energy Men",
    kind: "Product",
    price: 2499,
    opening: 100,
    threshold: 5,
    rules: [],
  };
  route(catalog, "products", "Add a product, sample, packaging SKU or combo", {
    body: product,
    example: sample,
    description:
      "Combo components are physical SKU and qty pairs. Packaging rules require sku, qty and basis (unit or parcel).",
  });
  route(catalog, "products/{id}", "Replace product details, preserving stock", {
    body: product,
    example: sample,
    description:
      "SKU and kind are permanent. Use adjust to change stock. Include all components and rules.",
  });
  route(catalog, "products/{id}/archive", "Archive or restore a SKU", {
    body: obj({ archived: bool }),
    example: { archived: true },
  });
  route(catalog, "products/{id}/adjust", "Record a stock movement", {
    body: obj(
      {
        type: values("Addition", "Correction", "Damage", "Used"),
        qty: integer,
        reason: str,
        date,
      },
      ["type", "qty", "reason"],
    ),
    example: {
      type: "Addition",
      qty: 10,
      reason: "Replenishment",
      date: today,
    },
  });
  route(orders, "orders", "Find orders and balances", {
    params: filters,
    result: list(any),
  });
  route(orders, "orders/{id}", "Read order, tracking, payments and balance", {
    result: obj(
      {
        id: str,
        total: paise,
        status: str,
        balance: any,
        items: list(any),
        payments: list(any),
      },
      [],
    ),
  });
  route(orders, "orders", "Save a draft at current selling prices", {
    body: order,
    example: {
      customer: {
        name: "Example Customer",
        mobile: "9876543210",
        address: "10 Example Road",
        city: "Bengaluru",
        state: "Karnataka",
        pin: "560008",
      },
      items: [{ sku: "EM-01", qty: 1 }],
      choice: "split",
      delivery: 0,
      payment: pay,
    },
    result: obj({ id: str }),
  });
  const action = (tag, key, title, body = empty, example = {}, description) =>
    route(tag, "orders/{id}/" + key, title, { body, example, description });
  action(orders, "confirm", "Reserve all stock or flag a shortage");
  action(orders, "cancel", "Cancel an unbooked order");
  action(
    orders,
    "inspect",
    "Inspect a physically received return",
    obj({
      received: bool,
      items: {
        type: "object",
        additionalProperties: obj({
          good: integer,
          bad: integer,
          missing: integer,
        }),
      },
    }),
    { received: true, items: { "EM-01": { good: 1, bad: 0, missing: 0 } } },
  );
  route(payments, "payments", "List dated payment entries", {
    params: filters,
    result: list(any),
  });
  action(
    payments,
    "payment",
    "Record, verify or resolve a payment",
    obj(
      {
        action: values("add", "verify", "fail", "choice", "collect", "refund"),
        ...receipt.properties,
        choice,
        confirmed: bool,
        decision: str,
      },
      ["action"],
    ),
    { action: "verify", ref: pay.ref },
    "Verify or fail by ref. For add, collect and refund include amount, ref, date and source. Refund also requires decision. For choice send choice and confirmed true. Verify against the actual payment source first.",
  );
  route(payments, "payouts", "Match a bank credit to one or more AWBs", {
    body: obj(
      {
        ref: str,
        credit: cash,
        source: str,
        date,
        confirmed: bool,
        csv: str,
        lines: list(obj({ awb: str, order: str, gross: cash, fee: cash })),
      },
      ["ref", "credit", "source", "date", "confirmed"],
    ),
    example: {
      ref: "PAYOUT-01",
      source: "UTR-01",
      date: today,
      credit: 1950,
      confirmed: true,
      lines: [{ order: "AY-101", awb: "SF000001", gross: 1999, fee: 49 }],
    },
    description:
      "Use a bank reference as source. Alternatively send CSV text with columns awb,order,gross,fee. A non-null issue means review is required.",
  });
  action(
    shipping,
    "service",
    "Check pickup, delivery and return serviceability",
  );
  action(
    shipping,
    "book",
    "Book one shipment",
    obj(
      { weight: { type: "number" }, expected: paise, eway: str, gstin: str },
      ["weight", "expected"],
    ),
    { weight: 0.5, expected: 199900 },
    "Weight in kg. Expected is the verified balance in paise. This sends an actual courier request when configured.",
  );
  action(
    shipping,
    "sync",
    "Sync tracking or look up an existing AWB",
    obj({ awb: str }, []),
  );
  action(shipping, "cancel-request", "Request cancellation with Shadowfax");
  action(
    shipping,
    "clear-unbooked",
    "Record courier confirmation that no shipment exists",
    obj({ reference: str, checked: bool }),
    { reference: "", checked: false },
  );
  action(
    shipping,
    "check-label",
    "Verify an unreadable label against the official PDF",
    obj({ awb: str, amount: cash }),
    { awb: "SF000001", amount: 1999 },
  );
  route(shipping, "orders/{id}/label", "Get the verified shipping label", {
    params: [query("download", values("1"))],
    content: file("application/pdf"),
  });
  route(
    shipping,
    "v1/webhooks/shadowfax",
    "Receive authenticated forward events",
    {
      security: [{ Courier: [] }],
      body: obj(
        {
          client_id: { oneOf: [str, integer] },
          order_id: str,
          awb_number: str,
          type: values("FWD"),
          event: str,
          event_timestamp: { ...str, format: "date-time" },
          comments: str,
        },
        [
          "client_id",
          "order_id",
          "awb_number",
          "type",
          "event",
          "event_timestamp",
        ],
      ),
      content: { "text/plain": { schema: str } },
    },
  );
  route(reports, "state", "Get the complete warehouse snapshot");
  route(reports, "reports", "Get period totals and current balances", {
    params: range,
    result: obj({ asOf: str, period: any, current: any }),
  });
  route(reports, "sales", "List sales by delivery date", {
    params: filters,
    result: list(any),
  });
  route(reports, "export/{type}", "Download a filtered Excel workbook", {
    params: [
      {
        in: "path",
        name: "type",
        required: true,
        schema: values("inventory", "movements", "orders", "sales", "payments"),
      },
      ...new Map(
        [...filters, ...moves, ...stock]
          .filter((p) => p.name !== "type")
          .map((p) => [p.name, p.name === "metric" ? query("metric") : p]),
      ).values(),
    ],
    content: file(
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ),
  });
  return {
    openapi: "3.0.3",
    info: {
      title: "Ayudravya Inventory API",
      version: "1.0.0",
      description:
        "Sign in with POST /api/auth/login. Paste only accessToken into Authorize → BearerAuth. Verify with GET /api/auth/me. Access lasts 15 minutes. Courier is only for Shadowfax callbacks. Amounts in JSON responses are integer paise. Send rupees for input amounts except expected, which uses paise. Date ranges are inclusive in India time. Try it out writes to the connected database.",
    },
    tags: [auth, catalog, orders, payments, shipping, reports].map((name) => ({
      name,
    })),
    security: [{ BearerAuth: [] }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          bearerFormat: "JWT",
          description:
            "Paste only the accessToken. Swagger adds the Bearer prefix.",
        },
        Courier: {
          type: "apiKey",
          in: "header",
          name: "Authorization",
          description: "Dedicated callback token only.",
        },
      },
      responses: {
        Error: {
          description: "Request failed",
          content: json(obj({ error: str })),
        },
      },
    },
    paths,
  };
}
