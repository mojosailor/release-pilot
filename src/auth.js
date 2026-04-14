/**
 * Release Pilot — GitHub App Authentication
 *
 * Handles the two-step auth flow:
 *   1. App-level JWT (RS256, 10-min TTL) — used to list installations
 *   2. Installation access token (1-hr TTL) — used for repo operations
 *
 * Uses @octokit/auth-app which manages JWT signing, token caching, and
 * automatic refresh internally. We wrap it here so the rest of the app
 * just calls `getInstallationOctokit(installationId)`.
 */

import { createAppAuth } from "@octokit/auth-app";
import { Octokit } from "@octokit/rest";
import config from "./config.js";
import logger from "./logger.js";

// ---------------------------------------------------------------------------
// App-level Octokit (authenticated as the GitHub App via JWT)
// ---------------------------------------------------------------------------

const appOctokit = new Octokit({
  authStrategy: createAppAuth,
  auth: {
    appId: config.appId,
    privateKey: config.privateKey,
  },
});

/**
 * Return an Octokit instance authenticated as a specific installation.
 *
 * @param {number} installationId — The installation ID from the webhook payload
 * @returns {Promise<Octokit>} — Authenticated Octokit scoped to the installation
 */
export async function getInstallationOctokit(installationId) {
  logger.debug({ installationId }, "Requesting installation access token");

  const installationOctokit = new Octokit({
    authStrategy: createAppAuth,
    auth: {
      appId: config.appId,
      privateKey: config.privateKey,
      installationId,
    },
  });

  // Warm up the token so any auth errors surface immediately
  const { token } = await installationOctokit.auth({
    type: "installation",
    installationId,
  });

  logger.debug(
    { installationId, tokenPrefix: token.slice(0, 8) + "..." },
    "Installation token acquired"
  );

  return installationOctokit;
}

/**
 * Return the app-level Octokit (JWT auth).
 * Useful for endpoints like GET /app/installations.
 */
export function getAppOctokit() {
  return appOctokit;
}

export default { getInstallationOctokit, getAppOctokit };
