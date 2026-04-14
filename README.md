# Release Pilot

A GitHub App built in Node.js that automates release management. Push a semver tag, and Release Pilot creates a GitHub Release with an auto-generated changelog, tracks the deployment, and opens a PR to update your `CHANGELOG.md`.

---

## What It Does

```
git tag v1.2.0 && git push --tags
```

Release Pilot reacts to that tag push and:

1. **Generates a changelog** — parses commits since the last tag using [Conventional Commits](https://www.conventionalcommits.org/) format, grouping them into Features, Bug Fixes, Breaking Changes, etc.
2. **Creates a GitHub Release** — with the generated changelog as the body, properly marking pre-releases (e.g. `v1.0.0-rc.1`)
3. **Tracks the deployment** — creates a Deployment record via the GitHub Deployments API with a `success` status
4. **Opens a changelog PR** — creates a branch, prepends the new entry to `CHANGELOG.md`, and opens a pull request against your default branch

All four steps are configurable and can be individually enabled/disabled.

---

## Architecture

```
┌─────────────┐     HTTPS POST      ┌──────────────────────────────┐
│   GitHub     │ ──────────────────► │  Release Pilot (Express)     │
│   Webhooks   │    /webhook         │                              │
└─────────────┘                      │  ┌─────────────────────┐     │
                                     │  │ Signature Verify     │     │
                                     │  │ (HMAC-SHA256)        │     │
                                     │  └────────┬────────────┘     │
                                     │           │                  │
                                     │  ┌────────▼────────────┐     │
                                     │  │ Auth Module          │     │
                                     │  │ JWT → Install Token  │     │
                                     │  └────────┬────────────┘     │
                                     │           │                  │
                                     │  ┌────────▼────────────┐     │
                                     │  │ Tag Push Handler     │     │
                                     │  │  • Changelog gen     │     │
                                     │  │  • Release create    │     │
                                     │  │  • Deployment track  │     │
                                     │  │  • Changelog PR      │     │
                                     │  └─────────────────────┘     │
                                     └──────────────────────────────┘
```

### Authentication Flow

Release Pilot uses the [GitHub App authentication model](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/about-authentication-with-a-github-app):

1. **App-level JWT** (RS256, 10-minute TTL) — signed with your private key, used for app-level API calls
2. **Installation access token** (1-hour TTL) — exchanged from the JWT, scoped to the specific org/user installation, used for all repo operations

The `@octokit/auth-app` library handles JWT signing, token caching, and automatic refresh.

---

## Quick Start

### Prerequisites

- Node.js 20+ (LTS)
- A GitHub account with permission to create GitHub Apps
- A publicly reachable HTTPS endpoint (or a tunnel like Tailscale Funnel / ngrok for development)

### 1. Register the GitHub App

Go to **[github.com/settings/apps/new](https://github.com/settings/apps/new)** and configure:

| Setting | Value |
|---|---|
| **App name** | Release Pilot (or your preferred name) |
| **Homepage URL** | Your repo URL |
| **Webhook URL** | `https://your-server.com/webhook` |
| **Webhook secret** | Generate a strong random string |

**Permissions** (Repository):

| Permission | Access |
|---|---|
| Contents | Read & Write |
| Deployments | Read & Write |
| Pull Requests | Read & Write |
| Metadata | Read-only (auto-selected) |

**Subscribe to events:**

- [x] Push
- [x] Create

After creating the app:
1. Note the **App ID** from the General page
2. **Generate a private key** — download the `.pem` file
3. **Install the app** on the repositories you want to manage

### 2. Clone & Configure

```bash
git clone https://github.com/mojosailor/release-pilot.git
cd release-pilot
npm install
```

Run the interactive setup:

```bash
npm run setup
```

Or manually configure:

```bash
cp .env.example .env
# Edit .env with your App ID, webhook secret, and private key path
```

### 3. Start

```bash
# Production
npm start

# Development (auto-reload on file changes)
npm run dev
```

Verify it's running:

```bash
curl http://localhost:3000/health
# {"status":"ok","app":"release-pilot","uptime":1.234}
```

### 4. Test

Push a semver tag to any repo where the app is installed:

```bash
git tag v0.1.0
git push --tags
```

Check the repo's Releases page — you should see a new release with a generated changelog.

---

## Configuration Reference

All configuration is via environment variables (`.env` file). See [`.env.example`](.env.example) for the full list.

| Variable | Required | Default | Description |
|---|---|---|---|
| `APP_ID` | Yes | — | GitHub App numeric ID |
| `WEBHOOK_SECRET` | Yes | — | Secret for webhook signature verification |
| `PRIVATE_KEY_PATH` | No | `./private-key.pem` | Path to the `.pem` private key file |
| `PRIVATE_KEY` | No | — | Inline PEM content (or base64-encoded). Alternative to file path. |
| `SMEE_URL` | No | — | Smee.io channel URL for local dev proxy. Auto-created by `npm run setup`. |
| `PORT` | No | `3000` | Server listen port |
| `HOST` | No | `0.0.0.0` | Server bind address |
| `NODE_ENV` | No | `production` | `development` enables pretty-printed logs |
| `LOG_LEVEL` | No | `info` | `trace` / `debug` / `info` / `warn` / `error` / `fatal` |
| `TAG_PATTERN` | No | `^v\d+\.\d+\.\d+` | Regex for tags that trigger releases |
| `CREATE_CHANGELOG_PR` | No | `true` | Open a PR to update CHANGELOG.md |
| `DEFAULT_BRANCH` | No | `main` | Target branch for changelog PRs |
| `DRAFT_RELEASE` | No | `false` | Create releases as drafts |
| `MARK_PRERELEASE` | No | `true` | Mark `-alpha`, `-beta`, `-rc` tags as prereleases |
| `TRACK_DEPLOYMENTS` | No | `true` | Create GitHub Deployment records |
| `DEPLOYMENT_ENVIRONMENT` | No | `production` | Environment name for deployments |

---

## Deployment Options

### Docker Compose (recommended for most setups)

```bash
cp .env.example .env
# Edit .env with your credentials
# Place private-key.pem in the project root

docker compose up -d
docker compose logs -f
```

### Proxmox LXC + systemd (home lab)

One-command provisioning from the Proxmox host:

```bash
git clone https://github.com/mojosailor/release-pilot.git /tmp/release-pilot
bash /tmp/release-pilot/deploy/provision-lxc.sh \
  --app-id 123456 \
  --webhook-secret "your-secret" \
  --pem-file /root/release-pilot.pem
```

This creates the LXC, installs Node.js, clones the repo, writes `.env`, copies the key, enables the systemd service, and runs a health check. Run with `--help` for all options.

See the full guide: **[docs/proxmox-lxc-deployment.md](docs/proxmox-lxc-deployment.md)** for manual step-by-step, reverse proxy setup, monitoring, and troubleshooting.

### Bare Metal / VM

```bash
# Create service user
sudo useradd --system --create-home --home-dir /opt/release-pilot \
  --shell /usr/sbin/nologin release-pilot

# Deploy app
sudo -u release-pilot git clone <repo> /opt/release-pilot
cd /opt/release-pilot
sudo -u release-pilot npm ci --omit=dev

# Configure
sudo -u release-pilot cp .env.example .env
sudo -u release-pilot nano .env

# Install systemd service
sudo cp deploy/release-pilot.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now release-pilot
```

---

## Project Structure

```
release-pilot/
├── src/
│   ├── index.js              # Entrypoint — boots Express server
│   ├── config.js             # Env loader with validation
│   ├── logger.js             # Structured logging (pino)
│   ├── auth.js               # JWT + installation token auth
│   ├── server.js             # Express app (routes, middleware)
│   ├── webhook.js            # Webhook signature verify + event routing
│   ├── changelog.js          # Conventional Commits changelog generator
│   ├── changelog-pr.js       # Creates branch + commit + PR for CHANGELOG.md
│   ├── changelog.test.js     # Tests for changelog generation
│   ├── dev-proxy.js          # Smee.io dev proxy (auto-channel creation)
│   ├── index-dev.js          # Combined entrypoint (server + proxy)
│   └── handlers/
│       └── tag-push.js       # Orchestrates the full release flow
├── deploy/
│   ├── provision-lxc.sh      # One-command Proxmox LXC provisioner
│   └── release-pilot.service # systemd unit with security hardening
├── scripts/
│   └── setup.js              # Interactive setup wizard
├── docs/
│   └── proxmox-lxc-deployment.md  # Proxmox LXC deployment guide
├── .github/
│   └── workflows/
│       ├── ci.yml            # Lint + test + Docker build on PR
│       └── docker-publish.yml # Publish to GHCR on tag push
├── Dockerfile                # Multi-stage production image
├── docker-compose.yml        # One-command deployment
├── .env.example              # Annotated configuration template
├── eslint.config.js          # ESLint flat config
├── package.json
└── README.md
```

---

## Changelog Format

Release Pilot parses [Conventional Commits](https://www.conventionalcommits.org/) and groups them:

| Prefix | Category |
|---|---|
| `feat:` / `feat(scope):` | 🚀 Features |
| `fix:` | 🐛 Bug Fixes |
| `perf:` | ⚡ Performance |
| `docs:` | 📚 Documentation |
| `refactor:` | ♻️ Refactoring |
| `test:` | 🧪 Tests |
| `ci:` | ⚙️ CI/CD |
| `build:` | 📦 Build |
| `chore:` | 🔧 Chores |
| `feat!:` or `BREAKING CHANGE:` | 💥 Breaking Changes |

Non-conventional commits are grouped under "Other Changes."

---

## Development

```bash
# Install all dependencies (including dev)
npm install

# Run in dev mode with auto-reload (no webhook forwarding)
npm run dev

# Run tests
npm test

# Lint
npm run lint
```

### Local Webhook Testing with smee.io

Release Pilot includes a built-in [smee.io](https://smee.io/) dev proxy so you can receive live GitHub webhooks on your local machine — no public endpoint or tunnel required.

#### Quick Start (one command)

```bash
npm run setup          # choose option 2: "Dev proxy only"
npm run dev:proxy      # starts server + proxy together
```

That's it. The setup wizard auto-creates a smee.io channel, saves the URL to `.env`, and tells you what to paste into your GitHub App webhook URL field.

#### How It Works

```
GitHub webhook → smee.io channel → dev-proxy.js → localhost:3000/webhook
```

1. When you run `npm run dev:proxy`, Release Pilot boots the Express server and connects to your smee.io channel in the same process.
2. GitHub sends webhook payloads to the smee.io URL (which is publicly reachable).
3. The smee client receives them via SSE and forwards each one to your local `/webhook` endpoint.
4. Your local server processes them identically to production.

#### npm Scripts

| Script | What it does |
|---|---|
| `npm run dev:proxy` | Server + smee proxy in one process (auto-reload on file changes) |
| `npm run proxy` | Smee proxy only (if you want to run the server separately) |
| `npm run dev` | Server only with auto-reload (no webhook forwarding) |

#### Running Server and Proxy Separately

Useful if you want separate log streams:

```bash
# Terminal 1 — server
npm run dev

# Terminal 2 — proxy
npm run proxy
```

#### Manual Channel Management

If you prefer to manage the smee channel yourself:

```bash
# Create a channel in your browser
open https://smee.io/new

# Set it in .env
echo "SMEE_URL=https://smee.io/YOUR_CHANNEL" >> .env

# Start
npm run dev:proxy
```

#### Transitioning to Production

When you're done testing locally and ready to deploy to your LXC:

1. Update the GitHub App webhook URL from the smee channel to your production endpoint: `https://release-pilot.yourdomain.com/webhook`
2. Deploy using the [Proxmox LXC guide](docs/proxmox-lxc-deployment.md)
3. The `SMEE_URL` in `.env` is ignored in production — it's only used by `dev:proxy`

#### Tailscale Funnel Alternative

If your dev machine is on your Tailscale/Headscale network, you can skip smee entirely:

```bash
tailscale funnel 3000
npm run dev
```

This exposes `https://your-machine.your-tailnet.ts.net` directly, but requires Tailscale to be configured with funnel support.

---

## Security

- **Webhook signatures** are verified on every request using HMAC-SHA256 with constant-time comparison
- **Installation tokens** are scoped to the specific org/user and expire after 1 hour
- **Private keys** are never logged or exposed — loaded once at startup
- **systemd unit** includes comprehensive security hardening (ProtectSystem, NoNewPrivileges, CapabilityBoundingSet, etc.)
- **Docker image** runs as a non-root user

---

## License

MIT
