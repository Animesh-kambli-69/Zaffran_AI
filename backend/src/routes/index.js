import { Router } from "express";
import healthRouter from "./health.routes.js";
import mcpRouter from "./mcp.routes.js";
import callsRouter from "./calls.routes.js";
import handoffsRouter from "./handoffs.routes.js";
import settingsRouter from "./settings.routes.js";
import statsRouter from "./stats.routes.js";
import auditRouter from "./audit.routes.js";
import adminRouter from "./admin.routes.js";
import guestRouter from "./guest.routes.js";

const router = Router();

router.use("/health", healthRouter);
router.use("/mcp", mcpRouter);
router.use("/api/calls", callsRouter);
router.use("/api/handoffs", handoffsRouter);
router.use("/api/settings", settingsRouter);
router.use("/api/stats", statsRouter);
router.use("/api/audit", auditRouter);
router.use("/api/admin", adminRouter);
router.use("/api", guestRouter);

export default router;
