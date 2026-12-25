import type { RequestHandler } from "express";
import { env } from "../config/env.js";
import { safeEqual } from "../utils/crypto.js";
import { logger } from "../utils/logger.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Katman 1: Değiştiren her isteğin Origin başlığı bizim arayüzümüz olmalı
export const originCheck: RequestHandler = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  if (req.get("origin") !== env.CLIENT_ORIGIN) {
    logger.warn({ origin: req.get("origin"), path: req.path }, "geçersiz Origin");
    res.status(403).json({ error: "İstek reddedildi" });
    return;
  }
  next();
};

// Katman 2: Giriş yapmış kullanıcıların değiştiren isteklerinde CSRF tokeni şart
export const requireCsrf: RequestHandler = (req, res, next) => {
  if (SAFE_METHODS.has(req.method)) return next();
  const token = req.get("x-csrf-token");
  if (!token || !req.auth || !safeEqual(token, req.auth.csrfToken)) {
    logger.warn({ path: req.path }, "geçersiz CSRF tokeni");
    res.status(403).json({ error: "İstek reddedildi" });
    return;
  }
  next();
};
