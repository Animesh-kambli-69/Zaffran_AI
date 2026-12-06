// Barrel export for all backend domain services (keeps existing imports stable).
export { canonPhone, applyFault } from "../utils/helpers.js";
export * from "./settings.service.js";
export * from "./identity.service.js";
export * from "./booking.service.js";
export * from "./ops.service.js";
export * from "./restaurant/booking.service.js";
export * from "./restaurant/waitlist.service.js";
export * from "./restaurant/admin.service.js";
