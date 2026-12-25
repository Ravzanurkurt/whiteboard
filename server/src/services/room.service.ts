import { prisma } from "../db.js";
import { DUMMY_HASH, hashPassword, verifyPassword } from "../utils/crypto.js";
import { AuthError } from "./auth.service.js";

const MAX_ROOMS_PER_USER = 10;
const MAX_MEMBERS = 20;

// passwordHash sadece "parola var mı" bilgisini üretmek için okunur, dışarı ASLA verilmez
const roomSelect = {
  id: true,
  name: true,
  ownerId: true,
  createdAt: true,
  passwordHash: true,
} as const;

type RoomRow = {
  id: string;
  name: string;
  ownerId: string;
  createdAt: Date;
  passwordHash: string | null;
};

const toPublic = (r: RoomRow) => ({
  id: r.id,
  name: r.name,
  ownerId: r.ownerId,
  createdAt: r.createdAt,
  hasPassword: r.passwordHash !== null,
});

const notFound = () => new AuthError(404, "Oda bulunamadı");

export async function createRoom(userId: string, input: { name: string; password?: string }) {
  const owned = await prisma.room.count({ where: { ownerId: userId } });
  if (owned >= MAX_ROOMS_PER_USER) {
    throw new AuthError(429, "En fazla " + MAX_ROOMS_PER_USER + " oda oluşturabilirsin");
  }
  const passwordHash = input.password ? await hashPassword(input.password) : null;
  const room = await prisma.room.create({
    // ownerId istemciden değil, oturumdan gelir
    data: { name: input.name, ownerId: userId, passwordHash, members: { create: { userId } } },
    select: roomSelect,
  });
  return toPublic(room);
}

export async function listRooms(userId: string) {
  const rows = await prisma.roomMember.findMany({
    where: { userId },
    select: { room: { select: roomSelect } },
    orderBy: { joinedAt: "desc" },
  });
  return rows.map((r: { room: RoomRow }) => toPublic(r.room));
}

// Üye değilsen oda "yok" gibi davranır (404): odanın var olduğu bile sızmaz
export async function getRoom(userId: string, roomId: string) {
  const row = await prisma.roomMember.findFirst({
    where: { roomId, userId },
    select: { room: { select: roomSelect } },
  });
  if (!row) throw notFound();
  return toPublic(row.room);
}

export async function joinRoom(userId: string, roomId: string, password?: string) {
  const room = await prisma.room.findUnique({ where: { id: roomId }, select: roomSelect });

  // Oda var olsa da olmasa da aynı işi yap (süre farkı bilgi vermesin)
  const ok = await verifyPassword(room?.passwordHash ?? DUMMY_HASH, password ?? "");
  if (!room || (room.passwordHash && !ok)) {
    throw new AuthError(404, "Oda bulunamadı veya parola hatalı");
  }

  const already = await prisma.roomMember.findFirst({
    where: { roomId, userId },
    select: { userId: true },
  });
  if (!already) {
    const members = await prisma.roomMember.count({ where: { roomId } });
    if (members >= MAX_MEMBERS) throw new AuthError(409, "Oda dolu");
    try {
      await prisma.roomMember.create({ data: { roomId, userId } });
    } catch (e) {
      if ((e as { code?: string }).code !== "P2002") throw e; // aynı anda iki kez katılma: sorun yok
    }
  }
  return toPublic(room);
}

// Silme: sahiplik kontrolü sorgunun içinde (ownerId şartı), kontrol-sonra-sil yarışı yok
export async function deleteRoom(userId: string, roomId: string) {
  const result = await prisma.room.deleteMany({ where: { id: roomId, ownerId: userId } });
  if (result.count === 0) throw notFound();
}
