# Portable Cloud — Production Deployment & Packaging Guide

Portable Cloud consists of three deployable components:
1. `worker/` — Cloudflare Worker + Durable Objects (`ROOM` & `DIRECTORY`) for signaling, TURN credentials, and short-code resolution.
2. `mobile-view/` — Public HTTPS web viewer (Vite + React SPA, deployable on Cloudflare Pages, Vercel, or Netlify).
3. `portable-cloud/` — Windows Desktop host & viewer (Electron + React + NSIS installer).

No file contents or encryption keys ever leave peer-to-peer WebRTC channels.

---

## 1. Deploy the Cloudflare Signaling Worker (`worker/`)

```powershell
cd worker
npm install

# Required: 256-bit random HMAC signing secret for room tickets
npx wrangler secret put ROOM_SECRET

# Optional but recommended for strict NAT / mobile carrier networks:
# Cloudflare Realtime TURN API credentials (generate from Cloudflare Calls / TURN dashboard)
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_API_TOKEN

# Deploy Worker and Durable Object migrations
npx wrangler deploy
```

Note the deployed `https://...workers.dev` URL printed by Wrangler. Verify health:

```powershell
curl https://your-worker.workers.dev/health
```

Expected response includes `"status":"ok","authRequired":true,"shortCodesEnabled":true` and `"turnConfigured":true` when TURN secrets are set.

---

## 2. Deploy the Public Web Viewer (`mobile-view/`)

```powershell
cd mobile-view
npm install
```

Set the environment variable in your hosting platform (Cloudflare Pages / Vercel / Netlify) or copy `.env.production.example` to `.env.production`:

```env
VITE_CLOUDFLARE_SIGNALING_URL=https://your-worker.workers.dev
```

Build and verify:

```powershell
npm run typecheck
npm run build
```

Deploy `mobile-view/dist` over **HTTPS** (`vercel.json` and `netlify.toml` SPA rewrites are included; for Cloudflare Pages, build command `npm run build` and output directory `dist`). HTTPS is required for Web Crypto ECDH P-256 (`SubtleCrypto`), `showSaveFilePicker`, and OPFS large-file downloads.

---

## 3. Build the Windows Desktop Installer (`portable-cloud/`)

Copy `.env.production.example` to `.env.production` inside `portable-cloud/`:

```env
VITE_CLOUDFLARE_SIGNALING_URL=https://your-worker.workers.dev
VITE_PUBLIC_VIEWER_URL=https://your-web-viewer.pages.dev
```

Run checks and package the Windows installer (requires Windows with NSIS build cache):

```powershell
cd portable-cloud
npm install
npm run typecheck
npm run build:win
```

Installer output will be created under `portable-cloud/dist/`.
`.env.*` files are excluded from the packaged Electron resources, and `ROOM_SECRET` is never embedded in client builds.

---

## 4. Cross-Network Verification Notes

- Direct peer-to-peer works without TURN on the same LAN/Wi-Fi or permissive cone NATs.
- Symmetric NATs (corporate Wi-Fi, 4G/5G carrier-grade NAT) require `TURN_KEY_ID` + `TURN_API_TOKEN` configured on the Cloudflare Worker.
- Check connection path in either app under **Settings -> Advanced Network & Diagnostics** (`Direct P2P` vs `TURN Relayed`).
- iOS Safari notes: Safari supports WebRTC + ECDH + Web Crypto + OPFS, but limits background execution and lacks `showSaveFilePicker`; large video previews above the configured memory buffer offer direct download instead of buffering into RAM.
