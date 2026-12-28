// Adım 8: Kalıcı kayıt (çizimler veritabanında) + geri alma (Ctrl+Z)
import fs from "node:fs";
import path from "node:path";

if (!fs.existsSync("src/sockets/index.ts") || !fs.existsSync("../client/src/Board.tsx")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır ve önce kurulum6.mjs'in çalıştığından emin ol.");
  process.exit(1);
}

const read = (f) => fs.readFileSync(f, "utf8").replace(/\r\n/g, "\n");

// Tüm düzenlemeler önce bellekte yapılır; biri tutmazsa HİÇBİR dosya değişmez
function patch(file, edits) {
  let s = read(file);
  for (const [from, to] of edits) {
    if (!s.includes(from)) {
      console.error("HATA: " + file + " beklenen biçimde değil. Bulunamayan kısım:\n  " + from.split("\n")[0].trim());
      process.exit(1);
    }
    s = s.replace(from, () => to);
  }
  return s;
}

const writes = {};

// ---- 1) Prisma şeması ----
const schemaFile = "prisma/schema.prisma";
if (!read(schemaFile).includes("model Stroke")) {
  writes[schemaFile] =
    patch(schemaFile, [["  members      RoomMember[]\n", "  members      RoomMember[]\n  strokes      Stroke[]\n"]]).trimEnd() +
    `

model Stroke {
  id         String   @id
  roomId     String
  room       Room     @relation(fields: [roomId], references: [id], onDelete: Cascade)
  userId     String
  groupId    String
  tool       String
  color      String
  size       Float
  points     Json
  pointCount Int
  seq        Int
  createdAt  DateTime @default(now())

  @@index([roomId, seq])
}
`;
}

// ---- 2) Sunucu: socket katmanı ----
const sockFile = "src/sockets/index.ts";
if (!read(sockFile).includes("stroke:undo")) {
  let s = patch(sockFile, [
    ['import { logger } from "../utils/logger.js";', 'import { logger } from "../utils/logger.js";\nimport { addStroke, clearBoard, dropRoom, getBoard, undoLast } from "./store.js";\nimport type { Stroke } from "./store.js";'],
    ["const strokeSchema = z.strictObject({\n  roomId,\n  stroke:", "const strokeSchema = z.strictObject({\n  roomId,\n  group: z.string().uuid(), // istemcinin bir çizim hareketi için ürettiği kimlik (geri alma için)\n  stroke:"],
    ["  boards.delete(id);\n  ioRef?.in", "  dropRoom(id);\n  ioRef?.in"],
    ["      reply({ ok: true, isOwner, users, strokes: getBoard(id).strokes });", "      const board = await getBoard(id);\n      reply({ ok: true, isOwner, users, strokes: board.strokes });"],
    [
      '    on("stroke:add", strokeSchema, ({ roomId: id, stroke }, reply) => {',
      '    on("stroke:add", strokeSchema, async ({ roomId: id, group, stroke }, reply) => {',
    ],
    ["      const s: Stroke = { id: randomUUID(), userId: user.id, ...stroke };\n      addStroke(id, s);", "      const s: Stroke = { id: randomUUID(), group, userId: user.id, ...stroke };\n      addStroke(id, await getBoard(id), s);"],
    ['    on("board:clear", joinSchema, ({ roomId: id }, reply) => {', '    on("board:clear", joinSchema, async ({ roomId: id }, reply) => {'],
    ['      boards.delete(id);\n      io.to("room:" + id).emit("board:clear");', '      await clearBoard(id, await getBoard(id));\n      io.to("room:" + id).emit("board:clear");'],
    [
      '    socket.on("disconnect", async () => {',
      `    // Geri al: sadece KENDİ son çizimini (tüm parçalarıyla) siler
    on("stroke:undo", joinSchema, async ({ roomId: id }, reply) => {
      if (!inRoom(id)) return reply({ ok: false, error: "Önce odaya katıl" });
      const group = undoLast(await getBoard(id), user.id);
      if (!group) return reply({ ok: true, undone: false });
      io.to("room:" + id).emit("stroke:remove", { group, userId: user.id });
      reply({ ok: true, undone: true });
    });

    socket.on("disconnect", async () => {`,
    ],
  ]);
  // Eski bellek içi tahta kodunu sil (yerine store.ts geldi)
  const a = s.indexOf("type Stroke = {");
  const b = s.indexOf("function readCookie(");
  if (a < 0 || b < a) {
    console.error("HATA: src/sockets/index.ts beklenen biçimde değil (tahta bloğu bulunamadı).");
    process.exit(1);
  }
  writes[sockFile] = s.slice(0, a) + s.slice(b);
}

