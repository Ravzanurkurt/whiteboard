import express from "express";
import cookieParser from "cookie-parser";
import { securityHeaders, corsPolicy } from "./middleware/security.js";
import { globalLimiter } from "./middleware/rateLimit.js";
import { notFound, errorHandler } from "./middleware/errorHandler.js";
import { originCheck } from "./middleware/csrf.js";
import { authRouter } from "./routes/auth.routes.js";
import { roomRouter } from "./routes/room.routes.js";

export const app = express();

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(securityHeaders);
app.use(corsPolicy);
app.use(globalLimiter);
app.use(express.json({ limit: "10kb" }));
app.use(cookieParser());
app.use(originCheck);

app.use("/api/auth", authRouter);
app.use("/api/rooms", roomRouter);

app.get("/health", (_req, res) => res.json({ status: "ok" }));

app.use(notFound);
app.use(errorHandler);
