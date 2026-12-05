import { Router } from "express";
import * as svc from "../services/index.js";
import { auth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

const router = Router();

router.post("/", auth("internal"), asyncHandler((req) => svc.upsertCall(req.body)));
router.get("/", auth("admin"), asyncHandler(() => svc.listCalls()));

export default router;
