import type { ErrorRequestHandler, RequestHandler } from "express";
import { logger } from "../utils/logger.js";

export const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: "Bulunamadı" });
};

export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  logger.error({ err, path: req.path, method: req.method }, "Beklenmeyen hata");
  res.status(500).json({ error: "Sunucu hatası" });
};
