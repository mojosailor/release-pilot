#!/usr/bin/env node

/**
 * Release Pilot — Interactive Setup Wizard
 *
 * Two flows:
 *   1. Full setup   — registers credentials, writes .env, offers dev-proxy mode
 *   2. Dev proxy    — quick-path to get a smee.io channel and start testing locally
 *
 * Run with: npm run setup
 */

import { createInterface } from "node:readline";
import { readFileSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { resolve } from "node:path";

const rl = createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((r) => rl.question(q, r));

const ENV_PATH = resolve(".env");
const EXAMPLE_PATH = resolve(".env.example");

// ---------------------------------------------------------------------------
// Banner
// ---------------------------------------------------------------------------

function banner() {
  console.log("");
  console.log("  ╔══════════════════════════════════════════════════╗");
  console.log("  ║        Release Pilot — Interactive Setup         ║");
  console.log("  ╚══════════════════════════════════════════════════╝");
  console.log("");
}

// ---------------------------------------------------------------------------
// Main menu
// ---------------------------------------------------------------------------

async function main() {
  banner();

  console.log("  Choose a setup mode:\n");
  console.log("    1) Full setup     — Configure credentials + .env from scratch");
  console.log("    2) Dev proxy only — Set up smee.io channel for local webhook testing");
  console.log("    3) Exit\n");

  const choice = await ask("  Enter choice [1/2/3]: ");

  switch (choice.trim()) {
    case "1":
      await fullSetup();
      break;
    case "2":
      await devProxySetup();
      break;
    default:
      console.log("  Exiting.");
      rl.close();
      return;
  }

  rl.close();
}

// ---------------------------------------------------------------------------
// Flow 1: Full Setup
// ---------------------------------------------------------------------------

async function fullSetup() {
  console.log("");

  // Check existing .env
  if (existsSync(ENV_PATH)) {
    const overwrite = await ask("  .env already exists. Overwrite? (y/N): ");
    if (overwrite.toLowerCase() !== "y") {
      console.log("  Keeping existing .env.\n");
      const addProxy = await ask(
        "  Would you like to add a smee.io dev proxy channel? (Y/n): "
      );
      if (addProxy.toLowerCase() !== "n") {
        await devProxySetup();
      }
      return;
    }
  }

  console.log("  ── Step 1: Register your GitHub App ──────────────────\n");
  console.log("  Go to: https://github.com/settings/apps/new\n");
  console.log("  Configure these settings:\n");
  console.log("    Webhook URL     → https://your-server.com/webhook");
  console.log("                      (or a smee.io URL for local dev)\n");
  console.log("    Permissions (Repository):");
  console.log("      Contents      → Read & Write");
  console.log("      Deployments   → Read & Write");
  console.log("      Pull Requests → Read & Write");
  console.log("      Metadata      → Read-only (auto-selected)\n");
  console.log("    Subscribe to events:");
  console.log("      [x] Push");
  console.log("      [x] Create\n");
  console.log("  After creating, download the private key (.pem) and");
  console.log("  note the App ID.\n");

  const ready = await ask("  Press Enter when ready (or 'q' to quit)... ");
  if (ready.toLowerCase() === "q") return;

  // Gather credentials
  console.log("\n  ── Step 2: Credentials ───────────────────────────────\n");

  const appId = await ask("  GitHub App ID: ");
  const webhookSecret = await ask("  Webhook Secret: ");
  const keyPath = await ask(
    "  Path to private key .pem file [./private-key.pem]: "
  );

  // Optional settings
  console.log("\n  ── Step 3: Options (Enter to accept defaults) ────────\n");

  const port = await ask("  Server port [3000]: ");
  const defaultBranch = await ask("  Default branch [main]: ");
  const createPr = await ask("  Create changelog PRs? (Y/n): ");
  const trackDeploy = await ask("  Track deployments? (Y/n): ");

  // Dev proxy
  console.log("\n  ── Step 4: Local Development ─────────────────────────\n");
  console.log("  A smee.io dev proxy lets you receive GitHub webhooks");
  console.log("  on your local machine without exposing a public endpoint.\n");

  const wantProxy = await ask(
    "  Set up smee.io dev proxy for local testing? (Y/n): "
  );

  let smeeUrl = "";
  if (wantProxy.toLowerCase() !== "n") {
    smeeUrl = await createOrGetSmeeChannel();
  }

  // Build .env
  let envContent = readFileSync(EXAMPLE_PATH, "utf8");

  const replacements = {
    "APP_ID=": `APP_ID=${appId.trim()}`,
    "WEBHOOK_SECRET=": `WEBHOOK_SECRET=${webhookSecret.trim()}`,
    "PRIVATE_KEY_PATH=./private-key.pem": `PRIVATE_KEY_PATH=${keyPath.trim() || "./private-key.pem"}`,
    "PORT=3000": `PORT=${port.trim() || "3000"}`,
    "DEFAULT_BRANCH=main": `DEFAULT_BRANCH=${defaultBranch.trim() || "main"}`,
    "CREATE_CHANGELOG_PR=true": `CREATE_CHANGELOG_PR=${createPr.toLowerCase() === "n" ? "false" : "true"}`,
    "TRACK_DEPLOYMENTS=true": `TRACK_DEPLOYMENTS=${trackDeploy.toLowerCase() === "n" ? "false" : "true"}`,
    "SMEE_URL=": `SMEE_URL=${smeeUrl}`,
  };

  for (const [search, replace] of Object.entries(replacements)) {
    envContent = envContent.replace(search, replace);
  }

  writeFileSync(ENV_PATH, envContent);
  console.log(`\n  .env written to ${ENV_PATH}`);

  // Copy private key if provided
  const resolvedKey = resolve(keyPath.trim() || "./private-key.pem");
  if (
    keyPath.trim() &&
    !existsSync(resolve("./private-key.pem")) &&
    existsSync(resolvedKey)
  ) {
    copyFileSync(resolvedKey, resolve("./private-key.pem"));
    console.log("  Private key copied to ./private-key.pem");
  }

  // Next steps
  printNextSteps(smeeUrl);
}

// ---------------------------------------------------------------------------
// Flow 2: Dev Proxy Only
// ---------------------------------------------------------------------------

async function devProxySetup() {
  console.log("\n  ── Smee.io Dev Proxy Setup ───────────────────────────\n");

  // Check if SMEE_URL already exists in .env
  let existingUrl = "";
  if (existsSync(ENV_PATH)) {
    const envContent = readFileSync(ENV_PATH, "utf8");
    const match = envContent.match(/^SMEE_URL=(.+)$/m);
    if (match?.[1]) {
      existingUrl = match[1].trim();
    }
  }

  if (existingUrl) {
    console.log(`  Existing smee channel found: ${existingUrl}\n`);
    const keep = await ask("  Keep this channel? (Y/n): ");
    if (keep.toLowerCase() !== "n") {
      printProxyInstructions(existingUrl);
      return;
    }
  }

  const smeeUrl = await createOrGetSmeeChannel();

  // Persist to .env
  if (existsSync(ENV_PATH)) {
    let envContent = readFileSync(ENV_PATH, "utf8");
    if (envContent.includes("SMEE_URL=")) {
      envContent = envContent.replace(/^SMEE_URL=.*$/m, `SMEE_URL=${smeeUrl}`);
    } else {
      envContent +=
        "\n# --- Dev Proxy (smee.io) ---\n" +
        `SMEE_URL=${smeeUrl}\n`;
    }
    writeFileSync(ENV_PATH, envContent);
  } else {
    // Minimal .env with just the smee URL — they'll fill in the rest
    console.log(
      "\n  No .env found. Creating minimal .env with smee URL."
    );
    console.log("  Run `npm run setup` (option 1) for full configuration.\n");
    writeFileSync(ENV_PATH, `SMEE_URL=${smeeUrl}\n`);
  }

  console.log(`  Saved SMEE_URL to .env\n`);
  printProxyInstructions(smeeUrl);
}

// ---------------------------------------------------------------------------
// Smee channel creation
// ---------------------------------------------------------------------------

async function createOrGetSmeeChannel() {
  const existing = await ask(
    "  Paste an existing smee.io URL (or Enter to create a new one): "
  );

  if (existing.trim()) {
    if (!existing.trim().startsWith("https://smee.io/")) {
      console.log("  Warning: URL doesn't look like a smee.io channel.");
      console.log("  Using it anyway — make sure it's correct.\n");
    }
    return existing.trim();
  }

  console.log("\n  Creating a new smee.io channel...");

  try {
    const res = await fetch("https://smee.io/new", {
      method: "HEAD",
      redirect: "manual",
    });

    const channelUrl = res.headers.get("location");
    if (!channelUrl) {
      throw new Error("No redirect from smee.io");
    }

    console.log(`  Channel created: ${channelUrl}\n`);
    return channelUrl;
  } catch (err) {
    console.error(`\n  Auto-creation failed: ${err.message}`);
    console.log("  Visit https://smee.io/new in your browser to create one.");
    const manual = await ask("  Paste the URL here: ");
    return manual.trim();
  }
}

// ---------------------------------------------------------------------------
// Output helpers
// ---------------------------------------------------------------------------

function printProxyInstructions(smeeUrl) {
  console.log("  ── How to use the dev proxy ──────────────────────────\n");
  console.log("  1. Set your GitHub App webhook URL to:");
  console.log(`     ${smeeUrl}\n`);
  console.log("  2. Start the server + proxy together:");
  console.log("     npm run dev:proxy\n");
  console.log("  3. Or run them separately:");
  console.log("     Terminal 1:  npm run dev");
  console.log("     Terminal 2:  npm run proxy\n");
  console.log("  4. Push a tag to test:");
  console.log("     git tag v0.0.1-test && git push --tags\n");
  console.log("  5. Watch the webhook arrive in your terminal.\n");
  console.log("  When you're ready to deploy to your LXC, update the");
  console.log("  GitHub App webhook URL to your production endpoint");
  console.log("  and run `npm start` instead.\n");
}

function printNextSteps(smeeUrl) {
  console.log("\n  ── Next Steps ────────────────────────────────────────\n");
  console.log("  1. Place your private key at the configured path");

  if (smeeUrl) {
    console.log("  2. Set your GitHub App webhook URL to:");
    console.log(`     ${smeeUrl}`);
    console.log("  3. Start the dev server with proxy:");
    console.log("     npm run dev:proxy");
    console.log("  4. Push a test tag:");
    console.log("     git tag v0.0.1-test && git push --tags");
    console.log("  5. When ready for production, update the webhook URL");
    console.log("     to your LXC endpoint and deploy with `npm start`");
  } else {
    console.log("  2. Configure your GitHub App webhook URL");
    console.log("  3. Start the server: npm start");
    console.log("  4. Push a tag:  git tag v1.0.0 && git push --tags");
  }

  console.log("");
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

main().catch((err) => {
  console.error(`\n  Setup failed: ${err.message}\n`);
  rl.close();
  process.exit(1);
});
