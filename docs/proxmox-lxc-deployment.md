# Proxmox LXC Deployment Guide

Deploy Release Pilot inside a lightweight Proxmox LXC container running Ubuntu 24.04. This gives you an isolated, low-overhead service that starts on boot and restarts on failure via systemd.

---

## One-Command Provisioning

The fastest path. Run this on your Proxmox host:

```bash
# Clone the repo on your Proxmox host (or copy the script there)
git clone https://github.com/mojosailor/release-pilot.git /tmp/release-pilot

# Interactive — prompts for App ID, webhook secret, and .pem path
bash /tmp/release-pilot/deploy/provision-lxc.sh

# Or fully non-interactive
bash /tmp/release-pilot/deploy/provision-lxc.sh \
  --ctid 210 \
  --app-id 123456 \
  --webhook-secret "your-secret" \
  --pem-file /root/release-pilot.pem
```

This creates the LXC, installs Node.js, clones the repo, writes the `.env`, copies the private key, installs the systemd service, starts it, and runs a health check. See `bash deploy/provision-lxc.sh --help` for all options.

If you prefer to do it step by step, follow the manual guide below.

---

## Prerequisites

- Proxmox VE 8.x host with an Ubuntu 24.04 CT template downloaded
- Network access from the LXC to the internet (GitHub webhook delivery is inbound)
- A reverse proxy (Caddy, Nginx, or Traefik) or Tailscale/Headscale funnel for HTTPS termination
- Your GitHub App credentials (App ID, webhook secret, private key `.pem` file)

---

## Manual Step-by-Step Guide

### 1. Create the LXC Container

From the Proxmox host shell (or the web UI under **Create CT**):

```bash
# Adjust CTID, storage, and network to match your environment
pct create 210 local:vztmpl/ubuntu-24.04-standard_24.04-2_amd64.tar.zst \
  --hostname release-pilot \
  --memory 512 \
  --cores 1 \
  --swap 256 \
  --rootfs local-lvm:4 \
  --net0 name=eth0,bridge=vmbr0,ip=dhcp \
  --unprivileged 1 \
  --features nesting=1 \
  --onboot 1 \
  --start 1
```

| Parameter | Value | Notes |
|---|---|---|
| Memory | 512 MB | More than enough for Node.js + Express |
| Cores | 1 | Single-threaded webhook server |
| Disk | 4 GB | App + Node.js + deps ≈ 300 MB |
| Unprivileged | Yes | Security best practice |
| Nesting | Enabled | Required if you want Docker-in-LXC later |

> **VLAN note**: If your lab uses VLANs, add `tag=XX` to the `--net0` line or configure the VLAN on `vmbr0` in Proxmox's network config.

---

### 2. Bootstrap the Container

Enter the container and install dependencies:

```bash
pct enter 210
```

```bash
# Update packages
apt update && apt upgrade -y

# Install Node.js 20 LTS via NodeSource
curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
apt install -y nodejs git

# Verify
node --version   # v20.x.x
npm --version    # 10.x.x
```

---

### 3. Create a Dedicated Service User

```bash
useradd --system --create-home --home-dir /opt/release-pilot \
  --shell /usr/sbin/nologin release-pilot
```

---

### 4. Deploy the Application

```bash
# Clone the repo (or copy your build artifact)
cd /opt
git clone https://github.com/mojosailor/release-pilot.git
chown -R release-pilot:release-pilot /opt/release-pilot

# Switch to the service user for the remaining steps
sudo -u release-pilot bash
cd /opt/release-pilot

# Install production dependencies
npm ci --omit=dev
```

---

### 5. Configure Environment

```bash
# Copy and edit the env file
cp .env.example .env
chmod 600 .env
nano .env
```

Fill in your values:

```bash
APP_ID=123456
WEBHOOK_SECRET=your-webhook-secret-here
PRIVATE_KEY_PATH=/opt/release-pilot/private-key.pem
PORT=3000
NODE_ENV=production
LOG_LEVEL=info
```

Copy your private key into place:

