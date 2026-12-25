// Adım 5: Oda sistemi (oluştur, listele, katıl, sil) + yetki kontrolü
import fs from "node:fs";
import path from "node:path";

if (!fs.existsSync("src/routes/auth.routes.ts") || !fs.existsSync("prisma/schema.prisma")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır ve önce kurulum3.mjs'in çalıştığından emin ol.");
  process.exit(1);
}

const files = {
  "src/schemas/room.schema.ts": `import { z } from "zod";

// Oda adında < > gibi karakterler yok: HTML/script sokulamaz
export const createRoomSchema = z.strictObject({
  name: z
    .string({ message: "Oda adı gerekli" })
    .trim()
    .min(1, "Oda adı gerekli")
    .max(50, "Oda adı en fazla 50 karakter olabilir")
    .regex(/^[\\p{L}\\p{N} _.,!?'()-]+$/u, "Oda adında geçersiz karakter var"),
  password: z
    .string()
    .min(4, "Oda parolası en az 4 karakter olmalı")
    .max(128, "Oda parolası en fazla 128 karakter olabilir")
    .optional(),
});

export const joinRoomSchema = z.strictObject({
  password: z.string().max(128).optional(),
});

export const roomIdSchema = z.string().uuid();
`,

  "src/services/room.service.ts": `import { prisma } from "../db.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../utils/crypto.js";
import { AuthError } from "./auth.service.js";

const MAX_ROOMS_PER_USER = 10;
const MAX_MEMBERS = 20;

// passwordHash sadece "parola var mı" bilgisini üretmek için okunur, dışarı ASLA verilmez
const roomSelect = {
  id: true,
  name: true,
  ownerId: true,
  createdAt: true,
  passwordHash: true,
} as const;

type RoomRow = {
  id: string;
  name: string;
  ownerId: string;
  createdAt: Date;
  passwordHash: string | null;
};

const toPublic = (r: RoomRow) => ({
  id: r.id,
  name: r.name,
  ownerId: r.ownerId,
  createdAt: r.createdAt,
  hasPassword: r.passwordHash !== null,
});

const notFound = () => new AuthError(404, "Oda bulunamadı");

export async function createRoom(userId: string, input: { name: string; password?: string }) {
  const owned = await prisma.room.count({ where: { ownerId: userId } });
  if (owned >= MAX_ROOMS_PER_USER) {
    throw new AuthError(429, "En fazla " + MAX_ROOMS_PER_USER + " oda oluşturabilirsin");
  }
  const passwordHash = input.password ? await hashPassword(input.password) : null;
  const room = await prisma.room.create({
    // ownerId istemciden değil, oturumdan gelir
    data: { name: input.name, ownerId: userId, passwordHash, members: { create: { userId } } },
    select: roomSelect,
  });
  return toPublic(room);
}

export async function listRooms(userId: string) {
  const rows = await prisma.roomMember.findMany({
    where: { userId },
    select: { room: { select: roomSelect } },
    orderBy: { joinedAt: "desc" },
  });
  return rows.map((r: { room: RoomRow }) => toPublic(r.room));
}

// Üye değilsen oda "yok" gibi davranır (404): odanın var olduğu bile sızmaz
export async function getRoom(userId: string, roomId: string) {
  const row = await prisma.roomMember.findFirst({
    where: { roomId, userId },
    select: { room: { select: roomSelect } },
  });
  if (!row) throw notFound();
  return toPublic(row.room);
}

export async function joinRoom(userId: string, roomId: string, password?: string) {
  const room = await prisma.room.findUnique({ where: { id: roomId }, select: roomSelect });

  // Oda var olsa da olmasa da aynı işi yap (süre farkı bilgi vermesin)
  const ok = await verifyPassword(room?.passwordHash ?? DUMMY_HASH, password ?? "");
  if (!room || (room.passwordHash && !ok)) {
    throw new AuthError(404, "Oda bulunamadı veya parola hatalı");
  }

  const already = await prisma.roomMember.findFirst({
    where: { roomId, userId },
    select: { userId: true },
  });
  if (!already) {
    const members = await prisma.roomMember.count({ where: { roomId } });
    if (members >= MAX_MEMBERS) throw new AuthError(409, "Oda dolu");
    try {
      await prisma.roomMember.create({ data: { roomId, userId } });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e; // aynı anda iki kez katılma: sorun yok
    }
  }
  return toPublic(room);
}

// Silme: sahiplik kontrolü sorgunun içinde (ownerId şartı), kontrol-sonra-sil yarışı yok
export async function deleteRoom(userId: string, roomId: string) {
  const result = await prisma.room.deleteMany({ where: { id: roomId, ownerId: userId } });
  if (result.count === 0) throw notFound();
}
`,

  "src/routes/room.routes.ts": `import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { joinLimiter } from "../middleware/rateLimit.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCsrf } from "../middleware/csrf.js";
import { createRoomSchema, joinRoomSchema, roomIdSchema } from "../schemas/room.schema.js";
import { AuthError } from "../services/auth.service.js";
import { createRoom, deleteRoom, getRoom, joinRoom, listRooms } from "../services/room.service.js";

export const roomRouter = Router();

// Bu rotaların hepsi giriş ister; değiştirenler ayrıca CSRF tokeni ister
roomRouter.use(requireAuth);
roomRouter.use(requireCsrf);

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

function parseId(req: Request, res: Response): string | null {
  const id = roomIdSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Geçersiz oda kimliği" });
    return null;
  }
  return id.data;
}

roomRouter.get(
  "/",
  handle(async (req, res) => {
    res.json({ rooms: await listRooms(req.auth!.user.id) });
  })
);

roomRouter.post(
  "/",
  handle(async (req, res) => {
    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Geçersiz bilgi",
        details: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
      });
      return;
    }
    res.status(201).json({ room: await createRoom(req.auth!.user.id, parsed.data) });
  })
);

roomRouter.get(
  "/:id",
  handle(async (req, res) => {
    const id = parseId(req, res);
    if (!id) return;
    res.json({ room: await getRoom(req.auth!.user.id, id) });
  })
);

roomRouter.post(
  "/:id/join",
  joinLimiter, // oda parolasına kaba kuvvet denemesine karşı
  handle(async (req, res) => {
    const id = parseId(req, res);
    if (!id) return;
    const parsed = joinRoomSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Geçersiz bilgi" });
      return;
    }
    res.json({ room: await joinRoom(req.auth!.user.id, id, parsed.data.password) });
  })
);

roomRouter.delete(
  "/:id",
  handle(async (req, res) => {
    const id = parseId(req, res);
    if (!id) return;
    await deleteRoom(req.auth!.user.id, id);
    res.json({ ok: true });
  })
);
`,

  "testrooms.mjs": `const API = "http://localhost:4000/api";
const ORIGIN = "http://localhost:5173";
let passed = 0;
let failed = 0;

function check(name, cond, extra = "") {
  if (cond) { passed++; console.log("  GEÇTİ  ", name); }
  else { failed++; console.log("  KALDI  ", name, extra); }
}

async function call(method, p, { body, cookie, csrf } = {}) {
  const headers = { "Content-Type": "application/json", Origin: ORIGIN };
  if (cookie) headers.Cookie = cookie;
  if (csrf) headers["X-CSRF-Token"] = csrf;
  const res = await fetch(API + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null;
  try { data = await res.json(); } catch {}
  return { status: res.status, data, setCookie: res.headers.getSetCookie?.() ?? [] };
}

async function signup(tag) {
  const id = Math.random().toString(36).slice(2, 8);
  const u = { email: tag + "_" + id + "@example.com", username: tag + "_" + id, password: "Cok-Guclu-Parola-2026!" };
  await call("POST", "/auth/register", { body: u });
  const r = await call("POST", "/auth/login", { body: { email: u.email, password: u.password } });
  const line = r.setCookie.find((c) => c.startsWith("sid=") || c.startsWith("__Host-sid=")) ?? "";
  return { cookie: line.split(";")[0], csrf: r.data?.csrfToken };
}

console.log("\\nOda güvenlik testleri başlıyor...\\n");

const A = await signup("ali");
const B = await signup("veli");

let r = await call("GET", "/rooms");
check("Girişsiz oda listesi reddedilir (401)", r.status === 401, "durum: " + r.status);

r = await call("POST", "/rooms", { cookie: A.cookie, body: { name: "Deneme" } });
check("CSRF tokeni olmadan oda oluşturma reddedilir (403)", r.status === 403, "durum: " + r.status);

r = await call("POST", "/rooms", { cookie: A.cookie, csrf: A.csrf, body: { name: "<script>alert(1)</script>" } });
check("Oda adına HTML/script girilemez (400)", r.status === 400, "durum: " + r.status);

r = await call("POST", "/rooms", { cookie: A.cookie, csrf: A.csrf, body: { name: "Deneme", ownerId: "baskasi" } });
check("Fazladan alan (ownerId) reddedilir (400)", r.status === 400, "durum: " + r.status);

r = await call("POST", "/rooms", { cookie: A.cookie, csrf: A.csrf, body: { name: "Ali'nin odası", password: "gizli-oda-parolasi" } });
check("Oda oluşturma başarılı (201)", r.status === 201, "durum: " + r.status + " " + JSON.stringify(r.data));
const room = r.data?.room;
check("Yanıtta parola hash'i yok, hasPassword=true", room?.hasPassword === true && !JSON.stringify(r.data).toLowerCase().includes("passwordhash"));

r = await call("GET", "/rooms/" + room?.id, { cookie: A.cookie, csrf: A.csrf });
check("Sahip kendi odasını görür (200)", r.status === 200, "durum: " + r.status);

r = await call("GET", "/rooms/" + room?.id, { cookie: B.cookie, csrf: B.csrf });
check("Üye olmayan odayı göremez (404, IDOR koruması)", r.status === 404, "durum: " + r.status);

r = await call("GET", "/rooms/1-gecersiz-id", { cookie: B.cookie, csrf: B.csrf });
check("Geçersiz oda kimliği reddedilir (400)", r.status === 400, "durum: " + r.status);

r = await call("DELETE", "/rooms/" + room?.id, { cookie: B.cookie, csrf: B.csrf });
check("Başkasının odasını silemez (404)", r.status === 404, "durum: " + r.status);

r = await call("GET", "/rooms/" + room?.id, { cookie: A.cookie, csrf: A.csrf });
check("Oda silinmeden kaldı (200)", r.status === 200, "durum: " + r.status);

r = await call("POST", "/rooms/" + room?.id + "/join", { cookie: B.cookie, csrf: B.csrf, body: { password: "yanlis-parola" } });
const wrongMsg = r.data?.error;
check("Yanlış oda parolası ile katılım reddedilir (404)", r.status === 404, "durum: " + r.status);

r = await call("POST", "/rooms/00000000-0000-4000-8000-000000000000/join", { cookie: B.cookie, csrf: B.csrf, body: {} });
check("Olmayan oda ile yanlış parola AYNI mesajı verir", r.status === 404 && r.data?.error === wrongMsg);

r = await call("POST", "/rooms/" + room?.id + "/join", { cookie: B.cookie, csrf: B.csrf, body: { password: "gizli-oda-parolasi" } });
check("Doğru parola ile katılım başarılı (200)", r.status === 200, "durum: " + r.status);

r = await call("GET", "/rooms/" + room?.id, { cookie: B.cookie, csrf: B.csrf });
check("Katılan üye artık odayı görür (200)", r.status === 200, "durum: " + r.status);

r = await call("GET", "/rooms", { cookie: B.cookie, csrf: B.csrf });
check("Katılınan oda listede görünür", r.status === 200 && r.data?.rooms?.some((x) => x.id === room?.id));

r = await call("DELETE", "/rooms/" + room?.id, { cookie: B.cookie, csrf: B.csrf });
check("Üye olsa bile sahip olmayan silemez (404)", r.status === 404, "durum: " + r.status);

let last = 201;
for (let i = 0; i < 10; i++) {
  last = (await call("POST", "/rooms", { cookie: A.cookie, csrf: A.csrf, body: { name: "Oda " + i } })).status;
  if (last !== 201) break;
}
check("Kullanıcı başına oda sınırı çalışır (429)", last === 429, "son durum: " + last);

r = await call("DELETE", "/rooms/" + room?.id, { cookie: A.cookie, csrf: A.csrf });
check("Sahip odayı silebilir (200)", r.status === 200, "durum: " + r.status);

r = await call("GET", "/rooms/" + room?.id, { cookie: B.cookie, csrf: B.csrf });
check("Silinen oda herkes için kaybolur (404)", r.status === 404, "durum: " + r.status);

console.log("\\nSonuç: " + passed + " geçti, " + failed + " kaldı\\n");
process.exit(failed ? 1 : 0);
`,
};

