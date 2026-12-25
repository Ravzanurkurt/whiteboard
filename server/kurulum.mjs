// Whiteboard backend kurulum betiği: Adım 2'deki tüm dosyaları oluşturur.
// Kullanım: server klasöründe `node kurulum.mjs`
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

if (!fs.existsSync("package.json")) {
  console.error("HATA: Bu dosyayı `server` klasörünün içinde çalıştır (package.json burada olmalı).");
  process.exit(1);
}

const files = {
  "tsconfig.json": JSON.stringify(
    {
      compilerOptions: {
        target: "ES2022",
        module: "NodeNext",
        moduleResolution: "NodeNext",
        outDir: "dist",
        rootDir: "src",
        strict: true,
        esModuleInterop: true,
        skipLibCheck: true,
      },
      include: ["src"],
    },
    null,
    2
  ),

  ".env.example": `NODE_ENV=development
PORT=4000
CLIENT_ORIGIN=http://localhost:5173
SESSION_SECRET=en-az-32-karakterlik-rastgele-bir-deger
`,

  "src/config/env.ts": `import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_ORIGIN: z.string().url(),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET en az 32 karakter olmalı"),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Geçersiz ortam değişkenleri:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === "production";
`,

  "src/utils/logger.ts": `import pino from "pino";
import { isProd } from "../config/env.js";

export const logger = pino({
  level: isProd ? "info" : "debug",
  redact: ["req.headers.authorization", "req.headers.cookie", "password", "*.password", "token"],
});
`,

  "src/middleware/security.ts": `import helmet from "helmet";
import cors from "cors";
import type { RequestHandler } from "express";
import { env, isProd } from "../config/env.js";

export const securityHeaders: RequestHandler = helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      "script-src": ["'self'"],
      "connect-src": ["'self'", env.CLIENT_ORIGIN],
      "img-src": ["'self'", "data:"],
      "object-src": ["'none'"],
      "frame-ancestors": ["'none'"],
    },
  },
  hsts: isProd ? { maxAge: 63072000, includeSubDomains: true, preload: true } : false,
  referrerPolicy: { policy: "no-referrer" },
  crossOriginResourcePolicy: { policy: "same-site" },
});

export const corsPolicy: RequestHandler = cors({
  origin: env.CLIENT_ORIGIN,
  credentials: true,
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "X-CSRF-Token"],
  maxAge: 600,
});
`,

  "src/middleware/rateLimit.ts": `import rateLimit from "express-rate-limit";

export const globalLimiter = rateLimit({
  windowMs: 60_000,
  limit: 100,
  standardHeaders: true,
  legacyHeaders: false,
});

export const authLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Çok fazla deneme. Lütfen daha sonra tekrar dene." },
});
`,

  "src/middleware/errorHandler.ts": `import type { ErrorRequestHandler, RequestHandler } from "express";
import { logger } from "../utils/logger.js";

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: "Bulunamadı" });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  logger.error({ err, path: req.path, method: req.method }, "Beklenmeyen hata");
  res.status(500).json({ error: "Sunucu hatası" });
};
`,

  "src/app.ts": `import express from "express";
import cookieParser from "cookie-parser";
import { securityHeaders, corsPolicy } from "./middleware/security.js";
import { globalLimiter } from "./middleware/rateLimit.js";
import { notFound, errorHandler } from "./middleware/errorHandler.js";

export const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(securityHeaders);
app.use(corsPolicy);
app.use(globalLimiter);
app.use(express.json({ limit: "10kb" }));
app.use(cookieParser());

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.use(notFound);
app.use(errorHandler);
`,

  "src/server.ts": `import { app } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./utils/logger.js";

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, "Sunucu çalışıyor");
});

const shutdown = () => server.close(() => process.exit(0));
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
`,
};

for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
  console.log("oluşturuldu:", file);
}

// package.json: "type" ve scripts ekle
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.type = "module";
pkg.scripts = {
  dev: "tsx watch src/server.ts",
  build: "tsc",
  start: "node dist/server.js",
};
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n");
console.log("güncellendi: package.json");

// .env: yoksa rastgele secret ile oluştur (varsa dokunma)
if (!fs.existsSync(".env")) {
  const secret = crypto.randomBytes(48).toString("hex");
  const env = files[".env.example"].replace(
    "en-az-32-karakterlik-rastgele-bir-deger",
    secret
  );
  fs.writeFileSync(".env", env, "utf8");
  console.log("oluşturuldu: .env (rastgele SESSION_SECRET ile)");
} else {
  console.log(".env zaten var, dokunulmadı");
}

// .gitignore (bir üst klasörde, proje kökü)
const gi = path.join("..", ".gitignore");
if (!fs.existsSync(gi)) {
  fs.writeFileSync(gi, "node_modules\ndist\n.env\n*.log\n", "utf8");
  console.log("oluşturuldu: ../.gitignore");
}

console.log("\nBitti. Şimdi çalıştır: npm run dev");
