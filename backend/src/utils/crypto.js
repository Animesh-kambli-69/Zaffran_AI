import crypto from "crypto";

export const safeEqual = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

export const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");
