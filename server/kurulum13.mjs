// Prisma'yı 6.19.3 sürümüne sabitler (7. sürüm bu projeyle uyumlu değil) + güvenlik düzeltmesini korur
import fs from "node:fs";

if (!fs.existsSync("package.json") || !fs.existsSync("src/app.ts")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır.");
  process.exit(1);
}
const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
pkg.dependencies = { ...(pkg.dependencies ?? {}), "@prisma/client": "6.19.3" };
if (pkg.dependencies.prisma) pkg.dependencies.prisma = "6.19.3";
else pkg.devDependencies = { ...(pkg.devDependencies ?? {}), prisma: "6.19.3" };
const ov = { ...(pkg.overrides ?? {}) };
delete ov.prisma; // prisma 7 için eklenen mysql2 düzeltmesi artık gerekmiyor
ov["@prisma/config"] = { effect: "^3.22.1", "deepmerge-ts": "^8.0.3" };
pkg.overrides = ov;
fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2) + "\n", "utf8");
console.log("güncellendi: package.json (prisma ve @prisma/client = 6.19.3)");
console.log("\nBitti. Şimdi çalıştır: npm install   sonra: npx prisma generate");