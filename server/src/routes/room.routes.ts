import { Router } from "express";
import type { NextFunction, Request, Response } from "express";
import { joinLimiter } from "../middleware/rateLimit.js";
import { requireAuth } from "../middleware/auth.js";
import { requireCsrf } from "../middleware/csrf.js";
import { createRoomSchema, joinRoomSchema, roomIdSchema } from "../schemas/room.schema.js";
import { AuthError } from "../services/auth.service.js";
import { createRoom, deleteRoom, getRoom, joinRoom, listRooms } from "../services/room.service.js";
import { closeRoomSockets } from "../sockets/index.js";

export const roomRouter = Router();

// Bu rotaların hepsi giriş ister; değiştirenler ayrıca CSRF tokeni ister
roomRouter.use(requireAuth);
roomRouter.use(requireCsrf);

function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      await fn(req, res);
    } catch (e) {
      if (e instanceof AuthError) {
        res.status(e.status).json({ error: e.message });
        return;
      }
      next(e);
    }
  };
}

function parseId(req: Request, res: Response): string | null {
  const id = roomIdSchema.safeParse(req.params.id);
  if (!id.success) {
    res.status(400).json({ error: "Geçersiz oda kimliği" });
    return null;
  }
  return id.data;
}

roomRouter.get(
  "/",
  handle(async (req, res) => {
    res.json({ rooms: await listRooms(req.auth!.user.id) });
  })
);

roomRouter.post(
  "/",
  handle(async (req, res) => {
    const parsed = createRoomSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: "Geçersiz bilgi",
        details: parsed.error.issues.map((i) => ({ field: i.path.join("."), message: i.message })),
      });
      return;
    }
    res.status(201).json({ room: await createRoom(req.auth!.user.id, parsed.data) });
  })
);

roomRouter.get(
  "/:id",
  handle(async (req, res) => {
    const id = parseId(req, res);
    if (!id) return;
    res.json({ room: await getRoom(req.auth!.user.id, id) });
  })
);

roomRouter.post(
  "/:id/join",
  joinLimiter, // oda parolasına kaba kuvvet denemesine karşı
  handle(async (req, res) => {
    const id = parseId(req, res);
    if (!id) return;
    const parsed = joinRoomSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Geçersiz bilgi" });
      return;
    }
    res.json({ room: await joinRoom(req.auth!.user.id, id, parsed.data.password) });
  })
);

roomRouter.delete(
  "/:id",
  handle(async (req, res) => {
    const id = parseId(req, res);
    if (!id) return;
    await deleteRoom(req.auth!.user.id, id);
    closeRoomSockets(id);
    res.json({ ok: true });
  })
);
