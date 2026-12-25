import { z } from "zod";

const email = z
  .string({ message: "E-posta gerekli" })
  .trim()
  .toLowerCase()
  .max(254, "E-posta çok uzun")
  .email("Geçerli bir e-posta gir");

// strictObject: tanımlı olmayan alan (ör. isAdmin) gelirse istek reddedilir
export const registerSchema = z.strictObject({
  email,
  username: z
    .string({ message: "Kullanıcı adı gerekli" })
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9_]{3,20}$/, "Kullanıcı adı 3-20 karakter olmalı (harf, rakam, alt çizgi)"),
  password: z
    .string({ message: "Parola gerekli" })
    .min(12, "Parola en az 12 karakter olmalı")
    .max(128, "Parola en fazla 128 karakter olabilir"),
});

export const loginSchema = z.strictObject({
  email,
  password: z.string({ message: "Parola gerekli" }).min(1, "Parola gerekli").max(128),
});
