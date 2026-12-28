import { prisma } from "../db.js";
import { logger } from "../utils/logger.js";

export type Stroke = {
  id: string;
  group: string;
  userId: string;
  tool: "pen" | "eraser";
  color: string;
  size: number;
  points: [number, number][];
};
export type Board = { strokes: Stroke[]; points: number; seq: number };

const MAX_POINTS_PER_ROOM = 100_000; // oda başına en fazla nokta (hem bellek hem veritabanı)
const MAX_BOARDS = 200; // bellekte aynı anda tutulan oda sayısı (diğerleri veritabanından yüklenir)

const boards = new Map<string, Board>();
const loading = new Map<string, Promise<Board>>();
let pendingAdd: { roomId: string; seq: number; s: Stroke }[] = [];
let pendingDel = new Set<string>();

// Veritabanı işleri sırayla yapılır: silme ile ekleme birbirini ezmez
let chain: Promise<void> = Promise.resolve();
function enqueue(fn: () => Promise<unknown>) {
  chain = chain.then(fn).then(
    () => {},
    (e) => logger.error({ err: e }, "çizim kaydı başarısız")
  );
  return chain;
}

// Yazma yazma-sonra yöntemiyle: çizimler 1 saniyede bir toplu kaydedilir (her fare hareketi için sorgu atılmaz)
export function flushStrokes() {
  const add = pendingAdd;
  const del = [...pendingDel];
  pendingAdd = [];
  pendingDel = new Set();
  if (!add.length && !del.length) return chain;
  return enqueue(async () => {
    if (del.length) await prisma.stroke.deleteMany({ where: { id: { in: del } } });
    if (add.length) {
      await prisma.stroke.createMany({
        data: add.map(({ roomId, seq, s }) => ({
          id: s.id,
          roomId,
          userId: s.userId,
          groupId: s.group,
          tool: s.tool,
          color: s.color,
          size: s.size,
          points: s.points,
          pointCount: s.points.length,
          seq,
        })),
      });
    }
  });
}
setInterval(() => void flushStrokes(), 1000).unref();

// Silinecek çizimler: henüz yazılmamışsa kuyruktan çıkar, yazılmışsa veritabanından sil
function removeIds(ids: Set<string>) {
  const stillPending = new Set<string>();
  for (const p of pendingAdd) if (ids.has(p.s.id)) stillPending.add(p.s.id);
  pendingAdd = pendingAdd.filter((p) => !ids.has(p.s.id));
  for (const id of ids) if (!stillPending.has(id)) pendingDel.add(id);
}

async function load(roomId: string): Promise<Board> {
  const rows = await prisma.stroke.findMany({
    where: { roomId },
    orderBy: { seq: "desc" },
    take: 5000,
    select: { id: true, groupId: true, userId: true, tool: true, color: true, size: true, points: true, pointCount: true, seq: true },
  });
  const strokes: Stroke[] = [];
  let points = 0;
  for (const r of rows) {
    if (points + r.pointCount > MAX_POINTS_PER_ROOM) {
      pendingDel.add(r.id); // sınırı aşan eski çizimleri temizle
      continue;
    }
    points += r.pointCount;
    strokes.push({
      id: r.id,
      group: r.groupId,
      userId: r.userId,
      tool: r.tool as Stroke["tool"],
      color: r.color,
      size: r.size,
      points: r.points as unknown as [number, number][],
    });
  }
  strokes.reverse();
  return { strokes, points, seq: (rows[0]?.seq ?? 0) + 1 };
}

export async function getBoard(roomId: string): Promise<Board> {
  const cached = boards.get(roomId);
  if (cached) return cached;
  let p = loading.get(roomId);
  if (!p) {
    p = load(roomId)
      .then((b) => {
        if (boards.size >= MAX_BOARDS) boards.delete(boards.keys().next().value as string);
        boards.set(roomId, b);
        return b;
      })
      .finally(() => loading.delete(roomId));
    loading.set(roomId, p);
  }
  return p;
}

export function addStroke(roomId: string, board: Board, s: Stroke) {
  board.strokes.push(s);
  board.points += s.points.length;
  pendingAdd.push({ roomId, seq: board.seq++, s });
  const old = new Set<string>();
  while (board.points > MAX_POINTS_PER_ROOM && board.strokes.length > 1) {
    const o = board.strokes.shift()!;
    board.points -= o.points.length;
    old.add(o.id);
  }
  if (old.size) removeIds(old);
}

// Kullanıcının en son çizim hareketini (tüm parçalarıyla) siler; başkasınınkine dokunamaz
export function undoLast(board: Board, userId: string): string | null {
  let group: string | null = null;
  for (let i = board.strokes.length - 1; i >= 0; i--) {
    if (board.strokes[i].userId === userId) {
      group = board.strokes[i].group;
      break;
    }
  }
  if (!group) return null;
  const ids = new Set<string>();
  const keep: Stroke[] = [];
  for (const s of board.strokes) {
    if (s.userId === userId && s.group === group) ids.add(s.id);
    else keep.push(s);
  }
  board.strokes = keep;
  board.points = keep.reduce((n, s) => n + s.points.length, 0);
  removeIds(ids);
  return group;
}

export function clearBoard(roomId: string, board: Board) {
  board.strokes = [];
  board.points = 0;
  pendingAdd = pendingAdd.filter((p) => p.roomId !== roomId);
  return enqueue(() => prisma.stroke.deleteMany({ where: { roomId } }));
}

// Oda silindi: veritabanındaki çizimler zaten zincirleme silinir, bellekteki ve bekleyenleri bırak
export function dropRoom(roomId: string) {
  boards.delete(roomId);
  pendingAdd = pendingAdd.filter((p) => p.roomId !== roomId);
}
