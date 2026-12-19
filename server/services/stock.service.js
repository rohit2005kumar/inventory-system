import { check } from "../utils/validation.js";
const balance = ({ available, reserved, transit }) => ({
  available,
  reserved,
  transit,
});
export async function move(t, sku, type, qty, reason, orderId, at) {
  const before = balance(await t.product.findUniqueOrThrow({ where: { sku } }));
  const [a, r, x] = {
    Opening: [qty, 0, 0],
    Correction: [qty, 0, 0],
    Addition: [qty, 0, 0],
    Used: [-qty, 0, 0],
    Damage: [-qty, 0, 0],
    Reserve: [-qty, qty, 0],
    Release: [qty, -qty, 0],
    Pickup: [0, -qty, qty],
    Consume: [0, -qty, 0],
    Sale: [0, 0, -qty],
    Restock: [qty, 0, -qty],
    Damaged: [0, 0, -qty],
    Missing: [0, 0, -qty],
  }[type];
  const after = {
    available: before.available + a,
    reserved: before.reserved + r,
    transit: before.transit + x,
  };
  check(
    Object.values(after).every((n) => n >= 0 && n <= 2000000000),
    "Stock out of range for " + sku,
  );
  await t.product.update({ where: { sku }, data: after });
  await t.movement.create({
    data: { sku, type, qty, reason, orderId, before, after, date: at },
  });
}
export async function all(t, o, type, at) {
  for (const p of o.needs) {
    const packing = p.kind === "Packaging";
    if (type === "Sale" && packing) continue;
    await move(
      t,
      p.sku,
      packing && type === "Pickup" ? "Consume" : type,
      p.qty,
      "Order " + o.id,
      o.id,
      at,
    );
  }
}
