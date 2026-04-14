/**
 * Release Pilot — Structured logger (pino)
 *
 * JSON in production, pretty-printed in development.
 */

import pino from "pino";
import config from "./config.js";

const logger = pino({
  level: config.logLevel,
  ...(config.nodeEnv === "development" && {
    transport: { target: "pino-pretty", options: { colorize: true } },
  }),
});

export default logger;
