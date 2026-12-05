import { HttpError } from "../utils/httpError.js";

export function notFoundHandler(_req, res) {
  res.status(404).json({ detail: "Not found" });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, _req, res, _next) {
  const status = err instanceof HttpError ? err.status : err.status || 500;
  if (status >= 500) console.error("[error]", err);
  res.status(status).json({ detail: status >= 500 ? "Internal server error" : err.detail || err.message });
}
