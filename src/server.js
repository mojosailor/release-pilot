/**
 * Release Pilot — Express HTTP server
 *
 * - POST /webhook — receives GitHub webhook payloads
 * - GET  /health  — lightweight health check for load balancers / monitoring
 * - GET  /        — human-friendly landing page
 *
 * Raw body is preserved for HMAC signature verification.
 */

import express from "express";
import logger from "./logger.js";
import webhooks from "./webhook.js";

const app = express();

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

// We need the raw body buffer for webhook signature verification.
// Express 4.x json() stores it via the `verify` callback.
app.use(
  express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  })
);

// Request logging
app.use((req, _res, next) => {
  logger.debug({ method: req.method, path: req.path }, "Incoming request");
  next();
});

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

// Health check
app.get("/health", (_req, res) => {
  res.json({ status: "ok", app: "release-pilot", uptime: process.uptime() });
});

// Landing page
app.get("/", (_req, res) => {
  res.type("text/plain").send(
    `🚀 Release Pilot v${process.env.npm_package_version || "1.0.0"}\n\n` +
      `GitHub App for automated release management.\n` +
      `POST /webhook to receive GitHub events.\n` +
      `GET  /health  for health checks.\n`
  );
});

// Webhook endpoint
app.post("/webhook", async (req, res) => {
  const id = req.headers["x-github-delivery"];
  const event = req.headers["x-github-event"];
  const signature = req.headers["x-hub-signature-256"];

  if (!event || !signature) {
    logger.warn("Webhook request missing required headers");
    return res.status(400).json({ error: "Missing GitHub webhook headers" });
  }

  try {
    await webhooks.verifyAndReceive({
      id,
      name: event,
      payload: req.body,
      signature,
    });

    res.status(200).json({ ok: true });
  } catch (err) {
    if (err.message?.includes("signature")) {
      logger.warn({ id, event }, "Webhook signature verification failed");
      return res.status(401).json({ error: "Signature verification failed" });
    }
    logger.error({ err, id, event }, "Webhook processing error");
    res.status(500).json({ error: "Internal processing error" });
  }
});

// 404 fallback
app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// ---------------------------------------------------------------------------
// Export for index.js to call .listen()
// ---------------------------------------------------------------------------

export default app;
