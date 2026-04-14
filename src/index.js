/**
 * Release Pilot — Entrypoint
 *
 * Boots the Express server and logs startup diagnostics.
 */

import config from "./config.js";
import logger from "./logger.js";
import app from "./server.js";

const { port, host, nodeEnv, appId } = config;

app.listen(port, host, () => {
  logger.info(
    {
      port,
      host,
      env: nodeEnv,
      appId,
      tagPattern: config.tagPattern.source,
      changelogPr: config.createChangelogPr,
      deployments: config.trackDeployments,
    },
    `Release Pilot listening on ${host}:${port}`
  );
});

// Graceful shutdown
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    logger.info({ signal }, "Shutting down gracefully");
    process.exit(0);
  });
}

process.on("unhandledRejection", (err) => {
  logger.fatal({ err }, "Unhandled rejection — shutting down");
  process.exit(1);
});
