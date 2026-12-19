import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { requireOwner, optionalOwner } from "../middleware/auth.js";
import * as auth from "../controllers/auth.controller.js";
const router = Router();
router.get("/session", optionalOwner, auth.session);
router.get("/auth/me", requireOwner, auth.me);
router.post(
  ["/login", "/auth/login"],
  rateLimit({
    windowMs: 900000,
    limit: 15,
    message: { error: "Try again in 15 minutes." },
  }),
  auth.login,
);
router.post(
  "/auth/refresh",
  rateLimit({
    windowMs: 900000,
    limit: 60,
    message: { error: "Too many refresh requests." },
  }),
  auth.refresh,
);
router.post(["/logout", "/auth/logout"], requireOwner, auth.logout);
export default router;
