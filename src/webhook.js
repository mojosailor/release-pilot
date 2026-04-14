/**
 * Release Pilot — Webhook signature verification & event routing
 *
 * Validates every incoming webhook with HMAC-SHA256 (constant-time comparison)
 * using @octokit/webhooks, then routes events to handlers.
 */

import { Webhooks } from "@octokit/webhooks";
import config from "./config.js";
import logger from "./logger.js";
import { handleTagPush } from "./handlers/tag-push.js";

// ---------------------------------------------------------------------------
// Initialize the webhook verifier / router
// ---------------------------------------------------------------------------

const webhooks = new Webhooks({ secret: config.webhookSecret });

// ---------------------------------------------------------------------------
// Register event handlers
// ---------------------------------------------------------------------------

// "push" events where a tag ref was pushed
webhooks.on("push", async ({ payload }) => {
  // Only process tag pushes (refs/tags/*)
  if (!payload.ref.startsWith("refs/tags/")) {
    logger.debug({ ref: payload.ref }, "Ignoring non-tag push");
    return;
  }

  const tag = payload.ref.replace("refs/tags/", "");

  // Check tag pattern filter
  if (!config.tagPattern.test(tag)) {
    logger.info({ tag }, "Tag does not match TAG_PATTERN — skipping");
    return;
  }

  logger.info(
    {
      tag,
      repo: payload.repository.full_name,
      pusher: payload.pusher?.name,
    },
    "Tag push detected — starting release flow"
  );

  await handleTagPush({ payload, tag });
});

// "create" events (alternative for repos that emit create instead of push for tags)
webhooks.on("create", async ({ payload }) => {
  if (payload.ref_type !== "tag") return;

  const tag = payload.ref;
  if (!config.tagPattern.test(tag)) {
    logger.info({ tag }, "Created tag does not match TAG_PATTERN — skipping");
    return;
  }

  logger.info(
    { tag, repo: payload.repository.full_name },
    "Tag create event — starting release flow"
  );

  await handleTagPush({ payload, tag });
});

// Catch-all for unhandled events (useful for debugging)
webhooks.onAny(({ name }) => {
  logger.debug({ event: name }, "Received webhook event");
});

// Error handler
webhooks.onError((error) => {
  logger.error({ err: error }, "Webhook handler error");
});

export default webhooks;
