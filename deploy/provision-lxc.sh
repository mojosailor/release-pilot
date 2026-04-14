#!/usr/bin/env bash
# =============================================================================
# Release Pilot — One-Command Proxmox LXC Provisioner
# =============================================================================
#
# Run this ON YOUR PROXMOX HOST (not inside the container). It will:
#
#   1. Create an unprivileged Ubuntu 24.04 LXC container
#   2. Install Node.js 20 LTS and git inside the container
#   3. Create a dedicated release-pilot service user
#   4. Clone mojosailor/release-pilot from GitHub
#   5. Install production Node.js dependencies
#   6. Write a .env file from the values you provide
#   7. Copy the systemd unit and enable the service on boot
#   8. (Optionally) push a private key .pem into the container
#   9. Start the service and verify the health endpoint
#
# Usage:
#   bash deploy/provision-lxc.sh
#   bash deploy/provision-lxc.sh --ctid 210 --app-id 123456
#   bash deploy/provision-lxc.sh --help
#
# Prerequisites:
#   - Proxmox VE 8.x host
#   - Ubuntu 24.04 CT template downloaded (pveam update && pveam download ...)
#   - Your GitHub App credentials (App ID, webhook secret)
#   - Private key .pem file accessible from the Proxmox host
#
# =============================================================================

set -euo pipefail

# ---------------------------------------------------------------------------
# Defaults — override via flags or environment
# ---------------------------------------------------------------------------

CTID="${CTID:-210}"
HOSTNAME="${CT_HOSTNAME:-release-pilot}"
MEMORY="${CT_MEMORY:-512}"
CORES="${CT_CORES:-1}"
SWAP="${CT_SWAP:-256}"
DISK_SIZE="${CT_DISK:-4}"
STORAGE="${CT_STORAGE:-local-lvm}"
BRIDGE="${CT_BRIDGE:-vmbr0}"
NET_CONFIG="${CT_NET:-ip=dhcp}"
TEMPLATE="${CT_TEMPLATE:-}"
REPO_URL="${REPO_URL:-https://github.com/mojosailor/release-pilot.git}"
INSTALL_DIR="/opt/release-pilot"
SERVICE_USER="release-pilot"

# GitHub App credentials (can be passed via flags or env)
APP_ID="${APP_ID:-}"
WEBHOOK_SECRET="${WEBHOOK_SECRET:-}"
PEM_FILE="${PEM_FILE:-}"
PORT="${RP_PORT:-3000}"
DEFAULT_BRANCH="${DEFAULT_BRANCH:-main}"
LOG_LEVEL="${LOG_LEVEL:-info}"

# Feature flags
CREATE_CHANGELOG_PR="${CREATE_CHANGELOG_PR:-true}"
TRACK_DEPLOYMENTS="${TRACK_DEPLOYMENTS:-true}"

# ---------------------------------------------------------------------------
# Colors & helpers
# ---------------------------------------------------------------------------

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
CYAN='\033[0;36m'
BOLD='\033[1m'
NC='\033[0m'

info()  { echo -e "  ${CYAN}▸${NC} $*"; }
ok()    { echo -e "  ${GREEN}✓${NC} $*"; }
warn()  { echo -e "  ${YELLOW}⚠${NC} $*"; }
fail()  { echo -e "  ${RED}✗${NC} $*" >&2; exit 1; }
step()  { echo -e "\n${BOLD}── $* ──${NC}"; }

usage() {
  cat <<EOF

  ${BOLD}Release Pilot — LXC Provisioner${NC}

  Usage: bash deploy/provision-lxc.sh [OPTIONS]

  ${BOLD}Container Options:${NC}
    --ctid NUM          Container ID                (default: 210)
    --hostname NAME     Container hostname          (default: release-pilot)
    --memory MB         RAM in megabytes            (default: 512)
    --cores NUM         CPU cores                   (default: 1)
    --disk GB           Root disk in gigabytes      (default: 4)
    --storage NAME      Proxmox storage pool        (default: local-lvm)
    --bridge NAME       Network bridge              (default: vmbr0)
    --net CONFIG        Network config              (default: ip=dhcp)
    --template PATH     CT template path            (auto-detected if omitted)

  ${BOLD}App Configuration:${NC}
    --app-id NUM        GitHub App ID               (prompted if omitted)
    --webhook-secret S  Webhook secret              (prompted if omitted)
    --pem-file PATH     Path to private key .pem    (prompted if omitted)
    --port NUM          Server listen port          (default: 3000)
    --branch NAME       Default branch for PRs      (default: main)
    --log-level LEVEL   Log level                   (default: info)

  ${BOLD}Feature Flags:${NC}
    --no-changelog-pr   Disable changelog PR creation
    --no-deployments    Disable deployment tracking

  ${BOLD}Other:${NC}
    --repo-url URL      Git repo to clone           (default: mojosailor/release-pilot)
    --help              Show this help

  ${BOLD}Environment Variables:${NC}
    All flags can also be set via environment variables:
    CTID, CT_HOSTNAME, CT_MEMORY, CT_CORES, CT_DISK, CT_STORAGE,
    CT_BRIDGE, CT_NET, CT_TEMPLATE, APP_ID, WEBHOOK_SECRET,
    PEM_FILE, RP_PORT, DEFAULT_BRANCH, LOG_LEVEL, REPO_URL

  ${BOLD}Examples:${NC}
    # Interactive — prompts for credentials
    bash deploy/provision-lxc.sh

    # Non-interactive — all values provided
    bash deploy/provision-lxc.sh \\
      --ctid 210 \\
      --app-id 123456 \\
      --webhook-secret "my-secret" \\
      --pem-file /root/release-pilot.pem

    # Custom container sizing
    bash deploy/provision-lxc.sh --memory 1024 --cores 2 --disk 8

EOF
  exit 0
}

