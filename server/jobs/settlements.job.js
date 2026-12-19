import { feed, ingest } from "../services/settlements.service.js";
import { check } from "../utils/validation.js";
export function settlementWorker() {
  const url = process.env.SETTLEMENT_URL,
    token = process.env.SETTLEMENT_TOKEN;
  if (!url) return;
  let failures = 0;
  const poll = async () => {
    try {
      check(
        new URL(url).protocol === "https:" && token,
        "Configure an authenticated HTTPS settlement feed.",
      );
      const r = await fetch(url, {
        headers: { Authorization: "Bearer " + token },
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      check(r.ok, "Settlement feed unavailable.");
      await ingest(await r.json());
      failures = 0;
      feed.lastSuccess = new Date();
      feed.warning = null;
    } catch (e) {
      failures++;
      feed.warning = e.status
        ? e.message
        : "Settlement feed unavailable. Check the account connection.";
    }
    setTimeout(
      poll,
      Math.min(24 * 3600000, 900000 * 2 ** Math.min(7, failures)),
    ).unref();
  };
  poll();
}
