import { Router } from "express";
import * as svc from "../services/index.js";
import { auth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

const router = Router();

router.patch("/:id", auth("internal"), asyncHandler((req) => svc.updateHandoff(req.params.id, req.body || {})));
router.get("/", auth("admin"), asyncHandler(() => svc.listHandoffs()));

export default router;
