/**
 * Release Pilot — Combined Dev Entrypoint
 *
 * Starts both the Express webhook server AND the smee.io dev proxy
 * in a single process. Use this for local development:
 *
 *   npm run dev:proxy
 *
 * The server boots first, then the proxy connects and begins forwarding
 * webhook events from the smee channel to localhost.
 */

import config from "./config.js";
import logger from "./logger.js";
import app from "./server.js";
import { startProxy } from "./dev-proxy.js";

const { port, host } = config;

app.listen(port, host, async () => {
  logger.info(`Release Pilot dev server listening on ${host}:${port}`);

  // Give the server a moment to fully bind, then start the proxy
  const target = `http://localhost:${port}/webhook`;

  try {
    await startProxy(target);
  } catch (err) {
    logger.error({ err }, "Failed to start smee.io proxy");
    logger.info("Server is still running — you can forward webhooks manually.");
  }
});

// Graceful shutdown
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    logger.info({ signal }, "Shutting down dev server + proxy");
    process.exit(0);
  });
}

process.on("unhandledRejection", (err) => {
  logger.fatal({ err }, "Unhandled rejection — shutting down");
  process.exit(1);
});
