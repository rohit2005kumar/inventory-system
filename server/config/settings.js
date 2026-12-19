import "dotenv/config";
import { isIPv4 } from "node:net";
import { networkInterfaces } from "node:os";
export const port = Number(process.env.PORT || 4317);
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw new Error("PORT must be an integer between 1 and 65535.");

const domain = process.env.API_DOMAIN?.trim();
const configured =
  process.env.APP_ORIGIN?.trim() || (domain && "https://" + domain);
export const secure = Boolean(configured);
export const host =
  process.env.HOST?.trim() || (secure ? "0.0.0.0" : "127.0.0.1");
if (!isIPv4(host) && host !== "localhost")
  throw new Error(
    "HOST must be an IPv4 bind address or localhost, without a protocol or port.",
  );

function resolveOrigin() {
  if (configured) {
    const url = URL.parse(configured);
    if (url?.protocol === "https:" && url.href === url.origin + "/")
      return url.origin;
  } else if (
    process.env.NODE_ENV !== "production" &&
    process.env.TRUST_PROXY_HOPS !== "1"
  ) {
    // The test runner uses an ephemeral port and sets the origin per request.
    return process.env.NODE_ENV === "test"
      ? undefined
      : httpOrigin(host === "0.0.0.0" ? "127.0.0.1" : host);
  }
  throw new Error(
    "Set APP_ORIGIN=https://your-domain or API_DOMAIN=your-domain for HTTPS hosting.",
  );
}
export const origin = resolveOrigin();
// For development, opt in to one private adapter alongside loopback.
export const lanHost =
  !secure && host === "127.0.0.1" && process.env.NODE_ENV !== "test"
    ? process.env.LAN_HOST?.trim()
    : undefined;
if (
  lanHost &&
  (!isIPv4(lanHost) ||
    !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(lanHost))
)
  throw new Error(
    "LAN_HOST must be a private IPv4 address assigned to this PC.",
  );

function httpOrigin(address) {
  return new URL("http://" + address + ":" + port).origin;
}

// Only accept Swagger origins for addresses served by this instance.
export function allowedOrigins() {
  if (secure) return [origin];
  if (process.env.NODE_ENV === "test") return [];
  const urls = new Set([origin]);
  if (lanHost) urls.add(httpOrigin(lanHost));
  if (["127.0.0.1", "localhost", "0.0.0.0"].includes(host))
    urls.add(httpOrigin("localhost"));
  if (host === "0.0.0.0") {
    for (const nic of Object.values(networkInterfaces()).flat()) {
      if (nic?.family === "IPv4" && !nic.internal)
        urls.add(httpOrigin(nic.address));
    }
  }
  return [...urls];
}
export const origins = allowedOrigins();
