import { Router } from "express";
import { auth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { handleMcp } from "../services/mcp.service.js";

const router = Router();

router.post(
  "/",
  auth("internal"),
  asyncHandler(async (req) => handleMcp(req.body))
);

export default router;
