// İki aşamalı test: 1) node testpersist.mjs   2) sunucuyu yeniden başlat   3) node testpersist.mjs kontrol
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
  console.log("\nKalıcılık kontrolü (sunucu yeniden başladıktan sonra)...\n");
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
  console.log("\nSonuç: " + passed + " geçti, " + failed + " kaldı (test odası silindi)\n");
  process.exit(failed ? 1 : 0);
}

console.log("\nKalıcılık ve geri alma testi (1. aşama)...\n");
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

console.log("\n  Çizimlerin veritabanına yazılması bekleniyor...");
await sleep(2500);
fs.writeFileSync(STATE, JSON.stringify({ email: A.email, password: A.password, roomId, keep: g1 }));
sA.close();
sB.close();
console.log("\nSonuç: " + passed + " geçti, " + failed + " kaldı");
console.log("ŞİMDİ: sunucuyu durdurup (Ctrl+C) yeniden başlat, sonra çalıştır: node testpersist.mjs kontrol\n");
process.exit(failed ? 1 : 0);
