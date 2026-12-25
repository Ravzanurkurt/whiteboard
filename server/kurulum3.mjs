// Adım 4: Kayıt / giriş / çıkış sistemi (güvenli oturum, CSRF, hesap kilitleme)
import fs from "node:fs";
import path from "node:path";

if (!fs.existsSync("src/db.ts") || !fs.existsSync("prisma/schema.prisma")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır ve önce kurulum2.mjs'in çalıştığından emin ol.");
  process.exit(1);
}

const files = {
  "src/types/express.d.ts": `export {};

declare global {
  namespace Express {
    interface Request {
      auth?: {
        user: { id: string; username: string; email: string };
        tokenHash: string;
        csrfToken: string;
      };
    }
  }
}
`,

  "src/utils/crypto.ts": `import { hash, verify } from "@node-rs/argon2";
import crypto from "node:crypto";
import { env } from "../config/env.js";

// Argon2id, OWASP'ın önerdiği asgari değerler (19 MiB bellek, 2 tur, 1 paralellik)
const ARGON_OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string) => hash(password, ARGON_OPTS);

export async function verifyPassword(hashed: string, password: string): Promise<boolean> {
  try {
    return await verify(hashed, password);
  } catch {
    return false;
  }
}

// 256 bit rastgele oturum tokeni
export const newToken = () => crypto.randomBytes(32).toString("base64url");

// Veritabanında token'ın kendisi değil SHA-256 özeti saklanır
export const hashToken = (token: string) =>
  crypto.createHash("sha256").update(token).digest("hex");

// CSRF tokeni: oturuma bağlı HMAC. Oturum çerezini bilmeyen biri üretemez.
export const csrfFor = (tokenHash: string) =>
  crypto.createHmac("sha256", env.SESSION_SECRET).update(tokenHash).digest("hex");

export function safeEqual(a: string, b: string): boolean {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

// Kullanıcı yokken de aynı süreyi harcamak için sahte hash (zamanlama saldırısı / kullanıcı tespiti)
export const DUMMY_HASH = await hashPassword("zamanlama-icin-sahte-parola");
`,

  "src/schemas/auth.schema.ts": `import { z } from "zod";

const email = z
  .string({ message: "E-posta gerekli" })
  .trim()
  .toLowerCase()
  .max(254, "E-posta çok uzun")
  .email("Geçerli bir e-posta gir");

// strictObject: tanımlı olmayan alan (ör. isAdmin) gelirse istek reddedilir
export const registerSchema = z.strictObject({
  email,
  username: z
    .string({ message: "Kullanıcı adı gerekli" })
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,20}$/, "Kullanıcı adı 3-20 karakter olmalı (harf, rakam, alt çizgi)"),
  password: z
    .string({ message: "Parola gerekli" })
    .min(12, "Parola en az 12 karakter olmalı")
    .max(128, "Parola en fazla 128 karakter olabilir"),
});

export const loginSchema = z.strictObject({
  email,
  password: z.string({ message: "Parola gerekli" }).min(1, "Parola gerekli").max(128),
});
`,

  "src/services/auth.service.ts": `import { prisma } from "../db.js";
import { logger } from "../utils/logger.js";
import {
  DUMMY_HASH,
  csrfFor,
  hashPassword,
  hashToken,
  newToken,
  verifyPassword,
} from "../utils/crypto.js";

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 gün
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000; // 15 dakika

export class AuthError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function register(input: { email: string; username: string; password: string }) {
  const passwordHash = await hashPassword(input.password);
  try {
    return await prisma.user.create({
      data: { email: input.email, username: input.username, passwordHash },
      select: { id: true, username: true, email: true },
    });
  } catch (e) {
    // P2002 = benzersiz alan (e-posta / kullanıcı adı) zaten var
    if ((e as { code?: string }).code === "P2002") {
      throw new AuthError(409, "Bu e-posta veya kullanıcı adı kullanılamıyor");
    }
    throw e;
  }
}

export async function login(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  const now = new Date();

  // Kilitli hesap: yine de aynı işi yap ki süre farkı bilgi vermesin
  if (user?.lockedUntil && user.lockedUntil > now) {
    await verifyPassword(DUMMY_HASH, password);
    logger.warn({ userId: user.id }, "kilitli hesaba giriş denemesi");
    throw new AuthError(429, "Çok fazla başarısız deneme. Lütfen daha sonra tekrar dene.");
  }

  const ok = await verifyPassword(user?.passwordHash ?? DUMMY_HASH, password);

  if (!user || !ok) {
    if (user) {
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: { increment: 1 } },
        select: { failedLogins: true },
      });
      if (updated.failedLogins >= MAX_FAILS) {
        await prisma.user.update({
          where: { id: user.id },
          data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS) },
        });
        logger.warn({ userId: user.id }, "hesap geçici olarak kilitlendi");
      } else {
        logger.warn({ userId: user.id }, "başarısız giriş");
      }
    }
    // Kullanıcı yok da olsa parola yanlış da olsa aynı mesaj
    throw new AuthError(401, "E-posta veya parola hatalı");
  }

  if (user.failedLogins > 0 || user.lockedUntil) {
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null },
    });
  }

  // Süresi dolmuş oturumları temizle
  await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } });

  // Her girişte yeni token (session fixation'a karşı)
  const token = newToken();
  const tokenHash = hashToken(token);
  await prisma.session.create({
    data: { tokenHash, userId: user.id, expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
  });

  return {
    token,
    user: { id: user.id, username: user.username, email: user.email },
    csrfToken: csrfFor(tokenHash),
  };
}

export async function getSession(token: string) {
  const tokenHash = hashToken(token);
  const s = await prisma.session.findUnique({
    where: { tokenHash },
    include: { user: { select: { id: true, username: true, email: true } } },
  });
  if (!s || s.expiresAt <= new Date()) return null;
  return { user: s.user, tokenHash, csrfToken: csrfFor(tokenHash) };
}

export async function destroySession(tokenHash: string) {
  await prisma.session.deleteMany({ where: { tokenHash } });
}
`,

  "src/middleware/auth.ts": `import type { CookieOptions, RequestHandler } from "express";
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
`,

  "src/middleware/csrf.ts": `import type { RequestHandler } from "express";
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
`,

  "src/routes/auth.routes.ts": `import { Router } from "express";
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
`,

  "testauth.mjs": `const BASE = "http://localhost:4000/api/auth";
const ORIGIN = "http://localhost:5173";
let passed = 0;
let failed = 0;

function check(name, cond, extra = "") {
  if (cond) { passed++; console.log("  GEÇTİ  ", name); }
  else { failed++; console.log("  KALDI  ", name, extra); }
}

async function call(method, p, { body, cookie, csrf, origin = ORIGIN } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers["X-CSRF-Token"] = csrf;
  const res = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data, setCookie: res.headers.getSetCookie?.() ?? [] };
}

const id = Math.random().toString(36).slice(2, 8);
const user = { email: "test_" + id + "@example.com", username: "test_" + id, password: "Cok-Guclu-Parola-2026!" };

console.log("\\nGüvenlik testleri başlıyor...\\n");

let r = await call("POST", "/login", { body: { email: user.email, password: user.password }, origin: null });
check("Origin başlığı olmayan istek reddedilir (403)", r.status === 403, "durum: " + r.status);

r = await call("POST", "/login", { body: { email: user.email, password: user.password }, origin: "http://kotu-site.com" });
check("Yabancı Origin reddedilir (403)", r.status === 403, "durum: " + r.status);

r = await call("POST", "/register", { body: { ...user, password: "kisa" } });
check("Zayıf/kısa parola reddedilir (400)", r.status === 400, "durum: " + r.status);

r = await call("POST", "/register", { body: { ...user, isAdmin: true } });
check("Fazladan alan (isAdmin) reddedilir (400)", r.status === 400, "durum: " + r.status);

r = await call("POST", "/login", { body: { email: "' OR 1=1 --", password: "x" } });
check("SQL injection denemesi doğrulamada elenir (400)", r.status === 400, "durum: " + r.status);

r = await call("POST", "/register", { body: user });
check("Geçerli kayıt başarılı (201)", r.status === 201, "durum: " + r.status + " " + JSON.stringify(r.data));
check("Kayıt yanıtında parola/hash yok", !JSON.stringify(r.data).toLowerCase().includes("password"));

r = await call("POST", "/register", { body: user });
check("Aynı kullanıcıyı tekrar kaydetme reddedilir (409)", r.status === 409, "durum: " + r.status);

const wrong = await call("POST", "/login", { body: { email: user.email, password: "Yanlis-Parola-12345" } });
const ghost = await call("POST", "/login", { body: { email: "yok_" + id + "@example.com", password: "Yanlis-Parola-12345" } });
check("Yanlış parola 401", wrong.status === 401, "durum: " + wrong.status);
check("Var olmayan kullanıcı ile yanlış parola AYNI mesajı verir", wrong.data?.error === ghost.data?.error && ghost.status === 401);

r = await call("POST", "/login", { body: { email: user.email, password: user.password } });
check("Doğru giriş başarılı (200)", r.status === 200, "durum: " + r.status);
const cookieLine = r.setCookie.find((c) => c.startsWith("sid=") || c.startsWith("__Host-sid=")) ?? "";
check("Çerez HttpOnly", /httponly/i.test(cookieLine));
check("Çerez SameSite=Strict", /samesite=strict/i.test(cookieLine));
const cookie = cookieLine.split(";")[0];
const csrf = r.data?.csrfToken;
check("CSRF tokeni döndü", typeof csrf === "string" && csrf.length >= 32);
check("Yanıtta oturum tokeni gövdede yok", !JSON.stringify(r.data).includes(cookie.split("=")[1] ?? "@@"));

r = await call("GET", "/me", { cookie });
check("Çerezle /me çalışır (200)", r.status === 200 && r.data?.user?.email === user.email, "durum: " + r.status);

r = await call("GET", "/me");
check("Çerezsiz /me reddedilir (401)", r.status === 401, "durum: " + r.status);

r = await call("GET", "/me", { cookie: cookie.slice(0, -3) + "xyz" });
check("Sahte/bozuk çerez reddedilir (401)", r.status === 401, "durum: " + r.status);

r = await call("POST", "/logout", { cookie });
check("CSRF tokeni olmadan çıkış reddedilir (403)", r.status === 403, "durum: " + r.status);

r = await call("POST", "/logout", { cookie, csrf: "0".repeat(64) });
check("Yanlış CSRF tokeni reddedilir (403)", r.status === 403, "durum: " + r.status);

r = await call("POST", "/logout", { cookie, csrf });
check("Doğru CSRF ile çıkış başarılı (200)", r.status === 200, "durum: " + r.status);

r = await call("GET", "/me", { cookie });
check("Çıkıştan sonra eski çerez geçersiz (401)", r.status === 401, "durum: " + r.status);

console.log("\\nSonuç: " + passed + " geçti, " + failed + " kaldı\\n");
process.exit(failed ? 1 : 0);
`,
};

