/**
 * Release Pilot — Smee.io Dev Proxy
 *
 * Connects to a smee.io channel and forwards webhook events to your local
 * Release Pilot server. Supports two modes:
 *
 *   1. Standalone:  node src/dev-proxy.js
 *      Connects the proxy only — assumes the server is already running.
 *
 *   2. Combined:    npm run dev:proxy
 *      Starts the server AND the proxy together (see index-dev.js).
 *
 * Channel URL is read from SMEE_URL in .env. If not set, the proxy
 * auto-creates a new channel and saves the URL to .env for reuse.
 *
 * Flow:
 *   GitHub App webhook URL → smee.io channel → this proxy → localhost:3000/webhook
 */

import SmeeClient from "smee-client";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";

loadDotenv();

const ENV_PATH = resolve(process.cwd(), ".env");
const DEFAULT_TARGET = `http://localhost:${process.env.PORT || 3000}/webhook`;

// ---------------------------------------------------------------------------
// Resolve or create smee channel
// ---------------------------------------------------------------------------

async function resolveSmeeUrl() {
  // 1. Check env var
  if (process.env.SMEE_URL) {
    return process.env.SMEE_URL;
  }

  // 2. Auto-create a new channel via smee.io API
  console.log("\n  No SMEE_URL found — creating a new smee.io channel...\n");

  const res = await fetch("https://smee.io/new", {
    method: "HEAD",
    redirect: "manual",
  });

  const channelUrl = res.headers.get("location");
  if (!channelUrl) {
    throw new Error(
      "Failed to create smee.io channel. Visit https://smee.io/new manually " +
        "and set SMEE_URL in your .env file."
    );
  }

  // 3. Persist to .env so it's reused across restarts
  persistSmeeUrl(channelUrl);

  return channelUrl;
}

function persistSmeeUrl(url) {
  try {
    if (existsSync(ENV_PATH)) {
      let envContent = readFileSync(ENV_PATH, "utf8");

      if (envContent.includes("SMEE_URL=")) {
        // Replace existing (possibly empty) value
        envContent = envContent.replace(/^SMEE_URL=.*$/m, `SMEE_URL=${url}`);
      } else {
        // Append with a section comment
        envContent +=
          "\n# --- Dev Proxy (smee.io) ---\n" +
          `SMEE_URL=${url}\n`;
      }

      writeFileSync(ENV_PATH, envContent);
    } else {
      writeFileSync(ENV_PATH, `SMEE_URL=${url}\n`);
    }

    console.log(`  Saved SMEE_URL to .env for reuse.\n`);
  } catch (err) {
    // Non-fatal — just print the URL for manual use
    console.warn(`  Could not write to .env: ${err.message}`);
    console.warn(`  Set manually: SMEE_URL=${url}\n`);
  }
}

// ---------------------------------------------------------------------------
// Start the proxy
// ---------------------------------------------------------------------------

export async function startProxy(targetUrl) {
  const smeeUrl = await resolveSmeeUrl();
  const target = targetUrl || DEFAULT_TARGET;

  console.log("  ┌──────────────────────────────────────────────────┐");
  console.log("  │         Release Pilot — Dev Proxy (smee.io)      │");
  console.log("  └──────────────────────────────────────────────────┘");
  console.log("");
  console.log(`  Smee channel : ${smeeUrl}`);
  console.log(`  Forwarding to: ${target}`);
  console.log("");
  console.log("  ► Set your GitHub App webhook URL to the smee channel above.");
  console.log("  ► Push a tag to any installed repo to test the flow.");
  console.log("  ► Press Ctrl+C to stop.\n");

  const smee = new SmeeClient({
    source: smeeUrl,
    target,
    logger: {
      info: (msg) => console.log(`  [smee] ${msg}`),
      error: (msg) => console.error(`  [smee:error] ${msg}`),
    },
  });

  const events = smee.start();

  // Graceful shutdown
  for (const signal of ["SIGTERM", "SIGINT"]) {
    process.on(signal, () => {
      console.log(`\n  [smee] Received ${signal} — disconnecting proxy.`);
      events.close();
      process.exit(0);
    });
  }

  return { smeeUrl, events };
}

// ---------------------------------------------------------------------------
// Run standalone if executed directly: node src/dev-proxy.js
// ---------------------------------------------------------------------------

const isMain =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("dev-proxy.js");

if (isMain) {
  startProxy().catch((err) => {
    console.error(`\n  Failed to start dev proxy: ${err.message}\n`);
    process.exit(1);
  });
}