# ---------------------------------------------------------------------------
# Argument parsing
# ---------------------------------------------------------------------------

while [[ $# -gt 0 ]]; do
  case "$1" in
    --ctid)             CTID="$2";              shift 2 ;;
    --hostname)         HOSTNAME="$2";          shift 2 ;;
    --memory)           MEMORY="$2";            shift 2 ;;
    --cores)            CORES="$2";             shift 2 ;;
    --disk)             DISK_SIZE="$2";         shift 2 ;;
    --storage)          STORAGE="$2";           shift 2 ;;
    --bridge)           BRIDGE="$2";            shift 2 ;;
    --net)              NET_CONFIG="$2";        shift 2 ;;
    --template)         TEMPLATE="$2";          shift 2 ;;
    --app-id)           APP_ID="$2";            shift 2 ;;
    --webhook-secret)   WEBHOOK_SECRET="$2";    shift 2 ;;
    --pem-file)         PEM_FILE="$2";          shift 2 ;;
    --port)             PORT="$2";              shift 2 ;;
    --branch)           DEFAULT_BRANCH="$2";    shift 2 ;;
    --log-level)        LOG_LEVEL="$2";         shift 2 ;;
    --no-changelog-pr)  CREATE_CHANGELOG_PR="false"; shift ;;
    --no-deployments)   TRACK_DEPLOYMENTS="false";   shift ;;
    --repo-url)         REPO_URL="$2";          shift 2 ;;
    --help|-h)          usage ;;
    *)                  fail "Unknown option: $1  (use --help for usage)" ;;
  esac
done

# ---------------------------------------------------------------------------
# Pre-flight checks
# ---------------------------------------------------------------------------

step "Pre-flight checks"

# Must be running on a Proxmox host
command -v pct >/dev/null 2>&1 || fail "pct not found — run this script on a Proxmox VE host"
command -v pvesh >/dev/null 2>&1 || fail "pvesh not found — run this script on a Proxmox VE host"

# Container ID must not already exist
if pct status "$CTID" >/dev/null 2>&1; then
  fail "Container $CTID already exists. Choose a different --ctid or remove it with: pct destroy $CTID --purge"
fi

ok "Running on Proxmox host"
ok "Container ID $CTID is available"

# ---------------------------------------------------------------------------
# Auto-detect CT template
# ---------------------------------------------------------------------------

if [[ -z "$TEMPLATE" ]]; then
  info "Searching for Ubuntu 24.04 CT template..."
  TEMPLATE=$(pveam list local 2>/dev/null | grep -i "ubuntu-24.04" | head -1 | awk '{print $1}' || true)

  if [[ -z "$TEMPLATE" ]]; then
    info "Template not found locally. Downloading..."
    pveam update >/dev/null 2>&1
    AVAILABLE=$(pveam available --section system 2>/dev/null | grep -i "ubuntu-24.04" | head -1 | awk '{print $2}' || true)

    if [[ -z "$AVAILABLE" ]]; then
      fail "No Ubuntu 24.04 template available. Download one manually:\n  pveam download local ubuntu-24.04-standard_24.04-2_amd64.tar.zst"
    fi

    pveam download local "$AVAILABLE"
    TEMPLATE="local:vztmpl/${AVAILABLE}"
  fi
fi

ok "Template: $TEMPLATE"

# ---------------------------------------------------------------------------
# Prompt for missing credentials (interactive mode)
# ---------------------------------------------------------------------------

step "App credentials"

if [[ -z "$APP_ID" ]]; then
  read -rp "  GitHub App ID: " APP_ID
  [[ -n "$APP_ID" ]] || fail "App ID is required"
fi

