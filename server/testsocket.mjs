import { io } from "socket.io-client";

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

const GID = "11111111-1111-4111-8111-111111111111";
const stroke = (extra = {}) => ({ tool: "pen", color: "#ff0000", size: 4, points: [[0.1, 0.1], [0.2, 0.2]], ...extra });

console.log("\nCanlı çizim güvenlik testleri başlıyor...\n");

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

r = await emit(sA, "stroke:add", { group: GID, roomId, stroke: stroke() });
check("Geçerli çizgi kabul edilir", r.ok === true, JSON.stringify(r));

r = await emit(sA, "stroke:add", { group: GID, roomId, stroke: stroke(), userId: "baskasi" });
check("Fazladan alan (sahte userId) reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { group: GID, roomId, stroke: stroke({ points: Array.from({ length: 301 }, () => [0.5, 0.5]) }) });
check("Çok uzun çizgi (301 nokta) reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { group: GID, roomId, stroke: stroke({ color: "red" }) });
check("Geçersiz renk reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { group: GID, roomId, stroke: stroke({ points: [[5, 5]] }) });
check("Sınır dışı koordinat reddedilir", r.ok === false);

r = await emit(sA, "stroke:add", { group: GID, roomId: "00000000-0000-4000-8000-000000000000", stroke: stroke() });
check("Katılınmamış odaya çizilemez", r.ok === false);

await rest("POST", "/rooms/" + roomId + "/join", { cookie: B.cookie, csrf: B.csrf, body: {} });
r = await emit(sB, "room:join", { roomId });
check("Üye olduktan sonra odaya girer, önceki çizimi görür", r.ok === true && r.strokes?.length === 1 && r.users?.length === 2, JSON.stringify(r).slice(0, 200));

let got = waitFor(sB, "stroke:add");
await emit(sA, "stroke:add", { group: GID, roomId, stroke: stroke({ color: "#00ff00" }) });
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

r = await emit(sB, "stroke:add", { group: GID, roomId, stroke: stroke() });
check("Silinen odaya çizilemez", r.ok === false);

sA.close();
sB.close();
console.log("\nSonuç: " + passed + " geçti, " + failed + " kaldı\n");
process.exit(failed ? 1 : 0);
