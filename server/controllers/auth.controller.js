import * as auth from "../services/auth.service.js";
import { rotate, revoke } from "../services/tokens.service.js";
import { db } from "../config/database.js";

export async function session(req, res) {
  res.json({ owner: !!req.admin, role: req.admin?.role ?? null });
}
export async function me(req, res) {
  const admin = await db.owner.findUniqueOrThrow({
    where: { id: req.admin.id },
    select: { id: true, email: true },
  });
  res.json({ ...admin, role: req.admin.role });
}
export async function login(req, res) {
  res.json(await auth.login(req.body));
}
export async function refresh(req, res) {
  res.json(await rotate(req.body?.refreshToken));
}
export async function logout(req, res) {
  await revoke(req.admin.sid);
  res.json({ success: true });
}
