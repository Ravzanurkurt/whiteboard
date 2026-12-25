import type { CookieOptions, RequestHandler } from "express";
import { isProd } from "../config/env.js";
import { SESSION_TTL_MS, getSession } from "../services/auth.service.js";

// Üretimde __Host- öneki: çerez sadece Secure + path=/ + Domain'siz kabul edilir
export const COOKIE_NAME = isProd ? "__Host-sid" : "sid";

export const clearCookieOptions: CookieOptions = {
  httpOnly: true, // JavaScript okuyamaz (XSS ile çalınamaz)
  secure: isProd, // üretimde sadece HTTPS
  sameSite: "strict", // başka sitelerden gelen isteklerde gönderilmez
  path: "/",
};
export const cookieOptions: CookieOptions = { ...clearCookieOptions, maxAge: SESSION_TTL_MS };

export const requireAuth: RequestHandler = async (req, res, next) => {
  try {
    const token = req.cookies?.[COOKIE_NAME];
    if (typeof token !== "string" || token.length === 0 || token.length > 100) {
      res.status(401).json({ error: "Giriş gerekli" });
      return;
    }
    const session = await getSession(token);
    if (!session) {
      res.clearCookie(COOKIE_NAME, clearCookieOptions);
      res.status(401).json({ error: "Giriş gerekli" });
      return;
    }
    req.auth = session;
    next();
  } catch (e) {
    next(e);
  }
};
