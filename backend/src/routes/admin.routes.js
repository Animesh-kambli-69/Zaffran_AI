import { Router } from "express";
import * as svc from "../services/index.js";
import { auth } from "../middleware/auth.js";
import { asyncHandler } from "../middleware/asyncHandler.js";

const router = Router();

router.use(auth("admin"));

router.get("/slots", asyncHandler(() => svc.adminListSlots()));
router.get("/bookings", asyncHandler(() => svc.adminListBookings()));
router.post("/bookings", asyncHandler((req) => svc.createBooking(req.body || {}, { type: "admin" })));
router.post(
  "/bookings/:id/cancel",
  asyncHandler((req) => svc.cancelBooking({ booking_id: req.params.id, reason: "Cancelled by staff" }, { type: "admin" }))
);
router.get("/restaurant/bookings", asyncHandler(() => svc.adminListTableBookings()));
router.post("/restaurant/bookings/:id/cancel", asyncHandler((req) => svc.adminCancelTableBooking(req.params.id)));
router.delete("/restaurant/bookings/:id", asyncHandler((req) => svc.adminDeleteTableBooking(req.params.id)));
router.get("/restaurant/tables", asyncHandler(() => svc.adminListTables()));
router.post("/restaurant/tables", asyncHandler((req) => svc.adminCreateTable(req.body || {})));
router.delete("/restaurant/tables/:id", asyncHandler((req) => svc.adminDeleteTable(req.params.id)));
router.get("/restaurant/holidays", asyncHandler(() => svc.adminListHolidays()));
router.post("/restaurant/holidays", asyncHandler((req) => svc.adminAddHoliday(req.body || {})));
router.delete("/restaurant/holidays/:id", asyncHandler((req) => svc.adminDeleteHoliday(req.params.id)));
router.post("/restaurant/check-in", asyncHandler((req) => svc.verifyEntryCode(req.body || {})));
router.get("/restaurant/waitlist", asyncHandler(() => svc.adminListWaitlist()));
router.post("/restaurant/waitlist/:id/cancel", asyncHandler((req) => svc.adminCancelWaitlist(req.params.id)));

export default router;
