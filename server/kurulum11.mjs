// Güvenlik düzeltmesi: prisma komut satırı aracının yardımcı paketlerini yamalı sürümlere sabitler
import fs from "node:fs";

if (!fs.existsSync("package.json") || !fs.existsSync("src/app.ts")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır.");
  process.exit(1);
}
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.overrides = {
  ...(pkg.overrides ?? {}),
  "@prisma/config": { effect: "^3.22.1", "deepmerge-ts": "^8.0.3" },
};
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n", "utf8");
console.log("güncellendi: package.json (overrides eklendi)");
console.log("\nBitti. Şimdi çalıştır: npm install");