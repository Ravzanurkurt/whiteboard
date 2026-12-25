import { z } from "zod";

// Oda adında < > gibi karakterler yok: HTML/script sokulamaz
export const createRoomSchema = z.strictObject({
  name: z
    .string({ message: "Oda adı gerekli" })
    .trim()
    .min(1, "Oda adı gerekli")
    .max(50, "Oda adı en fazla 50 karakter olabilir")
    .regex(/^[\p{L}\p{N} _.,!?'()-]+$/u, "Oda adında geçersiz karakter var"),
  password: z
    .string()
    .min(4, "Oda parolası en az 4 karakter olmalı")
    .max(128, "Oda parolası en fazla 128 karakter olabilir")
    .optional(),
});

export const joinRoomSchema = z.strictObject({
  password: z.string().max(128).optional(),
});

export const roomIdSchema = z.string().uuid();
