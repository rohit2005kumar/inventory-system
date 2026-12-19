import { randomBytes, timingSafeEqual, scrypt, createHash } from "node:crypto";
import { promisify } from "node:util";
import { db } from "../config/database.js";
import { check } from "../utils/validation.js";
export const digest = (s) => createHash("sha256").update(s).digest("hex");
export const equal = (a, b) =>
  !!a && !!b && timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)));
const derive = async (s, salt) =>
  (
    await promisify(scrypt)(s, salt, 64, { N: 32768, maxmem: 67108864 })
  ).toString("hex");
const token = () => randomBytes(32).toString("hex");

function validate(password) {
  check(
    typeof password === "string" &&
      password.length >= 12 &&
      password.length <= 200,
    "Use 12–200 characters.",
  );
}
export function normalizeEmail(value) {
  const email = typeof value === "string" ? value.trim().toLowerCase() : "";
  const [name, domain, ...extra] = email.split("@");
  check(
    email.length <= 254 &&
      name.length <= 64 &&
      !extra.length &&
      /^[a-z0-9_+%'-]+(?:\.[a-z0-9_+%'-]+)*$/.test(name) &&
      domain?.includes(".") &&
      domain
        .split(".")
        .every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)),
    "Enter a valid admin email address.",
  );
  return email;
}
// Provisioning is available only to the private CLI with database access.
export async function createAdmin(email, password) {
  email = normalizeEmail(email);
  validate(password);
  const salt = token();
  const hash = salt + ":" + (await derive(password, salt));
  await db.$transaction(async (t) => {
    await t.owner.create({ data: { id: 1, email, hash } });
    await t.session.deleteMany();
  });
}
export async function linkAdminEmail(email) {
  email = normalizeEmail(email);
  await db.$transaction(async (t) => {
    const result = await t.owner.updateMany({
      where: { id: 1, email: null },
      data: { email },
    });
    check(
      result.count === 1,
      "No admin awaiting email setup. No changes made.",
      409,
    );
    await t.session.deleteMany();
  });
}
export async function login({ email, password, setup } = {}) {
  check(!setup, "Admin creation is disabled over HTTP.", 403);
  email = normalizeEmail(email);
  validate(password);
  const current = await db.owner.findUnique({ where: { id: 1 } });
  const [salt, h] = current?.hash.split(":") || [token(), token()];
  const passwordMatches = equal(h, await derive(password, salt));
  check(
    passwordMatches && current?.email === email,
    "Invalid email or password.",
    401,
  );
  const { startSession } = await import("./tokens.service.js");
  return startSession(current.email);
}
export async function hasOwner() {
  return Boolean(await db.owner.count());
}
