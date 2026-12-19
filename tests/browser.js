import { cleanup } from "./neon.js";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
Object.assign(process.env, {
  SFX_TOKEN: "",
  APP_ORIGIN: "",
});
const { default: app } = await import("../server/app.js");
const { db } = await import("../server/config/database.js");
const { createAdmin, linkAdminEmail, login } =
  await import("../server/services/auth.service.js");
const { verifyAccess } = await import("../server/services/tokens.service.js");
await createAdmin("admin@example.com", "only-for-testing");
const server = app.listen(0, "127.0.0.1");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1360, height: 850 } });
page.setDefaultTimeout(30000);
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});
try {
  const password = "only-for-testing";
  const email = "admin@example.com";
  const prior = await login({ email, password });
  // Reproduce a password-only account in this disposable schema.
  await db.owner.update({ where: { id: 1 }, data: { email: null } });
  await assert.rejects(login({ email, password }), { status: 401 });
  await assert.rejects(linkAdminEmail("invalid"), { status: 400 });
  await linkAdminEmail(" ADMIN@EXAMPLE.COM ");
  await assert.rejects(verifyAccess(prior.accessToken), { status: 401 });
  await assert.rejects(linkAdminEmail("different@example.com"), {
    status: 409,
  });
  await assert.rejects(login({ password }), { status: 400 });
  await assert.rejects(login({ email: "wrong@example.com", password }), {
    status: 401,
  });
  await assert.rejects(login({ email, password: "wrong-password" }), {
    status: 401,
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  await page.goto(origin);
  await page
    .locator(".opblock")
    .first()
    .waitFor({ state: "attached", timeout: 15000 });
  const spec = await (await page.request.get(origin + "/openapi.json")).json();
  assert.deepEqual(
    spec.paths["/api/login"].post.requestBody.content["application/json"].schema
      .required,
    ["email", "password"],
  );
  const count = Object.values(spec.paths).reduce(
    (n, ops) => n + Object.keys(ops).length,
    0,
  );
  assert.equal(await page.locator(".opblock").count(), count);
  const loginForm = page
    .locator(".opblock-post")
    .filter({ hasText: "/api/auth/login" })
    .first();
  await loginForm.locator(".opblock-summary").click();
  await loginForm.getByText("Try it out", { exact: true }).click();
  await loginForm
    .locator("textarea")
    .first()
    .fill(
      JSON.stringify({
        email: "admin@example.com",
        password: "only-for-testing",
      }),
    );
  const response = page.waitForResponse((r) =>
    r.url().endsWith("/api/auth/login"),
  );
  await loginForm.locator("button.execute").click();
  const r = await response;
  assert.equal(r.status(), 200);
  const grant = await r.json();
  assert.equal(grant.expiresIn, 900);
  assert.equal(r.headers()["set-cookie"], undefined);
  await page.locator(".auth-wrapper button.authorize").click();
  const modal = page.locator(".dialog-ux");
  const bearer = modal
    .locator(".auth-container")
    .filter({ hasText: "BearerAuth" });
  await bearer.locator("input").fill(grant.accessToken);
  await bearer.locator("button.authorize").click();
  await modal
    .getByRole("button", { name: "Close", exact: true })
    .last()
    .click();
  const me = page
    .locator(".opblock-get")
    .filter({ hasText: "/api/auth/me" })
    .first();
  await me.locator(".opblock-summary").click();
  await me.getByText("Try it out", { exact: true }).click();
  const identity = page.waitForResponse((r) =>
    r.url().endsWith("/api/auth/me"),
  );
  await me.locator("button.execute").click();
  assert.deepEqual(await (await identity).json(), {
    id: 1,
    email,
    role: "ADMIN",
  });
  const headers = { Authorization: "Bearer " + grant.accessToken };
  for (const endpoint of [
    "reports",
    "inventory",
    "orders",
    "sales",
    "payments",
    "movements",
    "state",
  ]) {
    const res = await page.request.get(origin + "/api/" + endpoint, {
      headers,
    });
    assert.equal(res.status(), 200, endpoint);
  }
  const profile = origin + "/api/auth/me";
  const refresh = (refreshToken) =>
    page.request.post(origin + "/api/auth/refresh", { data: { refreshToken } });
  assert.equal((await page.request.get(profile)).status(), 401);
  for (const token of [grant.accessToken + "x", grant.refreshToken]) {
    assert.equal(
      (
        await page.request.get(profile, {
          headers: { Authorization: "Bearer " + token },
        })
      ).status(),
      401,
    );
  }
  const attempts = await Promise.all([
    refresh(grant.refreshToken),
    refresh(grant.refreshToken),
  ]);
  assert.deepEqual(attempts.map((r) => r.status()).sort(), [200, 401]);
  const updated = await attempts.find((r) => r.ok()).json();
  assert.equal(updated.refreshExpiresAt, grant.refreshExpiresAt);
  assert.equal((await page.request.get(profile, { headers })).status(), 401);
  const rotated = { Authorization: "Bearer " + updated.accessToken };
  assert.equal(
    (await page.request.get(profile, { headers: rotated })).status(),
    200,
  );
  assert.equal(
    (
      await page.request.post(origin + "/api/auth/logout", {
        headers: rotated,
        data: {},
      })
    ).status(),
    200,
  );
  assert.equal(
    (await page.request.get(profile, { headers: rotated })).status(),
    401,
  );
  assert.equal((await refresh(updated.refreshToken)).status(), 401);
  assert.deepEqual(errors, []);
  console.log(
    count +
      " Swagger operations, Bearer authorization, reports, rotation and logout passed.",
  );
} finally {
  await browser.close();
  server.close();
  await cleanup();
}
