// Adım 10: Depo için README.md (docs/ klasörüne koyduğun ekran görüntülerini otomatik ekler)
import fs from "node:fs";

if (!fs.existsSync("src/app.ts") || !fs.existsSync("../client/package.json")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır.");
  process.exit(1);
}
fs.mkdirSync("../docs", { recursive: true });

const shot = (file, alt) => (fs.existsSync("../docs/" + file) ? "![" + alt + "](docs/" + file + ")\n\n" : "");
const shots =
  shot("lobby.png", "Oda listesi") + shot("board.png", "Canlı tahta") + shot("mobile.png", "Telefon görünümü");

const readme = `# Canlı Beyaz Tahta

Birden fazla kişinin aynı tahtada **anlık** çizim yaptığı, güvenlik öncelikli geliştirilmiş bir gerçek zamanlı işbirliği uygulaması.
Hesap açmak zorunludur, odalar parolayla korunabilir, telefona ve tablete uygulama gibi kurulabilir (PWA).

${shots}## Özellikler
- Anlık ortak çizim, canlı imleçler ve odadaki kişi listesi
- Kalem, silgi, 16 hazır renk + özel renk, kalınlık ayarı
- Geri al (Ctrl+Z): herkes sadece **kendi** çizimini geri alabilir
- Çizimler veritabanında kalıcıdır, sunucu yeniden başlasa da kaybolmaz
- Parolalı özel odalar ve davet linki
- PWA: telefona ve tablete kurulabilir

## Teknolojiler
| Katman | Teknoloji |
|---|---|
| Arayüz | React, TypeScript, Vite, Canvas API, PWA |
| Sunucu | Node.js, Express 5, TypeScript, Socket.IO |
| Veritabanı | PostgreSQL, Prisma |
| Güvenlik | Argon2id, Zod, Helmet (CSP/HSTS), express-rate-limit |
| Otomasyon | GitHub Actions, CodeQL, Dependabot |

## Güvenlik (OWASP Top 10)
Ayrıntılar için [SECURITY.md](SECURITY.md).

| Risk | Önlem |
|---|---|
| Bozuk erişim kontrolü | Her istekte oda üyeliği sunucuda doğrulanır; üye olmayana oda "yok" görünür (IDOR); silme ve temizleme sadece sahibine açık |
| Kriptografik hatalar | Parolalar Argon2id; oturum anahtarının veritabanında sadece SHA-256 özeti tutulur |
| Enjeksiyon | Prisma parametreli sorgular; her girdi Zod ile sıkı şemada doğrulanır |
| Güvensiz tasarım | Katmanlı savunma; sunucu kimlik, süre ve çizim kimliğini kendisi atar |
| Hatalı yapılandırma | Helmet, katı CSP, HSTS, tek izinli CORS kaynağı, \`__Host-\` çerez öneki |
| Zafiyetli bileşenler | Dependabot, CodeQL, \`npm audit\` |
| Kimlik doğrulama hataları | Hesap kilitleme, hız sınırı, kullanıcı varlığını sızdırmayan eşit süreli yanıtlar |
| Bütünlük hataları | Origin + CSRF jetonu; WebSocket için Origin ve oturum kontrolü (CSWSH) |
| Günlükleme | Çerez ve parola alanları günlüklerde gizlenir |
| SSRF | Sunucu kullanıcıdan gelen adreslere istek atmaz |

Otomatik testler: kimlik doğrulama (22), odalar (20), soketler (25), kalıcılık (12).

## Yerelde çalıştırma
Gerekenler: Node.js 22, Docker.

\`\`\`bash
# 1) Kök klasörde .env oluştur: POSTGRES_PASSWORD=uzun-rastgele-bir-parola
docker compose up -d

# 2) Sunucu
cd server
cp .env.example .env     # SESSION_SECRET ve DATABASE_URL (aynı parola) değerlerini doldur
npm install
npx prisma migrate dev
npm run dev

# 3) Arayüz (yeni terminal)
cd client
cp .env.example .env
npm install
npm run dev              # http://localhost:5173
\`\`\`

Testler (sunucu çalışırken, \`server\` klasöründe): \`node testauth.mjs\`, \`node testrooms.mjs\`, \`node testsocket.mjs\`, \`node testpersist.mjs\`.

## Mimari
\`\`\`
Tarayıcı (React + Canvas)
   |  HTTPS: kayıt, giriş, odalar        WebSocket: çizim, imleç, geri al
   v                                      v
Express API  <------ ortak oturum ------>  Socket.IO
   |                                      |
   +---------------- Prisma ---------------+
                       |
                  PostgreSQL
\`\`\`
`;

fs.writeFileSync("../README.md", readme, "utf8");
console.log("oluşturuldu: ../README.md" + (shots ? " (ekran görüntüleri eklendi)" : " (docs/ içinde ekran görüntüsü yok)"));