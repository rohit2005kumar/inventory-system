import { db } from "../config/database.js";

import { check } from "../utils/validation.js";
import { payout } from "./payments.service.js";

// Optional, account-specific adapter. Only a separately matched bank line
// can authorize allocation. A courier statement by itself stays in review.
export async function ingest(batches) {
  check(
    Array.isArray(batches) && batches.length <= 200,
    "Expected a list of up to 200 settlement batches.",
  );
  let failed = 0;
  for (const batch of batches) {
    try {
      const ref = batch.ref.trim().toUpperCase();
      const prior = await db.payout.findUnique({ where: { ref } });
      if (prior && !prior.issue) continue;
      const bank = batch.bank;
      const confirmed = !!(
        bank?.confirmed === true &&
        bank.reference &&
        bank.date &&
        bank.amount != null &&
        bank.payoutReference?.trim().toUpperCase() === ref
      );
      await payout({
        ref,
        source: confirmed ? bank.reference : "Bank credit missing",
        date: confirmed ? bank.date : batch.date,
        credit: confirmed ? bank.amount : 0,
        confirmed,
        lines: batch.lines,
      });
    } catch {
      failed++;
    }
  }
  check(!failed, failed + " invalid settlement batches. Review the feed.");
}
export const feed = { warning: null, lastSuccess: null };
