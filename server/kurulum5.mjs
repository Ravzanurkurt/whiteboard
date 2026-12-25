// Adım 6: Canlı çizim (Socket.IO): kimlik doğrulamalı, doğrulanmış, hız sınırlı
import fs from "node:fs";
import path from "node:path";

if (!fs.existsSync("src/routes/room.routes.ts") || !fs.existsSync("src/server.ts")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır ve önce kurulum4.mjs'in çalıştığından emin ol.");
  process.exit(1);
}
try {
  await import("socket.io");
} catch {
  console.error("HATA: Önce şunu çalıştır: npm install socket.io && npm install -D socket.io-client");
  process.exit(1);
}

const files = {
  "src/sockets/index.ts": `import type { Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Server } from "socket.io";
import { z } from "zod";
import { env } from "../config/env.js";
import { prisma } from "../db.js";
import { COOKIE_NAME } from "../middleware/auth.js";
import { getSession } from "../services/auth.service.js";
import { logger } from "../utils/logger.js";

const roomId = z.string().uuid();
const joinSchema = z.strictObject({ roomId });
const coord = z.number().min(0).max(1); // koordinatlar 0-1 arası (ekran boyutundan bağımsız)
const strokeSchema = z.strictObject({
  roomId,
  stroke: z.strictObject({
    tool: z.enum(["pen", "eraser"]),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
    size: z.number().min(1).max(40),
    points: z.array(z.tuple([coord, coord])).min(1).max(300),
  }),
});
const cursorSchema = z.strictObject({ roomId, x: coord, y: coord });

const MAX_SOCKETS_PER_USER = 5;
const MAX_POINTS_PER_ROOM = 100_000;
const MAX_BOARDS = 200;
const RECHECK_MS = Number(process.env.SOCKET_RECHECK_MS) || 30_000;

type Stroke = {
  id: string;
  userId: string;
  tool: "pen" | "eraser";
  color: string;
  size: number;
  points: [number, number][];
};

// Geçici: tahtalar bellekte tutulur ve sınırlıdır (kalıcı kayıt sonraki adımda)
const boards = new Map<string, { strokes: Stroke[]; points: number }>();

function getBoard(id: string) {
  let b = boards.get(id);
  if (!b) {
    if (boards.size >= MAX_BOARDS) boards.delete(boards.keys().next().value as string);
    b = { strokes: [], points: 0 };
    boards.set(id, b);
  }
  return b;
}

function addStroke(id: string, s: Stroke) {
  const b = getBoard(id);
  b.strokes.push(s);
  b.points += s.points.length;
  while (b.points > MAX_POINTS_PER_ROOM && b.strokes.length > 1) {
    b.points -= b.strokes.shift()!.points.length;
  }
}

function readCookie(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0 || part.slice(0, i).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

type Ack = (r: Record<string, unknown>) => void;
let ioRef: Server | null = null;

// Oda silinince içindekileri çıkar ve tahtayı temizle
export function closeRoomSockets(id: string) {
  boards.delete(id);
  ioRef?.in("room:" + id).emit("room:closed");
  ioRef?.in("room:" + id).socketsLeave("room:" + id);
}

export function attachSockets(httpServer: HttpServer) {
  const io = new Server(httpServer, {
    transports: ["websocket"],
    serveClient: false,
    maxHttpBufferSize: 64 * 1024, // tek mesaj en fazla 64 KB
    pingTimeout: 20_000,
    cors: { origin: env.CLIENT_ORIGIN, credentials: true },
    // Cross-Site WebSocket Hijacking koruması: sadece bizim arayüzümüz bağlanabilir
    allowRequest: (req, cb) => cb(null, req.headers.origin === env.CLIENT_ORIGIN),
  });
  ioRef = io;

  const perUser = new Map<string, number>();

  // Bağlantı kimlik doğrulaması: giriş çerezi şart
  io.use(async (socket, next) => {
    try {
      const token = readCookie(socket.handshake.headers.cookie, COOKIE_NAME);
      const session = token && token.length <= 100 ? await getSession(token) : null;
      if (!session) return next(new Error("unauthorized"));
      if ((perUser.get(session.user.id) ?? 0) >= MAX_SOCKETS_PER_USER) {
        return next(new Error("too_many_connections"));
      }
      socket.data.user = session.user;
      socket.data.tokenHash = session.tokenHash;
      socket.data.owner = new Map<string, boolean>();
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });

  // Çıkış yapılmış / süresi dolmuş oturumların soketlerini kapat
  setInterval(async () => {
    try {
      for (const s of await io.fetchSockets()) {
        const ok = await prisma.session.findFirst({
          where: { tokenHash: s.data.tokenHash, expiresAt: { gt: new Date() } },
          select: { id: true },
        });
        if (!ok) s.disconnect(true);
      }
    } catch (e) {
      logger.error({ err: e }, "oturum yeniden kontrolü başarısız");
    }
  }, RECHECK_MS).unref();

  async function presence(id: string) {
    const seen = new Map<string, string>();
    for (const s of await io.in("room:" + id).fetchSockets()) {
      seen.set(s.data.user.id, s.data.user.username);
    }
    return [...seen].map(([uid, username]) => ({ id: uid, username }));
  }

  io.on("connection", (socket) => {
    const user = socket.data.user as { id: string; username: string };
    perUser.set(user.id, (perUser.get(user.id) ?? 0) + 1);

    // Soket başına hız sınırı: saniyede 100 üstü reddedilir, 300 üstü bağlantı kesilir
    let windowStart = Date.now();
    let count = 0;
    const allowed = () => {
      const now = Date.now();
      if (now - windowStart >= 1000) {
        windowStart = now;
        count = 0;
      }
      count++;
      if (count > 300) {
        logger.warn({ userId: user.id }, "soket akını: bağlantı kesildi");
        socket.disconnect(true);
        return false;
      }
      return count <= 100;
    };

    // Her olay: hız sınırı, şema doğrulama, hata yakalama
    function on<T extends z.ZodTypeAny>(
      event: string,
      schema: T,
      fn: (data: z.infer<T>, reply: Ack) => Promise<void> | void
    ) {
      socket.on(event, async (payload: unknown, ack?: unknown) => {
        const reply: Ack = typeof ack === "function" ? (ack as Ack) : () => {};
        try {
          if (!allowed()) return reply({ ok: false, error: "Çok hızlı istek" });
          const parsed = schema.safeParse(payload);
          if (!parsed.success) return reply({ ok: false, error: "Geçersiz veri" });
          await fn(parsed.data, reply);
        } catch (e) {
          logger.error({ err: e }, "soket hatası");
          reply({ ok: false, error: "Sunucu hatası" });
        }
      });
    }

    const inRoom = (id: string) => socket.rooms.has("room:" + id);

    on("room:join", joinSchema, async ({ roomId: id }, reply) => {
      // Üyelik her zaman veritabanından doğrulanır
      const m = await prisma.roomMember.findFirst({
        where: { roomId: id, userId: user.id },
        select: { room: { select: { ownerId: true } } },
      });
      if (!m) return reply({ ok: false, error: "Bu odaya erişimin yok" });
      const isOwner = m.room.ownerId === user.id;
      socket.data.owner.set(id, isOwner);
      await socket.join("room:" + id);
      const users = await presence(id);
      socket.to("room:" + id).emit("presence", users);
      reply({ ok: true, isOwner, users, strokes: getBoard(id).strokes });
    });

    on("room:leave", joinSchema, async ({ roomId: id }, reply) => {
      await socket.leave("room:" + id);
      socket.to("room:" + id).emit("presence", await presence(id));
      reply({ ok: true });
    });

    on("stroke:add", strokeSchema, ({ roomId: id, stroke }, reply) => {
      if (!inRoom(id)) return reply({ ok: false, error: "Önce odaya katıl" });
      // Çizen kişi ve çizgi kimliği sunucuda atanır, istemci sahte değer gönderemez
      const s: Stroke = { id: randomUUID(), userId: user.id, ...stroke };
      addStroke(id, s);
      socket.to("room:" + id).emit("stroke:add", s);
      reply({ ok: true, id: s.id });
    });

    on("cursor:move", cursorSchema, ({ roomId: id, x, y }) => {
      if (!inRoom(id)) return;
      socket.volatile.to("room:" + id).emit("cursor:move", { userId: user.id, username: user.username, x, y });
    });

    on("board:clear", joinSchema, ({ roomId: id }, reply) => {
      if (!inRoom(id)) return reply({ ok: false, error: "Önce odaya katıl" });
      if (!socket.data.owner.get(id)) return reply({ ok: false, error: "Sadece oda sahibi temizleyebilir" });
      boards.delete(id);
      io.to("room:" + id).emit("board:clear");
      reply({ ok: true });
    });

    socket.on("disconnect", async () => {
      const left = (perUser.get(user.id) ?? 1) - 1;
      if (left <= 0) perUser.delete(user.id);
      else perUser.set(user.id, left);
      for (const id of socket.data.owner.keys()) {
        io.to("room:" + id).emit("presence", await presence(id));
      }
    });
  });

  return io;
}
`,

  "testsocket.mjs": `import { io } from "socket.io-client";

const API = "http://localhost:4000/api";
const WS = "http://localhost:4000";
const ORIGIN = "http://localhost:5173";
let passed = 0;
let failed = 0;

function check(name, cond, extra = "") {
  if (cond) { passed++; console.log("  GEÇTİ  ", name); }
  else { failed++; console.log("  KALDI  ", name, extra); }
}

async function rest(method, p, { body, cookie, csrf } = {}) {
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
  await rest("POST", "/auth/register", { body: u });
  const r = await rest("POST", "/auth/login", { body: { email: u.email, password: u.password } });
  const line = r.setCookie.find((c) => c.startsWith("sid=") || c.startsWith("__Host-sid=")) ?? "";
  return { cookie: line.split(";")[0], csrf: r.data?.csrfToken, id: r.data?.user?.id };
}

function connect({ cookie, origin = ORIGIN }) {
  return new Promise((resolve) => {
    const headers = {};
    if (cookie) headers.Cookie = cookie;
    if (origin) headers.Origin = origin;
    const socket = io(WS, { transports: ["websocket"], extraHeaders: headers, reconnection: false });
    socket.on("connect", () => resolve({ ok: true, socket }));
    socket.on("connect_error", (e) => { socket.close(); resolve({ ok: false, error: e.message }); });
  });
}

const emit = (s, ev, data) =>
  new Promise((res) => s.timeout(3000).emit(ev, data, (err, r) => res(err ? { ok: false, error: "zaman aşımı" } : r)));

const waitFor = (s, ev, ms = 2000) =>
  new Promise((res) => {
    const t = setTimeout(() => res(null), ms);
    s.once(ev, (d) => { clearTimeout(t); res(d ?? true); });
  });

const stroke = (extra = {}) => ({ tool: "pen", color: "#ff0000", size: 4, points: [[0.1, 0.1], [0.2, 0.2]], ...extra });

console.log("\\nCanlı çizim güvenlik testleri başlıyor...\\n");

const A = await signup("ali");
const B = await signup("veli");
let r = await rest("POST", "/rooms", { cookie: A.cookie, csrf: A.csrf, body: { name: "Canlı oda" } });
const roomId = r.data?.room?.id;
check("Test odası oluşturuldu", r.status === 201, "durum: " + r.status);

let c = await connect({});
check("Çerezsiz bağlantı reddedilir", c.ok === false, c.error);

c = await connect({ cookie: A.cookie, origin: "http://kotu-site.com" });
check("Yabancı Origin ile bağlantı reddedilir", c.ok === false, c.error);

c = await connect({ cookie: A.cookie, origin: null });
check("Origin'siz bağlantı reddedilir", c.ok === false, c.error);

c = await connect({ cookie: A.cookie.slice(0, -3) + "xyz" });
check("Sahte çerezle bağlantı reddedilir", c.ok === false, c.error);

const a = await connect({ cookie: A.cookie });
const b = await connect({ cookie: B.cookie });
check("Geçerli çerezle bağlantı kurulur", a.ok && b.ok, a.error + " " + b.error);
const sA = a.socket;
let sB = b.socket;

r = await emit(sB, "room:join", { roomId });
check("Üye olmayan odaya soketle giremez", r.ok === false, JSON.stringify(r));

r = await emit(sA, "room:join", { roomId });
check("Oda sahibi odaya girer ve sahip olduğunu görür", r.ok === true && r.isOwner === true, JSON.stringify(r));

r = await emit(sA, "room:join", { roomId: "gecersiz" });
check("Geçersiz oda kimliği reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { roomId, stroke: stroke() });
check("Geçerli çizgi kabul edilir", r.ok === true, JSON.stringify(r));

r = await emit(sA, "stroke:add", { roomId, stroke: stroke(), userId: "baskasi" });
check("Fazladan alan (sahte userId) reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { roomId, stroke: stroke({ points: Array.from({ length: 301 }, () => [0.5, 0.5]) }) });
check("Çok uzun çizgi (301 nokta) reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { roomId, stroke: stroke({ color: "red" }) });
check("Geçersiz renk reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { roomId, stroke: stroke({ points: [[5, 5]] }) });
check("Sınır dışı koordinat reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { roomId: "00000000-0000-4000-8000-000000000000", stroke: stroke() });
check("Katılınmamış odaya çizilemez", r.ok === false);

await rest("POST", "/rooms/" + roomId + "/join", { cookie: B.cookie, csrf: B.csrf, body: {} });
r = await emit(sB, "room:join", { roomId });
check("Üye olduktan sonra odaya girer, önceki çizimi görür", r.ok === true && r.strokes?.length === 1 && r.users?.length === 2, JSON.stringify(r).slice(0, 200));

let got = waitFor(sB, "stroke:add");
await emit(sA, "stroke:add", { roomId, stroke: stroke({ color: "#00ff00" }) });
got = await got;
check("Diğer kullanıcı çizgiyi canlı alır", got && got.color === "#00ff00");
check("Çizen kişinin kimliği sunucuda atanır", got && got.userId === A.id);

got = waitFor(sB, "cursor:move");
sA.emit("cursor:move", { roomId, x: 0.5, y: 0.5 });
got = await got;
check("İmleç konumu karşıya iletilir", got && got.x === 0.5 && typeof got.username === "string");

r = await emit(sB, "board:clear", { roomId });
check("Oda sahibi olmayan tahtayı temizleyemez", r.ok === false);

got = waitFor(sB, "board:clear");
r = await emit(sA, "board:clear", { roomId });
got = await got;
check("Oda sahibi tahtayı temizler, herkese iletilir", r.ok === true && got);

const flooded = new Promise((res) => sB.once("disconnect", () => res(true)));
for (let i = 0; i < 400; i++) sB.emit("cursor:move", { roomId, x: 0.1, y: 0.1 });
const kicked = await Promise.race([flooded, new Promise((res) => setTimeout(() => res(false), 3000))]);
check("Mesaj yağdıran bağlantı kesilir (hız sınırı)", kicked === true);

const b2 = await connect({ cookie: B.cookie });
sB = b2.socket;
await emit(sB, "room:join", { roomId });
const closed = waitFor(sB, "room:closed", 3000);
r = await rest("DELETE", "/rooms/" + roomId, { cookie: A.cookie, csrf: A.csrf });
check("Oda silme isteği başarılı", r.status === 200, "durum: " + r.status);
check("Oda silinince içindekilere 'room:closed' gönderilir", (await closed) !== null);

r = await emit(sB, "stroke:add", { roomId, stroke: stroke() });
check("Silinen odaya çizilemez", r.ok === false);

sA.close();
sB.close();
console.log("\\nSonuç: " + passed + " geçti, " + failed + " kaldı\\n");
process.exit(failed ? 1 : 0);
`,
};

