import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { authLimiter } from "../middleware/rateLimit.js";
import { COOKIE_NAME, clearCookieOptions, cookieOptions, requireAuth } from "../middleware/auth.js";
import { requireCsrf } from "../middleware/csrf.js";
import { loginSchema, registerSchema } from "../schemas/auth.schema.js";
import { AuthError, destroySession, login, register } from "../services/auth.service.js";

export const authRouter = Router();

// Kimlik bilgisi içeren yanıtlar önbelleğe alınmasın
authRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

// Hataları tek yerde ele al: AuthError kullanıcıya gider, gerisi errorHandler'a
function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof AuthError) {
        res.status(e.status).json({ error: e.message });
        return;
      }
      next(e);
    }
  };
}

authRouter.post(
  "/register",
  authLimiter,
  handle(async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Geçersiz bilgi",
        details: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
      });
      return;
    }
    const user = await register(parsed.data);
    res.status(201).json({ user });
  })
);

authRouter.post(
  "/login",
  authLimiter,
  handle(async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Geçersiz bilgi" });
      return;
    }
    const { token, user, csrfToken } = await login(parsed.data.email, parsed.data.password);
    res.cookie(COOKIE_NAME, token, cookieOptions);
    res.json({ user, csrfToken });
  })
);

authRouter.get("/me", requireAuth, (req, res) => {
  res.json({ user: req.auth!.user, csrfToken: req.auth!.csrfToken });
});

authRouter.post(
  "/logout",
  requireAuth,
  requireCsrf,
  handle(async (req, res) => {
    await destroySession(req.auth!.tokenHash);
    res.clearCookie(COOKIE_NAME, clearCookieOptions);
    res.json({ ok: true });
  })
);
