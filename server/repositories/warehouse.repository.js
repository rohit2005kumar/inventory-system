import { db } from "../config/database.js";
export const include = {
  payments: { orderBy: { date: "asc" } },
  shipment: { omit: { label: true } },
};
export const order = (t, id) =>
  t.order.findUniqueOrThrow({ where: { id }, include });
export async function state() {
  const [products, orders, movements, payouts] = await db.$transaction(
    [
      db.product.findMany({ orderBy: { name: "asc" } }),
      db.order.findMany({ include, orderBy: { number: "desc" } }),
      db.movement.findMany({
        include: { order: { select: { shipment: { select: { awb: true } } } } },
        orderBy: { date: "desc" },
      }),
      db.payout.findMany({ orderBy: { date: "desc" } }),
    ],
    { isolationLevel: "RepeatableRead" },
  );
  return {
    products,
    orders,
    movements: movements.map(({ order, ...m }) => ({
      ...m,
      awb: order?.shipment?.awb,
    })),
    payouts,
    asOf: new Date(),
    courier: process.env.SFX_TOKEN
      ? process.env.SFX_LIVE === "yes"
        ? "Live"
        : "Staging"
      : "Offline",
  };
}
