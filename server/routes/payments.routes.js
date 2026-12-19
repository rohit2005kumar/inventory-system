import { Router } from "express";
import * as controller from "../controllers/payments.controller.js";
import { listRows } from "../controllers/reports.controller.js";
const router = Router();
router.get("/payments", listRows("payments"));
router.post("/orders/:id/payment", controller.record);
router.post("/payouts", controller.reconcile);
export default router;