for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(file) || ".", { recursive: true });
  fs.writeFileSync(file, content, "utf8");
  console.log("oluşturuldu:", file);
}

// server.ts: soketleri sunucuya bağla
let srv = fs.readFileSync("src/server.ts", "utf8");
if (!srv.includes("attachSockets")) {
  srv = srv
    .replace(
      'import { logger } from "./utils/logger.js";',
      'import { logger } from "./utils/logger.js";\nimport { attachSockets } from "./sockets/index.js";'
    )
    .replace("const shutdown", "attachSockets(server);\n\nconst shutdown");
  if (!srv.includes("attachSockets(server);") || !srv.includes("sockets/index.js")) {
    console.error("HATA: src/server.ts beklenen biçimde değil, güncellenemedi.");
    process.exit(1);
  }
  fs.writeFileSync("src/server.ts", srv, "utf8");
  console.log("güncellendi: src/server.ts");
}

// room.routes.ts: oda silinince soketleri kapat
let rr = fs.readFileSync("src/routes/room.routes.ts", "utf8");
if (!rr.includes("closeRoomSockets")) {
  rr = rr
    .replace(
      'import { createRoom, deleteRoom, getRoom, joinRoom, listRooms } from "../services/room.service.js";',
      'import { createRoom, deleteRoom, getRoom, joinRoom, listRooms } from "../services/room.service.js";\nimport { closeRoomSockets } from "../sockets/index.js";'
    )
    .replace("await deleteRoom(req.auth!.user.id, id);", "await deleteRoom(req.auth!.user.id, id);\n    closeRoomSockets(id);");
  if (!rr.includes("closeRoomSockets(id);") || !rr.includes("sockets/index.js")) {
    console.error("HATA: src/routes/room.routes.ts beklenen biçimde değil, güncellenemedi.");
    process.exit(1);
  }
  fs.writeFileSync("src/routes/room.routes.ts", rr, "utf8");
  console.log("güncellendi: src/routes/room.routes.ts");
}

console.log("\nBitti.");