```bash
# From your workstation (outside the LXC)
pct push 210 /path/to/your-app.private-key.pem /opt/release-pilot/private-key.pem

# Inside the LXC — lock down permissions
chown release-pilot:release-pilot /opt/release-pilot/private-key.pem
chmod 600 /opt/release-pilot/private-key.pem
```

---

### 6. Install the systemd Service

```bash
# Exit the release-pilot user shell back to root
exit

# Copy the unit file
cp /opt/release-pilot/deploy/release-pilot.service /etc/systemd/system/

# Reload systemd, enable on boot, and start
systemctl daemon-reload
systemctl enable --now release-pilot

# Check status
systemctl status release-pilot
```

You should see `active (running)`. Verify with:

```bash
curl http://localhost:3000/health
# {"status":"ok","app":"release-pilot","uptime":...}
```

---

## 7. Reverse Proxy & HTTPS

GitHub delivers webhooks over HTTPS only. You need a reverse proxy in front of the LXC.

### Option A: Caddy (simplest — auto HTTPS with Let's Encrypt)

On your reverse proxy host (can be another LXC or the Proxmox host itself):

```Caddyfile
release-pilot.yourdomain.com {
    reverse_proxy 10.0.0.210:3000  # LXC IP
}
```

### Option B: Tailscale Funnel

If the LXC is on your Tailscale/Headscale network:

```bash
# Inside the LXC
tailscale funnel 3000
```

This exposes `https://release-pilot.your-tailnet-name.ts.net` publicly.

### Option C: Nginx

```nginx
server {
    listen 443 ssl;
    server_name release-pilot.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/release-pilot.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/release-pilot.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://10.0.0.210:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 8. Configure the GitHub App Webhook URL

Go to your GitHub App settings → **General** → **Webhook URL**:

```
https://release-pilot.yourdomain.com/webhook
```

Click **Redeliver** on a recent event (or push a test tag) to verify delivery.

---

## 9. Monitoring & Logs

```bash
# Follow logs in real time
journalctl -u release-pilot -f

# View last 100 lines
journalctl -u release-pilot -n 100

# Check for errors only
journalctl -u release-pilot -p err

# Restart the service
systemctl restart release-pilot
```

### Resource monitoring

```bash
# Memory and CPU for the service
systemctl status release-pilot

# Container-level resource usage (from the Proxmox host)
pct status 210
```

---

## 10. Updating Release Pilot

```bash
# Inside the LXC
cd /opt/release-pilot
sudo -u release-pilot git pull
sudo -u release-pilot npm ci --omit=dev
systemctl restart release-pilot

# Verify
journalctl -u release-pilot -n 20
curl http://localhost:3000/health
```

---

## Firewall Rules (optional but recommended)

If you run `ufw` inside the LXC:

```bash
ufw default deny incoming
ufw default allow outgoing
ufw allow 3000/tcp comment "Release Pilot webhook"
ufw allow 22/tcp comment "SSH"  # if you SSH directly into the LXC
ufw enable
```

If you use Proxmox's built-in firewall, add an allow rule for TCP 3000 on CT 210.

---

## Troubleshooting

| Symptom | Likely Cause | Fix |
|---|---|---|
| `systemctl status` shows `failed` | Bad .env or missing private key | Check `journalctl -u release-pilot -n 50` for the specific error |
| `connection refused` on port 3000 | Service not running or wrong bind address | Verify `HOST=0.0.0.0` in .env and `systemctl status release-pilot` |
| GitHub shows 401 on webhook delivery | Wrong webhook secret | Compare `WEBHOOK_SECRET` in .env with the GitHub App settings |
| GitHub shows timeout | LXC not reachable from internet | Check reverse proxy config, DNS, and firewall rules |
| `ENOMEM` in logs | Container out of memory | Increase LXC memory: `pct set 210 --memory 1024` |
| Permission denied on private-key.pem | File ownership wrong | `chown release-pilot:release-pilot /opt/release-pilot/private-key.pem` |

---

## Container Backup

From the Proxmox host:

```bash
# Manual backup
vzdump 210 --storage local --compress zstd

# Or configure in Datacenter → Backup to run on a schedule
```
