import { hash, verify } from "@node-rs/argon2";
import crypto from "node:crypto";
import { env } from "../config/env.js";

// Argon2id, OWASP'ın önerdiği asgari değerler (19 MiB bellek, 2 tur, 1 paralellik)
const ARGON_OPTS = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string) => hash(password, ARGON_OPTS);

export async function verifyPassword(hashed: string, password: string): Promise<boolean> {
  try {
    return await verify(hashed, password);
  } catch {
    return false;
  }
}

// 256 bit rastgele oturum tokeni
export const newToken = () => crypto.randomBytes(32).toString("base64url");

// Veritabanında token'ın kendisi değil SHA-256 özeti saklanır
export const hashToken = (token: string) =>
  crypto.createHash("sha256").update(token).digest("hex");

// CSRF tokeni: oturuma bağlı HMAC. Oturum çerezini bilmeyen biri üretemez.
export const csrfFor = (tokenHash: string) =>
  crypto.createHmac("sha256", env.SESSION_SECRET).update(tokenHash).digest("hex");

export function safeEqual(a: string, b: string): boolean {
  const A = Buffer.from(a);
  const B = Buffer.from(b);
  return A.length === B.length && crypto.timingSafeEqual(A, B);
}

// Kullanıcı yokken de aynı süreyi harcamak için sahte hash (zamanlama saldırısı / kullanıcı tespiti)
export const DUMMY_HASH = await hashPassword("zamanlama-icin-sahte-parola");
