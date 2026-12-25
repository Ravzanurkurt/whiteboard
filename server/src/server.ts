import { app } from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./utils/logger.js";
import { attachSockets } from "./sockets/index.js";

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT }, "Sunucu çalışıyor");
});

attachSockets(server);

const shutdown = () => server.close(() => process.exit(0));
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
