import type { Server as HttpServer } from "node:http";
import { randomUUID } from "node:crypto";
import { Server } from "socket.io";
import { z } from "zod";
import { env } from "../config/env.js";
import { prisma } from "../db.js";
import { COOKIE_NAME } from "../middleware/auth.js";
import { getSession } from "../services/auth.service.js";
import { logger } from "../utils/logger.js";
import { addStroke, clearBoard, dropRoom, getBoard, undoLast } from "./store.js";
import type { Stroke } from "./store.js";

const roomId = z.string().uuid();
const joinSchema = z.strictObject({ roomId });
const coord = z.number().min(0).max(1); // koordinatlar 0-1 arası (ekran boyutundan bağımsız)
const strokeSchema = z.strictObject({
  roomId,
  group: z.string().uuid(), // istemcinin bir çizim hareketi için ürettiği kimlik (geri alma için)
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
  dropRoom(id);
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
      const board = await getBoard(id);
      reply({ ok: true, isOwner, users, strokes: board.strokes });
    });

    on("room:leave", joinSchema, async ({ roomId: id }, reply) => {
      await socket.leave("room:" + id);
      socket.to("room:" + id).emit("presence", await presence(id));
      reply({ ok: true });
    });

    on("stroke:add", strokeSchema, async ({ roomId: id, group, stroke }, reply) => {
      if (!inRoom(id)) return reply({ ok: false, error: "Önce odaya katıl" });
      // Çizen kişi ve çizgi kimliği sunucuda atanır, istemci sahte değer gönderemez
      const s: Stroke = { id: randomUUID(), group, userId: user.id, ...stroke };
      addStroke(id, await getBoard(id), s);
      socket.to("room:" + id).emit("stroke:add", s);
      reply({ ok: true, id: s.id });
    });

    on("cursor:move", cursorSchema, ({ roomId: id, x, y }) => {
      if (!inRoom(id)) return;
      socket.volatile.to("room:" + id).emit("cursor:move", { userId: user.id, username: user.username, x, y });
    });

    on("board:clear", joinSchema, async ({ roomId: id }, reply) => {
      if (!inRoom(id)) return reply({ ok: false, error: "Önce odaya katıl" });
      if (!socket.data.owner.get(id)) return reply({ ok: false, error: "Sadece oda sahibi temizleyebilir" });
      await clearBoard(id, await getBoard(id));
      io.to("room:" + id).emit("board:clear");
      reply({ ok: true });
    });

    // Geri al: sadece KENDİ son çizimini (tüm parçalarıyla) siler
    on("stroke:undo", joinSchema, async ({ roomId: id }, reply) => {
      if (!inRoom(id)) return reply({ ok: false, error: "Önce odaya katıl" });
      const group = undoLast(await getBoard(id), user.id);
      if (!group) return reply({ ok: true, undone: false });
      io.to("room:" + id).emit("stroke:remove", { group, userId: user.id });
      reply({ ok: true, undone: true });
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
