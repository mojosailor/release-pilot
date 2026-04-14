/**
 * Release Pilot — Configuration loader
 *
 * Reads .env, validates required fields, and exports a frozen config object.
 * Fails fast on missing credentials so you don't get cryptic errors at runtime.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";

loadDotenv();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function required(key) {
  const val = process.env[key];
  if (!val) {
    throw new Error(`Missing required env var: ${key}  — see .env.example`);
  }
  return val;
}

function optional(key, fallback) {
  return process.env[key] ?? fallback;
}

function bool(key, fallback) {
  const raw = process.env[key];
  if (raw === undefined) return fallback;
  return raw === "true" || raw === "1";
}

// ---------------------------------------------------------------------------
// Load private key — supports file path or inline PEM
// ---------------------------------------------------------------------------

function loadPrivateKey() {
  const keyPath = optional("PRIVATE_KEY_PATH", "./private-key.pem");
  const inlineKey = process.env.PRIVATE_KEY;

  if (inlineKey) {
    // Support base64-encoded keys (common in CI)
    if (!inlineKey.includes("BEGIN")) {
      return Buffer.from(inlineKey, "base64").toString("utf8");
    }
    return inlineKey;
  }

  try {
    return readFileSync(resolve(keyPath), "utf8");
  } catch (err) {
    throw new Error(
      `Cannot read private key from ${keyPath}: ${err.message}\n` +
        "Set PRIVATE_KEY_PATH to the .pem file or PRIVATE_KEY to the PEM contents."
    );
  }
}

// ---------------------------------------------------------------------------
// Exported config
// ---------------------------------------------------------------------------

const config = Object.freeze({
  // GitHub App credentials
  appId: required("APP_ID"),
  privateKey: loadPrivateKey(),
  webhookSecret: required("WEBHOOK_SECRET"),

  // Server
  port: parseInt(optional("PORT", "3000"), 10),
  host: optional("HOST", "0.0.0.0"),
  nodeEnv: optional("NODE_ENV", "production"),
  logLevel: optional("LOG_LEVEL", "info"),

  // Release behavior
  tagPattern: new RegExp(optional("TAG_PATTERN", "^v\\d+\\.\\d+\\.\\d+")),
  createChangelogPr: bool("CREATE_CHANGELOG_PR", true),
  defaultBranch: optional("DEFAULT_BRANCH", "main"),
  draftRelease: bool("DRAFT_RELEASE", false),
  markPrerelease: bool("MARK_PRERELEASE", true),

  // Deployment tracking
  trackDeployments: bool("TRACK_DEPLOYMENTS", true),
  deploymentEnvironment: optional("DEPLOYMENT_ENVIRONMENT", "production"),
});

export default config;
