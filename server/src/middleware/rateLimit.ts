import { isProd } from "../config/env.js";
import rateLimit from "express-rate-limit";

export const globalLimiter = rateLimit({
  windowMs: 60_000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: isProd ? 10 : 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Çok fazla deneme. Lütfen daha sonra tekrar dene." },
});

export const joinLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: isProd ? 10 : 100, // oda parolası denemelerine karşı
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Çok fazla deneme. Lütfen daha sonra tekrar dene." },
});