for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(file) || ".", { recursive: true });
  fs.writeFileSync(file, content, "utf8");
  console.log("oluşturuldu:", file);
}

// --- Mevcut dosyaları güncelle ---

// 1) Prisma şeması: hesap kilitleme alanları
let schema = fs.readFileSync("prisma/schema.prisma", "utf8");
if (!schema.includes("failedLogins")) {
  const before = schema;
  schema = schema.replace(
    /(  passwordHash String\r?\n)/,
    "$1  failedLogins Int       @default(0)\n  lockedUntil  DateTime?\n"
  );
  if (schema === before) {
    console.error("HATA: prisma/schema.prisma beklenen biçimde değil, güncellenemedi.");
    process.exit(1);
  }
  fs.writeFileSync("prisma/schema.prisma", schema, "utf8");
  console.log("güncellendi: prisma/schema.prisma");
}

// 2) app.ts: Origin kontrolü ve auth rotası
let app = fs.readFileSync("src/app.ts", "utf8");
if (!app.includes("authRouter")) {
  app = app.replace(
    'import { notFound, errorHandler } from "./middleware/errorHandler.js";',
    'import { notFound, errorHandler } from "./middleware/errorHandler.js";\nimport { originCheck } from "./middleware/csrf.js";\nimport { authRouter } from "./routes/auth.routes.js";'
  );
  app = app.replace(
    "app.use(cookieParser());",
    "app.use(cookieParser());\napp.use(originCheck);"
  );
  app = app.replace(
    'app.get("/health"',
    'app.use("/api/auth", authRouter);\n\napp.get("/health"'
  );
  if (!app.includes('app.use("/api/auth", authRouter)') || !app.includes("app.use(originCheck)")) {
    console.error("HATA: src/app.ts beklenen biçimde değil, güncellenemedi.");
    process.exit(1);
  }
  fs.writeFileSync("src/app.ts", app, "utf8");
  console.log("güncellendi: src/app.ts");
}

// 3) rateLimit.ts: geliştirmede test yapabilmek için limit gevşek, üretimde sıkı (10)
let rl = fs.readFileSync("src/middleware/rateLimit.ts", "utf8");
if (!rl.includes("isProd")) {
  rl = 'import { isProd } from "../config/env.js";\n' + rl.replace("limit: 10,", "limit: isProd ? 10 : 100,");
  fs.writeFileSync("src/middleware/rateLimit.ts", rl, "utf8");
  console.log("güncellendi: src/middleware/rateLimit.ts");
}

console.log("\nBitti.");