// ---- 3) Sunucu kapanırken bekleyen çizimleri kaydet ----
const srvFile = "src/server.ts";
if (!read(srvFile).includes("flushStrokes")) {
  writes[srvFile] = patch(srvFile, [
    ['import { attachSockets } from "./sockets/index.js";', 'import { attachSockets } from "./sockets/index.js";\nimport { flushStrokes } from "./sockets/store.js";'],
    [
      "const shutdown = () => server.close(() => process.exit(0));",
      "const shutdown = async () => {\n  await flushStrokes(); // bekleyen çizimleri veritabanına yaz\n  process.exit(0);\n};",
    ],
  ]);
}

// ---- 4) İstemci: geri al düğmesi, Ctrl+Z, grup kimliği ----
const boardFile = "../client/src/Board.tsx";
if (!read(boardFile).includes("stroke:undo")) {
  writes[boardFile] = patch(boardFile, [
    ["type Stroke = { userId: string; tool: Tool; color: string; size: number; points: Pt[] };", "type Stroke = { userId: string; group?: string; tool: Tool; color: string; size: number; points: Pt[] };"],
    ["const drawing = useRef<{ buf: Pt[]; fresh: number; last: number } | null>(null);", "const drawing = useRef<{ buf: Pt[]; fresh: number; last: number; group: string } | null>(null);"],
    ["drawing.current = { buf: [p], fresh: 1, last: performance.now() };", "drawing.current = { buf: [p], fresh: 1, last: performance.now(), group: crypto.randomUUID() };"],
    ["const s: Stroke = { userId: user.id, tool, color, size: width, points: chunk };", "const s: Stroke = { userId: user.id, group: d.group, tool, color, size: width, points: chunk };"],
    [
      'socketRef.current?.emit("stroke:add", { roomId: room.id, stroke: { tool, color, size: width, points: chunk } });',
      'socketRef.current?.emit("stroke:add", { roomId: room.id, group: d.group, stroke: { tool, color, size: width, points: chunk } });',
    ],
    [
      '    socket.on("presence", (list: Peer[]) => setPeers(list));',
      `    socket.on("stroke:remove", (m: { group: string; userId: string }) => {
      strokes.current = strokes.current.filter((s) => !(s.group === m.group && s.userId === m.userId));
      redraw();
    });
    socket.on("presence", (list: Peer[]) => setPeers(list));`,
    ],
    [
      "  const pos = (e: RPointerEvent): Pt => {",
      `  const undo = () => socketRef.current?.emit("stroke:undo", { roomId: room.id });

  // Ctrl+Z (Mac'te Cmd+Z): son çizimini geri al
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        socketRef.current?.emit("stroke:undo", { roomId: room.id });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [room.id]);

  const pos = (e: RPointerEvent): Pt => {`,
    ],
    ['        <span className="swatches">', '        <button onClick={undo}>↩️ Geri al</button>\n        <span className="swatches">'],
  ]);
}

