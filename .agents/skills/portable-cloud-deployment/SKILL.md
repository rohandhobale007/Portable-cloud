---
name: portable-cloud-deployment
description: Deploy Portable Cloud's Cloudflare Worker signaling backend, Vercel Hobby web viewer (mobile-view), and Windows Electron production build (portable-cloud) with coordinated environment variables and security checks.
---

# Portable Cloud Deployment Skill

## 1. Architecture & Monorepo Layout
- `worker/`: Cloudflare Worker + Durable Objects (`Room`, `Directory`). Free tier (`wrangler.toml`), WebSocket signaling, room creation, short-code resolution, HMAC-SHA256 room tickets, optional TURN.
- `mobile-view/`: Vite + React SPA browser viewer deployed to **Vercel Hobby** (`Root Directory: mobile-view`, `Output Directory: dist`).
- `portable-cloud/`: Electron + React Windows desktop host/viewer (`npm run build:win`).

## 2. Deployment Order (Required)
1. **Cloudflare Worker (`worker/`)**
   - Verify `npx wrangler whoami` is authenticated.
   - Set `ROOM_SECRET` via `npx wrangler secret put ROOM_SECRET` (never commit secrets or put them in `VITE_*`).
   - Do **not** activate paid Cloudflare Realtime/TURN unless explicitly authorized; `/turn-credentials` falls back to free STUN (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`).
   - Run `node --check src/index.js`, `node --check src/room.js`, `node --check src/directory.js`, `npm test`, then `npx wrangler deploy`.
   - Record the deployed `https://<worker>.workers.dev` URL and verify `GET /health`.

2. **Vercel Hobby Web Viewer (`mobile-view/`)**
   - `mobile-view/vercel.json` configures Vite (`buildCommand: npm run build`, `outputDirectory: dist`, SPA rewrite `/(.*) -> /index.html`).
   - Set `VITE_CLOUDFLARE_SIGNALING_URL` to the deployed `https://<worker>.workers.dev` URL in Vercel production environment variables (and/or `mobile-view/.env.production` for local build verification).
   - Run `npm run typecheck && npm run build` before deploying.
   - Deploy `mobile-view` to Vercel (`vercel --prod` from `mobile-view/` or monorepo root with Root Directory `mobile-view`).
   - Verify the deployed `https://<project>.vercel.app` URL loads, refreshes cleanly on nested routes, and resolves short codes against the production Worker.

3. **Desktop Production Build (`portable-cloud/`)**
   - Create `portable-cloud/.env.production` (gitignored) with:
     - `VITE_CLOUDFLARE_SIGNALING_URL=https://<worker>.workers.dev`
     - `VITE_PUBLIC_VIEWER_URL=https://<project>.vercel.app`
   - Run `npm test && npm run build` (and `npm run build:win` for NSIS installer).
   - Verify LIVE creates a room on the production Worker and generates a sharing link + QR pointing to the deployed Vercel HTTPS URL (never `localhost`, LAN IP, or placeholder domains).

## 3. Security & Free-Tier Guardrails
- Never expose `ROOM_SECRET` or `TURN_API_TOKEN` in `VITE_*` variables, logs, or URLs.
- Vercel Hobby is restricted to personal/non-commercial usage within Hobby bandwidth/execution limits.
- Without TURN, direct STUN P2P works on permissive NATs/same Wi-Fi, while strict symmetric NATs or carrier-grade 4G/5G NATs may fail with a clear error message.
