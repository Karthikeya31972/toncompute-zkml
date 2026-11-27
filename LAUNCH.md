# TONCompute zkML — Launch Runbook (v1.0.1)

Ordered checklist for local wallet initialization, TON Testnet escrow deployment, GitHub release publishing, Ubuntu VPS provisioning over HTTPS, and optional CI/CD + monitoring operations.

---

## 1. Initialize Local Wallets & `.env`

Generate fresh `v5r1` deployer, backend, and treasury wallets plus `TELEGRAM_WEBHOOK_SECRET` into `.env` (without overwriting existing secrets):

```powershell
node scripts/init-wallets.mjs --write-env
```

Then open `.env` and fill in your two external credentials:
- `TELEGRAM_BOT_TOKEN` (from `@BotFather` on Telegram)
- `TONCENTER_API_KEY` (from `@toncenter` on Telegram; optional for local dev, recommended on Testnet/Mainnet to avoid 1 req/s rate limits)

---

## 2. Fund Testnet Wallets & Deploy `SurgeEscrow`

1. Fund the printed **deployer** (`>= 0.6 TON`) and **backend** (`>= 0.3 TON`) Testnet addresses via `@testgiver_ton_bot` or the Chainstack TON Testnet Faucet.
2. Run local Git/secret safety and Testnet preflight checks (does **not** broadcast any transaction):
   ```powershell
   .\scripts\preflight-launch.ps1
   ```
3. Deploy `SurgeEscrow` on TON Testnet and paste the printed `ESCROW_CONTRACT_ADDRESS` and `NEXT_PUBLIC_ESCROW_CONTRACT_ADDRESS` values into `.env`:
   ```powershell
   cd contracts
   npx tsx scripts/deployEscrow.ts
   ```

---

## 3. Push to GitHub & Publish Worker Release (`v1.0.1`)

Ensure secrets and binaries remain ignored by `.gitignore`, push to `main`, and attach `inference_node/dist/inference_node.exe` (`157 MB`) to a GitHub Release:

```powershell
cd ..
git init -b main
git add .
git commit -m "Release v1.0.1"
git remote add origin <your-github-repo-url>
git push -u origin main

gh release create v1.0.1 inference_node/dist/inference_node.exe `
  --title "TONCompute Worker v1.0.1" `
  --notes "Standalone Windows inference worker (157 MB) with tiny_sequential.onnx bundled."
```

Copy the resulting release download URL into `NEXT_PUBLIC_WORKER_WIN_URL` in your VPS `.env` before building the frontend container.

---

## 4. Provision & Deploy Ubuntu VPS (HTTPS)

SSH into your fresh Ubuntu 22.04 / 24.04 / 26.04 VPS, clone the repo into `~/toncompute`, and run:

```bash
chmod +x infrastructure/*.sh

# 1. Install Docker CE, Compose plugin, Nginx, UFW, and Snap Certbot
sudo ./infrastructure/setup-vps.sh
# Log out and back in if a non-root user was added to the `docker` group

# 2. Rewrite Nginx configs, TON Connect manifest, and env templates for your domain
./infrastructure/configure-domain.sh yourdomain.com

# 3. Populate .env on the VPS with production secrets, ESCROW_CONTRACT_ADDRESS, and NEXT_PUBLIC_WORKER_WIN_URL
cp .env.example .env && nano .env

# 4. Load Nginx virtual hosts, verify 127.0.0.1-only port bindings, and start containers
./infrastructure/deploy-vps.sh

# 5. Issue Let's Encrypt TLS certificates once DNS A records (app.<domain>, api.<domain>) resolve
sudo certbot --nginx -d app.yourdomain.com -d api.yourdomain.com
```

Verify the live HTTPS and `wss://` deployment cleanly from any machine with Node 20+:

```bash
node scripts/qa-live.mjs --api https://api.yourdomain.com --app https://app.yourdomain.com
```

---

## 5. Optional Production Operations

### GitHub Actions Auto-Deploy (`VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY`)
On the VPS, generate a dedicated Ed25519 deploy key and print the secret values to configure under **Settings → Secrets and variables → Actions**:

```bash
./infrastructure/setup-deploy-key.sh
```

Required secrets for automatic `push` to `main` deployments in [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml): `VPS_HOST`, `VPS_USER`, `VPS_SSH_KEY` (optional: `VPS_PORT` default `22`, `VPS_APP_DIR` default `~/toncompute`).

### Automated Daily MongoDB Backups (`03:00 UTC`)
Run an immediate backup or install the printed `crontab` schedule on the VPS (`backups/` is Git-ignored, files use `0600` permissions and prune after 7 days):

```bash
./infrastructure/backup-mongo.sh
```

### Private Prometheus + Grafana Monitoring
Start the optional `monitoring` Compose profile (bound strictly to `127.0.0.1:9090` and `127.0.0.1:3001`) and tunnel Grafana privately over SSH:

```bash
docker compose --profile monitoring up -d
```

```bash
# On your local workstation: access Grafana at http://127.0.0.1:3001
ssh -L 3001:127.0.0.1:3001 <vps-user>@<vps-ip>
```
