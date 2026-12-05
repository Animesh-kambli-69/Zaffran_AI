import { Router } from "express";
import * as svc from "../services/index.js";
import { auth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

const router = Router();

router.get("/", auth("admin"), asyncHandler(() => svc.listAudit()));

export default router;
