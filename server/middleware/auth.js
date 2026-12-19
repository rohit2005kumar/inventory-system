import { equal } from "../services/auth.service.js";
import { verifyAccess } from "../services/tokens.service.js";
import { check } from "../utils/validation.js";
import { origins } from "../config/settings.js";
export function requireCourier(req, res, next) {
  check(
    equal(req.get("authorization"), process.env.SFX_WEBHOOK_TOKEN),
    "Invalid callback token.",
    401,
  );
  next();
}
export function checkOrigin(req, res, next) {
  if (req.method !== "GET") {
    check(
      !req.get("origin") ||
        origins.includes(req.get("origin")) ||
        (process.env.NODE_ENV === "test" &&
          req.get("origin") === "http://" + req.get("host")),
      "Invalid request origin.",
      403,
    );
  }
  if (req.method === "POST") {
    check(
      !req.get("content-type") || req.is("application/json"),
      "Send a JSON body.",
    );
    req.body ??= {};
  }
  next();
}
export async function requireOwner(req, res, next) {
  const match = /^Bearer ([^\s]+)$/i.exec(req.get("authorization") || "");
  try {
    check(match, "Sign in and provide a Bearer access token.", 401);
    req.admin = await verifyAccess(match[1]);
  } catch (error) {
    if (error.status === 401) res.set("WWW-Authenticate", "Bearer");
    throw error;
  }
  next();
}
export function optionalOwner(req, res, next) {
  if (req.get("authorization")) return requireOwner(req, res, next);
  next();
}
