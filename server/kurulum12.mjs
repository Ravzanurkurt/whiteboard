// Güvenlik düzeltmesi 2: prisma 7'nin içindeki MySQL paketini (kullanmıyoruz) yamalı sürüme sabitler
import fs from "node:fs";

if (!fs.existsSync("package.json") || !fs.existsSync("src/app.ts")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır.");
  process.exit(1);
}
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.overrides = { ...(pkg.overrides ?? {}), prisma: { mysql2: "^3.24.7" } };
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n", "utf8");
console.log("güncellendi: package.json (overrides):", JSON.stringify(pkg.overrides));
console.log("\nBitti. Şimdi çalıştır: npm install");