// ---- 5) Adım 6 testi: çizgi olaylarına yeni zorunlu "group" alanını ekle ----
const tsFile = "testsocket.mjs";
if (fs.existsSync(tsFile) && !read(tsFile).includes("GID")) {
  writes[tsFile] = read(tsFile)
    .replace(/emit\((\w+), "stroke:add", \{ roomId/g, 'emit($1, "stroke:add", { group: GID, roomId')
    .replace("const stroke = (extra", 'const GID = "11111111-1111-4111-8111-111111111111";\nconst stroke = (extra');
}

const files = {
  "src/sockets/store.ts": `import { prisma } from "../db.js";
import { logger } from "../utils/logger.js";

export type Stroke = {
  id: string;
  group: string;
  userId: string;
  tool: "pen" | "eraser";
  color: string;
  size: number;
  points: [number, number][];
};
export type Board = { strokes: Stroke[]; points: number; seq: number };

const MAX_POINTS_PER_ROOM = 100_000; // oda başına en fazla nokta (hem bellek hem veritabanı)
const MAX_BOARDS = 200; // bellekte aynı anda tutulan oda sayısı (diğerleri veritabanından yüklenir)

const boards = new Map<string, Board>();
const loading = new Map<string, Promise<Board>>();
let pendingAdd: { roomId: string; seq: number; s: Stroke }[] = [];
let pendingDel = new Set<string>();

// Veritabanı işleri sırayla yapılır: silme ile ekleme birbirini ezmez
let chain: Promise<void> = Promise.resolve();
function enqueue(fn: () => Promise<unknown>) {
  chain = chain.then(fn).then(
    () => {},
    (e) => logger.error({ err: e }, "çizim kaydı başarısız")
  );
  return chain;
}

// Yazma yazma-sonra yöntemiyle: çizimler 1 saniyede bir toplu kaydedilir (her fare hareketi için sorgu atılmaz)
export function flushStrokes() {
  const add = pendingAdd;
  const del = [...pendingDel];
  pendingAdd = [];
  pendingDel = new Set();
  if (!add.length && !del.length) return chain;
  return enqueue(async () => {
    if (del.length) await prisma.stroke.deleteMany({ where: { id: { in: del } } });
    if (add.length) {
      await prisma.stroke.createMany({
        data: add.map(({ roomId, seq, s }) => ({
          id: s.id,
          roomId,
          userId: s.userId,
          groupId: s.group,
          tool: s.tool,
          color: s.color,
          size: s.size,
          points: s.points,
          pointCount: s.points.length,
          seq,
        })),
      });
    }
  });
}
setInterval(() => void flushStrokes(), 1000).unref();

// Silinecek çizimler: henüz yazılmamışsa kuyruktan çıkar, yazılmışsa veritabanından sil
function removeIds(ids: Set<string>) {
  const stillPending = new Set<string>();
  for (const p of pendingAdd) if (ids.has(p.s.id)) stillPending.add(p.s.id);
  pendingAdd = pendingAdd.filter((p) => !ids.has(p.s.id));
  for (const id of ids) if (!stillPending.has(id)) pendingDel.add(id);
}

async function load(roomId: string): Promise<Board> {
  const rows = await prisma.stroke.findMany({
    where: { roomId },
    orderBy: { seq: "desc" },
    take: 5000,
    select: { id: true, groupId: true, userId: true, tool: true, color: true, size: true, points: true, pointCount: true, seq: true },
  });
  const strokes: Stroke[] = [];
  let points = 0;
  for (const r of rows) {
    if (points + r.pointCount > MAX_POINTS_PER_ROOM) {
      pendingDel.add(r.id); // sınırı aşan eski çizimleri temizle
      continue;
    }
    points += r.pointCount;
    strokes.push({
      id: r.id,
      group: r.groupId,
      userId: r.userId,
      tool: r.tool as Stroke["tool"],
      color: r.color,
      size: r.size,
      points: r.points as unknown as [number, number][],
    });
  }
  strokes.reverse();
  return { strokes, points, seq: (rows[0]?.seq ?? 0) + 1 };
}

export async function getBoard(roomId: string): Promise<Board> {
  const cached = boards.get(roomId);
  if (cached) return cached;
  let p = loading.get(roomId);
  if (!p) {
    p = load(roomId)
      .then((b) => {
        if (boards.size >= MAX_BOARDS) boards.delete(boards.keys().next().value as string);
        boards.set(roomId, b);
        return b;
      })
      .finally(() => loading.delete(roomId));
    loading.set(roomId, p);
  }
  return p;
}

export function addStroke(roomId: string, board: Board, s: Stroke) {
  board.strokes.push(s);
  board.points += s.points.length;
  pendingAdd.push({ roomId, seq: board.seq++, s });
  const old = new Set<string>();
  while (board.points > MAX_POINTS_PER_ROOM && board.strokes.length > 1) {
    const o = board.strokes.shift()!;
    board.points -= o.points.length;
    old.add(o.id);
  }
  if (old.size) removeIds(old);
}

// Kullanıcının en son çizim hareketini (tüm parçalarıyla) siler; başkasınınkine dokunamaz
export function undoLast(board: Board, userId: string): string | null {
  let group: string | null = null;
  for (let i = board.strokes.length - 1; i >= 0; i--) {
    if (board.strokes[i].userId === userId) {
      group = board.strokes[i].group;
      break;
    }
  }
  if (!group) return null;
  const ids = new Set<string>();
  const keep: Stroke[] = [];
  for (const s of board.strokes) {
    if (s.userId === userId && s.group === group) ids.add(s.id);
    else keep.push(s);
  }
  board.strokes = keep;
  board.points = keep.reduce((n, s) => n + s.points.length, 0);
  removeIds(ids);
  return group;
}

export function clearBoard(roomId: string, board: Board) {
  board.strokes = [];
  board.points = 0;
  pendingAdd = pendingAdd.filter((p) => p.roomId !== roomId);
  return enqueue(() => prisma.stroke.deleteMany({ where: { roomId } }));
}

// Oda silindi: veritabanındaki çizimler zaten zincirleme silinir, bellekteki ve bekleyenleri bırak
export function dropRoom(roomId: string) {
  boards.delete(roomId);
  pendingAdd = pendingAdd.filter((p) => p.roomId !== roomId);
}
`,

  "testpersist.mjs": `// İki aşamalı test: 1) node testpersist.mjs   2) sunucuyu yeniden başlat   3) node testpersist.mjs kontrol
import { io } from "socket.io-client";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const API = "http://localhost:4000/api";
const WS = "http://localhost:4000";
const ORIGIN = "http://localhost:5173";
const STATE = path.join(os.tmpdir(), "whiteboard-persist-test.json");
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
async function login(email, password) {
  const r = await rest("POST", "/auth/login", { body: { email, password } });
  const line = r.setCookie.find((c) => c.startsWith("sid=") || c.startsWith("__Host-sid=")) ?? "";
  return { cookie: line.split(";")[0], csrf: r.data?.csrfToken, id: r.data?.user?.id, email, password };
}
async function signup(tag) {
  const id = Math.random().toString(36).slice(2, 8);
  const email = tag + "_" + id + "@example.com";
  const password = "Cok-Guclu-Parola-2026!";
  await rest("POST", "/auth/register", { body: { email, username: tag + "_" + id, password } });
  return login(email, password);
}
function connect(cookie) {
  return new Promise((resolve) => {
    const socket = io(WS, { transports: ["websocket"], extraHeaders: { Cookie: cookie, Origin: ORIGIN }, reconnection: false });
    socket.on("connect", () => resolve(socket));
    socket.on("connect_error", (e) => resolve(null));
  });
}
const emit = (s, ev, data) =>
  new Promise((res) => s.timeout(3000).emit(ev, data, (err, r) => res(err ? { ok: false, error: "zaman aşımı" } : r)));
const waitFor = (s, ev, ms = 2000) =>
  new Promise((res) => {
    const t = setTimeout(() => res(null), ms);
    s.once(ev, (d) => { clearTimeout(t); res(d ?? true); });
  });
const chunk = (roomId, group) => ({ roomId, group, stroke: { tool: "pen", color: "#3b82f6", size: 5, points: [[0.1, 0.1], [0.3, 0.3]] } });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (process.argv[2] === "kontrol") {
  console.log("\\nKalıcılık kontrolü (sunucu yeniden başladıktan sonra)...\\n");
  const st = JSON.parse(fs.readFileSync(STATE, "utf8"));
  const A = await login(st.email, st.password);
  check("Sunucu yeniden başlayınca oturum hâlâ geçerli", !!A.cookie && !!A.csrf);
  const sA = await connect(A.cookie);
  const r = await emit(sA, "room:join", { roomId: st.roomId });
  check("Çizimler yeniden başlatmadan sonra da duruyor (2 parça)", r.ok && r.strokes?.length === 2, JSON.stringify(r).slice(0, 150));
  check("Geri alınan çizim geri gelmedi", r.ok && r.strokes.every((x) => x.group === st.keep));
  sA.close();
  await rest("DELETE", "/rooms/" + st.roomId, { cookie: A.cookie, csrf: A.csrf });
  fs.rmSync(STATE, { force: true });
  console.log("\\nSonuç: " + passed + " geçti, " + failed + " kaldı (test odası silindi)\\n");
  process.exit(failed ? 1 : 0);
}

console.log("\\nKalıcılık ve geri alma testi (1. aşama)...\\n");
const A = await signup("ali");
const B = await signup("veli");
let r = await rest("POST", "/rooms", { cookie: A.cookie, csrf: A.csrf, body: { name: "Kalıcı oda" } });
const roomId = r.data?.room?.id;
const sA = await connect(A.cookie);
await emit(sA, "room:join", { roomId });

const g1 = randomUUID();
const g2 = randomUUID();
check("1. çizimin birinci parçası kabul edildi", (await emit(sA, "stroke:add", chunk(roomId, g1))).ok === true);
check("1. çizimin ikinci parçası kabul edildi", (await emit(sA, "stroke:add", chunk(roomId, g1))).ok === true);
check("2. çizim kabul edildi", (await emit(sA, "stroke:add", chunk(roomId, g2))).ok === true);
r = await emit(sA, "stroke:add", { ...chunk(roomId, "gecersiz") });
check("Geçersiz grup kimliği reddedilir", r.ok === false);

let removed = waitFor(sA, "stroke:remove");
r = await emit(sA, "stroke:undo", { roomId });
removed = await removed;
check("Geri al: son çizim silindi", r.ok === true && r.undone === true);
check("Geri al herkese bildirildi (doğru grup)", removed && removed.group === g2 && removed.userId === A.id);

await rest("POST", "/rooms/" + roomId + "/join", { cookie: B.cookie, csrf: B.csrf, body: {} });
const sB = await connect(B.cookie);
r = await emit(sB, "room:join", { roomId });
check("Sonradan katılan sadece kalan çizimi görür (2 parça)", r.ok && r.strokes?.length === 2 && r.strokes.every((x) => x.group === g1));

r = await emit(sB, "stroke:undo", { roomId });
check("Başkasının çizimini geri alamaz (undone=false)", r.ok === true && r.undone === false);
r = await emit(sA, "room:join", { roomId });
check("Başkasının geri al denemesi çizimleri bozmadı", r.ok && r.strokes?.length === 2);

console.log("\\n  Çizimlerin veritabanına yazılması bekleniyor...");
await sleep(2500);
fs.writeFileSync(STATE, JSON.stringify({ email: A.email, password: A.password, roomId, keep: g1 }));
sA.close();
sB.close();
console.log("\\nSonuç: " + passed + " geçti, " + failed + " kaldı");
console.log("ŞİMDİ: sunucuyu durdurup (Ctrl+C) yeniden başlat, sonra çalıştır: node testpersist.mjs kontrol\\n");
process.exit(failed ? 1 : 0);
`,
};

for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(file) || ".", { recursive: true });
  fs.writeFileSync(file, content, "utf8");
  console.log("oluşturuldu:", file);
}
for (const [file, content] of Object.entries(writes)) {
  fs.writeFileSync(file, content, "utf8");
  console.log("güncellendi:", file);
}

console.log("\nBitti. Şimdi çalıştır: npx prisma migrate dev --name strokes");