import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

if (!fs.existsSync("package.json") || !fs.existsSync("src/config/env.ts")) {
  console.error("HATA: Bu dosyayı `server` klasöründe çalıştır ve önce kurulum.mjs'in çalıştığından emin ol.");
  process.exit(1);
}

const rootEnv = path.join("..", ".env");
let pgPass;
if (fs.existsSync(rootEnv)) {
  const m = fs.readFileSync(rootEnv, "utf8").match(/^POSTGRES_PASSWORD=(.+)$/m);
  if (m) pgPass = m[1].trim();
}
if (!pgPass) {
  pgPass = crypto.randomBytes(24).toString("hex");
  fs.appendFileSync(rootEnv, "POSTGRES_PASSWORD=" + pgPass + "\n");
  console.log("oluşturuldu: ../.env (rastgele veritabanı parolası)");
}

fs.writeFileSync(
  path.join("..", "docker-compose.yml"),
  `services:
  db:
    image: postgres:16-alpine
    restart: unless-stopped
    environment:
      POSTGRES_USER: whiteboard
      POSTGRES_PASSWORD: \${POSTGRES_PASSWORD}
      POSTGRES_DB: whiteboard
    ports:
      - "127.0.0.1:5432:5432"
    volumes:
      - dbdata:/var/lib/postgresql/data

volumes:
  dbdata:
`,
  "utf8"
);
console.log("oluşturuldu: ../docker-compose.yml");

const url = "postgresql://whiteboard:" + pgPass + "@localhost:5432/whiteboard?schema=public";
let envFile = fs.readFileSync(".env", "utf8");
if (!envFile.includes("DATABASE_URL=")) {
  fs.writeFileSync(".env", envFile.trimEnd() + "\nDATABASE_URL=" + url + "\n");
  console.log("güncellendi: .env (DATABASE_URL eklendi)");
}
let ex = fs.readFileSync(".env.example", "utf8");
if (!ex.includes("DATABASE_URL=")) {
  fs.writeFileSync(
    ".env.example",
    ex.trimEnd() + "\nDATABASE_URL=postgresql://whiteboard:PAROLA@localhost:5432/whiteboard?schema=public\n"
  );
}

let envTs = fs.readFileSync("src/config/env.ts", "utf8");
if (!envTs.includes("DATABASE_URL")) {
  envTs = envTs.replace(
    "CLIENT_ORIGIN: z.string().url(),",
    "CLIENT_ORIGIN: z.string().url(),\n  DATABASE_URL: z.string().url(),"
  );
  fs.writeFileSync("src/config/env.ts", envTs, "utf8");
  console.log("güncellendi: src/config/env.ts");
}

fs.mkdirSync("prisma", { recursive: true });
fs.writeFileSync(
  "prisma/schema.prisma",
  `generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

model User {
  id           String    @id @default(uuid())
  email        String    @unique
  username     String    @unique
  passwordHash String
  createdAt    DateTime  @default(now())
  sessions     Session[]
  rooms        Room[]
}

model Session {
  id        String   @id @default(uuid())
  tokenHash String   @unique
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  expiresAt DateTime
  createdAt DateTime @default(now())

  @@index([userId])
  @@index([expiresAt])
}

model Room {
  id           String   @id @default(uuid())
  name         String
  ownerId      String
  owner        User     @relation(fields: [ownerId], references: [id], onDelete: Cascade)
  passwordHash String?
  createdAt    DateTime @default(now())

  @@index([ownerId])
}
`,
  "utf8"
);
console.log("oluşturuldu: prisma/schema.prisma");

fs.writeFileSync(
  "src/db.ts",
  `import { PrismaClient } from "@prisma/client";

export const prisma = new PrismaClient();
`,
  "utf8"
);
console.log("oluşturuldu: src/db.ts");

console.log("\nBitti.");