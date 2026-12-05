import { Router } from "express";
import * as svc from "../services/index.js";
import { auth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

const router = Router();

router.get("/", auth("internal"), asyncHandler(() => svc.getSettings()));
router.put("/", auth("admin"), asyncHandler((req) => svc.putSettings(req.body || {})));

export default router;
