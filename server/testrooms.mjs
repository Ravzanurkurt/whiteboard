const API = "http://localhost:4000/api";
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

console.log("\nOda güvenlik testleri başlıyor...\n");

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

console.log("\nSonuç: " + passed + " geçti, " + failed + " kaldı\n");
process.exit(failed ? 1 : 0);
