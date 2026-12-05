import { Router } from "express";
import { dbKind, query } from "../db/index.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

const router = Router();

router.get(
  "/",
  asyncHandler(async () => {
    await query("SELECT 1");
    return { status: "ok", service: "express-backend", db: dbKind() };
  })
);

export default router;
