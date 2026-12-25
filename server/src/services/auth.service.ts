import { prisma } from "../db.js";
import { logger } from "../utils/logger.js";
import {
  DUMMY_HASH,
  csrfFor,
  hashPassword,
  hashToken,
  newToken,
  verifyPassword,
} from "../utils/crypto.js";

export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 gün
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000; // 15 dakika

export class AuthError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function register(input: { email: string; username: string; password: string }) {
  const passwordHash = await hashPassword(input.password);
  try {
    return await prisma.user.create({
      data: { email: input.email, username: input.username, passwordHash },
      select: { id: true, username: true, email: true },
    });
  } catch (e) {
    // P2002 = benzersiz alan (e-posta / kullanıcı adı) zaten var
    if ((e as { code?: string }).code === "P2002") {
      throw new AuthError(409, "Bu e-posta veya kullanıcı adı kullanılamıyor");
    }
    throw e;
  }
}

export async function login(email: string, password: string) {
  const user = await prisma.user.findUnique({ where: { email } });
  const now = new Date();

  // Kilitli hesap: yine de aynı işi yap ki süre farkı bilgi vermesin
  if (user?.lockedUntil && user.lockedUntil > now) {
    await verifyPassword(DUMMY_HASH, password);
    logger.warn({ userId: user.id }, "kilitli hesaba giriş denemesi");
    throw new AuthError(429, "Çok fazla başarısız deneme. Lütfen daha sonra tekrar dene.");
  }

  const ok = await verifyPassword(user?.passwordHash ?? DUMMY_HASH, password);

  if (!user || !ok) {
    if (user) {
      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { failedLogins: { increment: 1 } },
        select: { failedLogins: true },
      });
      if (updated.failedLogins >= MAX_FAILS) {
        await prisma.user.update({
          where: { id: user.id },
          data: { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS) },
        });
        logger.warn({ userId: user.id }, "hesap geçici olarak kilitlendi");
      } else {
        logger.warn({ userId: user.id }, "başarısız giriş");
      }
    }
    // Kullanıcı yok da olsa parola yanlış da olsa aynı mesaj
    throw new AuthError(401, "E-posta veya parola hatalı");
  }

  if (user.failedLogins > 0 || user.lockedUntil) {
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLogins: 0, lockedUntil: null },
    });
  }

  // Süresi dolmuş oturumları temizle
  await prisma.session.deleteMany({ where: { expiresAt: { lt: now } } });

  // Her girişte yeni token (session fixation'a karşı)
  const token = newToken();
  const tokenHash = hashToken(token);
  await prisma.session.create({
    data: { tokenHash, userId: user.id, expiresAt: new Date(Date.now() + SESSION_TTL_MS) },
  });

  return {
    token,
    user: { id: user.id, username: user.username, email: user.email },
    csrfToken: csrfFor(tokenHash),
  };
}

export async function getSession(token: string) {
  const tokenHash = hashToken(token);
  const s = await prisma.session.findUnique({
    where: { tokenHash },
    include: { user: { select: { id: true, username: true, email: true } } },
  });
  if (!s || s.expiresAt <= new Date()) return null;
  return { user: s.user, tokenHash, csrfToken: csrfFor(tokenHash) };
}

export async function destroySession(tokenHash: string) {
  await prisma.session.deleteMany({ where: { tokenHash } });
}
