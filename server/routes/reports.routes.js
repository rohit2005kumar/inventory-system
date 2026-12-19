import { Router } from "express";
import * as controller from "../controllers/reports.controller.js";
const router = Router();
router.get("/sales", controller.listRows("sales"));
router.get("/reports", controller.reports);
router.get("/state", controller.snapshot);
router.get("/export/:type", controller.download);
export default router;