if [[ -z "$WEBHOOK_SECRET" ]]; then
  read -rsp "  Webhook Secret: " WEBHOOK_SECRET
  echo
  [[ -n "$WEBHOOK_SECRET" ]] || fail "Webhook secret is required"
fi

if [[ -z "$PEM_FILE" ]]; then
  read -rp "  Path to private key .pem file: " PEM_FILE
fi

if [[ -n "$PEM_FILE" ]] && [[ ! -f "$PEM_FILE" ]]; then
  fail "Private key file not found: $PEM_FILE"
fi

ok "App ID: $APP_ID"
ok "Webhook secret: (set)"
[[ -n "$PEM_FILE" ]] && ok "Private key: $PEM_FILE" || warn "No private key — you'll need to copy it manually later"

# ---------------------------------------------------------------------------
# Summary & confirmation
# ---------------------------------------------------------------------------

step "Provisioning plan"

cat <<EOF
  Container ID   : $CTID
  Hostname       : $HOSTNAME
  Memory         : ${MEMORY} MB
  Cores          : $CORES
  Disk           : ${DISK_SIZE} GB on $STORAGE
  Network        : $BRIDGE ($NET_CONFIG)
  Template       : $TEMPLATE
  App ID         : $APP_ID
  Port           : $PORT
  Changelog PRs  : $CREATE_CHANGELOG_PR
  Deployments    : $TRACK_DEPLOYMENTS
  Repo           : $REPO_URL
EOF

echo ""
read -rp "  Proceed? (Y/n): " CONFIRM
[[ "${CONFIRM:-y}" =~ ^[Yy]?$ ]] || { echo "  Aborted."; exit 0; }

# ---------------------------------------------------------------------------
# Phase 1: Create the LXC container
# ---------------------------------------------------------------------------

step "Phase 1: Creating LXC container $CTID"

pct create "$CTID" "$TEMPLATE" \
  --hostname "$HOSTNAME" \
  --memory "$MEMORY" \
  --cores "$CORES" \
  --swap "$SWAP" \
  --rootfs "${STORAGE}:${DISK_SIZE}" \
  --net0 "name=eth0,bridge=${BRIDGE},${NET_CONFIG}" \
  --unprivileged 1 \
  --features nesting=1 \
  --onboot 1

ok "Container $CTID created"

# Start the container
pct start "$CTID"
info "Waiting for container to boot..."
sleep 5

# Wait for networking (up to 30 seconds)
for i in $(seq 1 15); do
  if pct exec "$CTID" -- ping -c1 -W2 github.com >/dev/null 2>&1; then
    break
  fi
  [[ $i -eq 15 ]] && fail "Container has no network connectivity after 30s"
  sleep 2
done

ok "Container $CTID is running with network access"

# ---------------------------------------------------------------------------
# Phase 2: Install Node.js and git
# ---------------------------------------------------------------------------

step "Phase 2: Installing Node.js 20 LTS and git"

pct exec "$CTID" -- bash -c '
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  apt-get upgrade -y -qq
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y -qq nodejs git
'

NODE_VER=$(pct exec "$CTID" -- node --version)
ok "Node.js $NODE_VER installed"

# ---------------------------------------------------------------------------
# Phase 3: Create service user and clone the repo
# ---------------------------------------------------------------------------

step "Phase 3: Setting up application"

pct exec "$CTID" -- bash -c "
  useradd --system --create-home --home-dir ${INSTALL_DIR} \
    --shell /usr/sbin/nologin ${SERVICE_USER}

  cd /opt
  git clone ${REPO_URL} release-pilot
  chown -R ${SERVICE_USER}:${SERVICE_USER} ${INSTALL_DIR}

  sudo -u ${SERVICE_USER} bash -c 'cd ${INSTALL_DIR} && npm ci --omit=dev --loglevel=warn'
"

ok "Repository cloned and dependencies installed"

# ---------------------------------------------------------------------------
# Phase 4: Write .env configuration
# ---------------------------------------------------------------------------

step "Phase 4: Writing environment configuration"

ENV_CONTENT="# Generated by provision-lxc.sh on $(date -Iseconds)
APP_ID=${APP_ID}
WEBHOOK_SECRET=${WEBHOOK_SECRET}
PRIVATE_KEY_PATH=${INSTALL_DIR}/private-key.pem
PORT=${PORT}
HOST=0.0.0.0
NODE_ENV=production
LOG_LEVEL=${LOG_LEVEL}
TAG_PATTERN=^v\d+\.\d+\.\d+
CREATE_CHANGELOG_PR=${CREATE_CHANGELOG_PR}
DEFAULT_BRANCH=${DEFAULT_BRANCH}
DRAFT_RELEASE=false
MARK_PRERELEASE=true
TRACK_DEPLOYMENTS=${TRACK_DEPLOYMENTS}
DEPLOYMENT_ENVIRONMENT=production
"

