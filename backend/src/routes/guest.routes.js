import { Router } from "express";
import { asyncHandler } from "../middleware/asyncHandler.js";
import { HttpError } from "../utils/httpError.js";
import { query } from "../db/index.js";
import * as guest from "../services/guest.service.js";
import * as svc from "../services/index.js";

const router = Router();

async function requireGuest(req, _res, next) {
  try {
    const authHeader = req.header("Authorization") || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const user = await guest.getGuestByToken(token);
    if (!user) throw new HttpError(401, "Please sign in to your guest account.");
    req.guest = user;
    req.guestToken = token;
    next();
  } catch (err) {
    next(err);
  }
}

// --- Public Auth & Catalog Routes ---
router.post("/auth/register", asyncHandler(async (req) => ({ data: await guest.registerGuest(req.body) })));
router.post("/auth/login", asyncHandler(async (req) => ({ data: await guest.loginGuest(req.body) })));
router.post("/auth/logout", asyncHandler(async (req) => {
  const authHeader = req.header("Authorization") || "";
  const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  return { data: await guest.logoutGuest(token) };
}));
router.get("/auth/me", requireGuest, asyncHandler(async (req) => ({ data: await guest.getGuestProfile(req.guest) })));
router.post("/auth/change-password", requireGuest, asyncHandler(async (req) => ({
  data: await guest.changeGuestPassword(req.guest, req.body),
})));

router.get("/guest/resort-info", asyncHandler(async () => ({ data: { items: guest.getRestaurantCatalog() } })));
router.get("/guest/floor-plan", asyncHandler(async () => {
  const tables = await query(
    `SELECT dt.id, dt.table_number, dt.capacity, dt.zone,
            EXISTS (
              SELECT 1 FROM restaurant_bookings b
              WHERE b.table_id = dt.id AND b.status = 'confirmed' AND b.reservation_time >= now() - interval '2 hours'
            ) AS has_upcoming_booking
     FROM dining_tables dt ORDER BY dt.zone, dt.table_number`
  );
  return { data: { tables } };
}));
router.get("/guest/availability", asyncHandler(async (req) => ({
  data: await svc.checkTableAvailability({
    party_size: req.query.party_size,
    reservation_time: req.query.reservation_time,
    zone: req.query.zone,
  }),
})));

// --- Authenticated Guest Portal Routes ---
router.get("/guest/profile", requireGuest, asyncHandler(async (req) => ({ data: await guest.getGuestProfile(req.guest) })));
router.get("/guest/preferences", requireGuest, asyncHandler(async (req) => ({ data: await guest.getGuestPreferences(req.guest) })));
router.post("/guest/preferences", requireGuest, asyncHandler(async (req) => ({ data: await guest.addGuestPreference(req.guest, req.body) })));
router.delete("/guest/preferences/:id", requireGuest, asyncHandler(async (req) => ({ data: await guest.deleteGuestPreference(req.guest, req.params.id) })));

router.get("/guest/bookings", requireGuest, asyncHandler(async (req) => ({ data: { bookings: await guest.getGuestBookings(req.guest) } })));
router.post("/guest/bookings", requireGuest, asyncHandler(async (req) => {
  const { table_id, party_size, reservation_time, special_requests } = req.body || {};
  const created = await svc.createTableBooking({
    table_id,
    customer_name: req.guest.name,
    customer_phone: req.guest.phone,
    party_size,
    reservation_time,
    special_requests,
  });
  return { data: created };
}));

router.get("/guest/service-requests", requireGuest, asyncHandler(async (req) => ({
  data: { requests: await guest.getGuestServiceRequests(req.guest) },
})));
router.post("/guest/service-requests", requireGuest, asyncHandler(async (req) => ({
  data: await guest.createGuestServiceRequest(req.guest, req.body),
})));

export default router;