for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(file) || ".", { recursive: true });
  fs.writeFileSync(file, content, "utf8");
  console.log("oluşturuldu:", file);
}

// 1) Prisma şeması: RoomMember modeli ve ilişkiler
let schema = fs.readFileSync("prisma/schema.prisma", "utf8");
if (!schema.includes("model RoomMember")) {
  const before = schema;
  schema = schema
    .replace(/(  rooms        Room\[\]\r?\n)/, "$1  memberships  RoomMember[]\n")
    .replace(/(  passwordHash String\?\r?\n)/, "$1  members      RoomMember[]\n");
  if (!schema.includes("memberships") || !schema.includes("members      RoomMember[]") || schema === before) {
    console.error("HATA: prisma/schema.prisma beklenen biçimde değil, güncellenemedi.");
    process.exit(1);
  }
  schema =
    schema.trimEnd() +
    `

model RoomMember {
  roomId   String
  userId   String
  room     Room     @relation(fields: [roomId], references: [id], onDelete: Cascade)
  user     User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  joinedAt DateTime @default(now())

  @@id([roomId, userId])
  @@index([userId])
}
`;
  fs.writeFileSync("prisma/schema.prisma", schema, "utf8");
  console.log("güncellendi: prisma/schema.prisma");
}

// 2) rateLimit.ts: katılma limiti
let rl = fs.readFileSync("src/middleware/rateLimit.ts", "utf8");
if (!rl.includes("joinLimiter")) {
  rl =
    rl.trimEnd() +
    `

export const joinLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: isProd ? 10 : 100, // oda parolası denemelerine karşı
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Çok fazla deneme. Lütfen daha sonra tekrar dene." },
});
`;
  fs.writeFileSync("src/middleware/rateLimit.ts", rl, "utf8");
  console.log("güncellendi: src/middleware/rateLimit.ts");
}

// 3) app.ts: oda rotaları
let app = fs.readFileSync("src/app.ts", "utf8");
if (!app.includes("roomRouter")) {
  app = app.replace(
    'import { authRouter } from "./routes/auth.routes.js";',
    'import { authRouter } from "./routes/auth.routes.js";\nimport { roomRouter } from "./routes/room.routes.js";'
  );
  app = app.replace(
    'app.use("/api/auth", authRouter);',
    'app.use("/api/auth", authRouter);\napp.use("/api/rooms", roomRouter);'
  );
  if (!app.includes('app.use("/api/rooms", roomRouter)') || !app.includes("room.routes.js")) {
    console.error("HATA: src/app.ts beklenen biçimde değil, güncellenemedi.");
    process.exit(1);
  }
  fs.writeFileSync("src/app.ts", app, "utf8");
  console.log("güncellendi: src/app.ts");
}

console.log("\nBitti.");