# Write .env via stdin to avoid shell escaping issues with special characters
echo "$ENV_CONTENT" | pct exec "$CTID" -- bash -c "
  cat > ${INSTALL_DIR}/.env
  chown ${SERVICE_USER}:${SERVICE_USER} ${INSTALL_DIR}/.env
  chmod 600 ${INSTALL_DIR}/.env
"

ok ".env written and locked down (600)"

# ---------------------------------------------------------------------------
# Phase 5: Copy private key (if provided)
# ---------------------------------------------------------------------------

step "Phase 5: Private key"

if [[ -n "$PEM_FILE" ]]; then
  pct push "$CTID" "$PEM_FILE" "${INSTALL_DIR}/private-key.pem"
  pct exec "$CTID" -- bash -c "
    chown ${SERVICE_USER}:${SERVICE_USER} ${INSTALL_DIR}/private-key.pem
    chmod 600 ${INSTALL_DIR}/private-key.pem
  "
  ok "Private key installed at ${INSTALL_DIR}/private-key.pem (600)"
else
  warn "No private key provided. Copy it manually:"
  warn "  pct push $CTID /path/to/your.pem ${INSTALL_DIR}/private-key.pem"
  warn "Then inside the container:"
  warn "  chown ${SERVICE_USER}:${SERVICE_USER} ${INSTALL_DIR}/private-key.pem"
  warn "  chmod 600 ${INSTALL_DIR}/private-key.pem"
fi

# ---------------------------------------------------------------------------
# Phase 6: Install and enable systemd service
# ---------------------------------------------------------------------------

step "Phase 6: Installing systemd service"

pct exec "$CTID" -- bash -c "
  cp ${INSTALL_DIR}/deploy/release-pilot.service /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable release-pilot
"

ok "Service installed and enabled on boot"

# Only start if we have a private key
if [[ -n "$PEM_FILE" ]]; then
  pct exec "$CTID" -- systemctl start release-pilot
  info "Waiting for service to start..."
  sleep 3

  # Health check
  HEALTH=$(pct exec "$CTID" -- curl -sf http://localhost:${PORT}/health 2>/dev/null || true)

  if echo "$HEALTH" | grep -q '"status":"ok"'; then
    ok "Service is healthy: $HEALTH"
  else
    warn "Service may not be ready yet. Check with:"
    warn "  pct exec $CTID -- journalctl -u release-pilot -n 30"
  fi
else
  warn "Service enabled but NOT started (no private key yet)."
  warn "After copying the .pem, start with:"
  warn "  pct exec $CTID -- systemctl start release-pilot"
fi

# ---------------------------------------------------------------------------
# Done
# ---------------------------------------------------------------------------

CT_IP=$(pct exec "$CTID" -- hostname -I 2>/dev/null | awk '{print $1}' || echo "unknown")

step "Provisioning complete"

cat <<EOF

  ${GREEN}${BOLD}Release Pilot is deployed in LXC ${CTID}${NC}

  Container IP   : ${CT_IP}
  Health endpoint: http://${CT_IP}:${PORT}/health
  Webhook URL    : https://<your-domain>/webhook

  ${BOLD}Next steps:${NC}
EOF

if [[ -z "$PEM_FILE" ]]; then
  cat <<EOF
    1. Copy your private key into the container:
       pct push ${CTID} /path/to/your.pem ${INSTALL_DIR}/private-key.pem
       pct exec ${CTID} -- chown ${SERVICE_USER}:${SERVICE_USER} ${INSTALL_DIR}/private-key.pem
       pct exec ${CTID} -- chmod 600 ${INSTALL_DIR}/private-key.pem
    2. Start the service:
       pct exec ${CTID} -- systemctl start release-pilot
    3. Set up a reverse proxy or Tailscale funnel for HTTPS
    4. Point your GitHub App webhook URL to https://<your-domain>/webhook
EOF
else
  cat <<EOF
    1. Set up a reverse proxy or Tailscale funnel for HTTPS:
       pct exec ${CTID} -- tailscale funnel ${PORT}
    2. Point your GitHub App webhook URL to https://<your-domain>/webhook
    3. Push a test tag:  git tag v0.0.1-test && git push --tags
EOF
fi

cat <<EOF

  ${BOLD}Useful commands:${NC}
    pct enter ${CTID}                             # Shell into container
    pct exec ${CTID} -- journalctl -u release-pilot -f  # Tail logs
    pct exec ${CTID} -- systemctl restart release-pilot  # Restart
    pct exec ${CTID} -- curl -s localhost:${PORT}/health # Health check
    vzdump ${CTID} --storage local --compress zstd       # Backup

EOF
