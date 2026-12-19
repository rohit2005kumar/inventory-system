import express from "express";
import {
  checkOrigin,
  requireOwner,
  requireCourier,
} from "../middleware/auth.js";
import { notFound } from "../middleware/errors.js";
import { webhook } from "../controllers/shipping.controller.js";
import auth from "./auth.routes.js";
import products from "./products.routes.js";
import orders from "./orders.routes.js";
import payments from "./payments.routes.js";
import shipping from "./shipping.routes.js";
import reports from "./reports.routes.js";
const router = express.Router();
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
// Callbacks have a dedicated token and smaller payload limit.
router.post(
  "/v1/webhooks/shadowfax",
  requireCourier,
  express.json({ limit: "64kb" }),
  webhook,
);
router.use(express.json({ limit: "2mb" }), checkOrigin, auth);
router.use(
  requireOwner,
  products,
  orders,
  payments,
  shipping,
  reports,
  notFound,
);
export default router;
