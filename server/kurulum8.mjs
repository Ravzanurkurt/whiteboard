// Adım 9a: GitHub için otomatik kontrol (CI), güvenlik taraması (CodeQL), Dependabot ve SECURITY.md
import fs from "node:fs";
import path from "node:path";

if (!fs.existsSync("src/app.ts") || !fs.existsSync("../client/package.json")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır.");
  process.exit(1);
}

const files = {
  "../.github/workflows/ci.yml": `name: CI

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  server:
    name: Sunucu (tip kontrolü)
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: server
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: server/package-lock.json
      - run: npm ci
      - run: npx prisma generate
        env:
          DATABASE_URL: postgresql://ci:ci@localhost:5432/ci
      - run: npx tsc --noEmit

  client:
    name: Arayüz (derleme)
    runs-on: ubuntu-latest
    defaults:
      run:
        working-directory: client
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
          cache-dependency-path: client/package-lock.json
      - run: npm ci
      - run: npm run build

  audit:
    name: Bağımlılık güvenlik raporu
    runs-on: ubuntu-latest
    continue-on-error: true
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm audit --prefix server --omit=dev --audit-level=high
      - run: npm audit --prefix client --omit=dev --audit-level=high
`,
  "../.github/workflows/codeql.yml": `name: CodeQL

on:
  push:
    branches: [main]
  pull_request:
    branches: [main]
  schedule:
    - cron: "0 5 * * 1"

permissions:
  contents: read
  security-events: write
  actions: read

jobs:
  analyze:
    name: Kod güvenlik taraması
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: github/codeql-action/init@v3
        with:
          languages: javascript-typescript
      - uses: github/codeql-action/analyze@v3
`,
  "../.github/dependabot.yml": `version: 2
updates:
  - package-ecosystem: npm
    directory: /server
    schedule:
      interval: weekly
    open-pull-requests-limit: 5
  - package-ecosystem: npm
    directory: /client
    schedule:
      interval: weekly
    open-pull-requests-limit: 5
  - package-ecosystem: github-actions
    directory: /
    schedule:
      interval: weekly
`,
  "../SECURITY.md": `# Güvenlik Politikası

## Açık bildirimi
Bir güvenlik açığı bulduysan lütfen herkese açık bir issue açma. Bunun yerine bu deponun **Security** sekmesinden
"Report a vulnerability" ile özel olarak bildir. Mümkün olduğunca hızlı yanıt vermeye çalışırım.

## Alınan önlemler (OWASP Top 10)
- **Erişim kontrolü:** Her oda isteğinde üyelik sunucuda doğrulanır. Üye olmayan kişi için oda "yok" gibi görünür (IDOR koruması). Oda silme ve tahta temizleme sadece sahibine açıktır.
- **Kriptografi:** Parolalar Argon2id ile saklanır. Oturum anahtarı rastgele üretilir ve veritabanında sadece özeti tutulur.
- **Enjeksiyon:** Prisma parametreli sorgular, Zod ile her girdi için sıkı şema doğrulaması.
- **Kimlik doğrulama:** Hesap kilitleme (5 yanlış deneme), hız sınırı, kullanıcı varlığını sızdırmayan hata mesajları.
- **Oturum ve CSRF:** HttpOnly, SameSite=Strict, Secure çerez. Origin kontrolü ve CSRF jetonu.
- **Gerçek zamanlı kanal:** WebSocket bağlantısında Origin ve oturum kontrolü, olay başına şema doğrulama, hız sınırı, mesaj boyutu sınırı.
- **Güvenli yapılandırma:** Helmet, katı CSP, HSTS (üretimde), gizli bilgiler sadece ortam değişkenlerinde.
- **Zafiyetli bileşenler:** Dependabot, CodeQL ve \`npm audit\` ile sürekli takip.
- **Günlükleme:** Hassas alanlar (çerez, parola) günlüklerden gizlenir.

Hiçbir yazılımın %100 güvenli olduğu iddia edilemez. Bu liste katmanlı savunma yaklaşımını gösterir.
`,
};

for (const [file, content] of Object.entries(files)) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
  console.log("oluşturuldu:", file);
}
console.log("\nBitti.");