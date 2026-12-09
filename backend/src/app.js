import crypto from "crypto";
import express from "express";
import cors from "cors";
import routes from "./routes/index.js";
import { notFoundHandler, errorHandler } from "./middleware/errorHandler.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  const allowed = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean)
    : null;
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || !allowed || allowed.includes("*") || allowed.includes(origin.replace(/\/$/, "")) || /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) {
          return cb(null, true);
        }
        return cb(null, false);
      },
    })
  );
  app.use(express.json({ limit: "2mb" }));
  app.use((req, res, next) => {
    const requestId = req.get("x-request-id") || crypto.randomUUID();
    req.requestId = requestId;
    res.set({
      "X-Request-Id": requestId,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    next();
  });

  // Root health probe for Render (GET / and HEAD /)
  app.get("/", (_req, res) => {
    res.json({ status: "ok", service: "zaffran-backend" });
  });

  app.use(routes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
