import { db } from "../config/database.js";
import { sync, processCallbacks } from "../services/tracking.service.js";
export function workers() {
  let running = false,
    polling = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processCallbacks();
    } catch (e) {
      console.error("Callback pending", e.code || e.message);
    } finally {
      running = false;
    }
  };
  const poll = async () => {
    if (polling || !process.env.SFX_TOKEN) return;
    polling = true;
    try {
      const rows = await db.shipment.findMany({
        where: {
          awb: { not: null },
          nextSync: { lte: new Date() },
          order: {
            status: { notIn: ["delivered", "received", "rto_d", "rts_d"] },
            OR: [{ picked: { not: null } }, { stopped: false }],
          },
        },
        select: { orderId: true },
        orderBy: { nextSync: "asc" },
        take: Math.max(1, +process.env.SFX_PER_MINUTE || 10),
      });
      for (const s of rows) {
        try {
          await sync(s.orderId);
        } catch {}
      }
    } finally {
      polling = false;
    }
  };
  setInterval(tick, 2000).unref();
  setInterval(() => poll().catch(console.error), 60000).unref();
  tick();
  poll().catch(console.error);
}
