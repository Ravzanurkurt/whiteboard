const BASE = "http://localhost:4000/api/auth";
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

console.log("\nGüvenlik testleri başlıyor...\n");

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

console.log("\nSonuç: " + passed + " geçti, " + failed + " kaldı\n");
process.exit(failed ? 1 : 0);
