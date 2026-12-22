# 10 — Current Production Architecture & Deployment

## 1. Deployed Infrastructure Map

```mermaid
flowchart TB
    subgraph CLOUDFLARE["Cloudflare Workers (Free Tier)"]
        W["Worker: relay-signal<br/>https://relay-signal.rohandhobale603.workers.dev<br/>Secret: ROOM_SECRET (TURN optional/unset)"]
        DO1["Durable Object: Room (v1)"]
        DO2["Durable Object: Directory (v2)"]
        W --> DO1
        W --> DO2
    end

    subgraph VERCEL["Vercel Hobby (rohan-1425/mobile-view)"]
        V["https://mobile-view-azure.vercel.app<br/>Root Directory: mobile-view<br/>Env: VITE_CLOUDFLARE_SIGNALING_URL"]
    end

    subgraph DESKTOP["Windows Host (portable-cloud/)"]
        D["Electron App (.env.production)<br/>VITE_CLOUDFLARE_SIGNALING_URL + VITE_PUBLIC_VIEWER_URL"]
    end

    D -->|"POST /create-room, /extend-room, /revoke-room<br/>WSS /room?role=host"| W
    V -->|"HTTPS SPA + Rewrites"| BROWSER["Remote Browser"]
    BROWSER -->|"POST /resolve-code<br/>WSS /room?role=viewer"| W
    D <-->|"WebRTC DataChannel (Free STUN)"| BROWSER
```

---

## 2. Production Endpoints & Configuration

- **Public Browser Viewer (Vercel Hobby):**
  - URL: `https://mobile-view-azure.vercel.app`
  - Project: `rohan-1425/mobile-view` (Root Directory: `mobile-view`)
  - `mobile-view/vercel.json`: `framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`, rewrite `/(.*)` → `/index.html`.
- **Cloudflare Signaling Worker:**
  - URL: `https://relay-signal.rohandhobale603.workers.dev`
  - Script name: `relay-signal` (`worker/wrangler.toml`, `compatibility_date = "2026-10-01"`).
  - Durable Objects: `ROOM` (`Room`, migration `v1`), `DIRECTORY` (`Directory`, migration `v2`).
  - Public HTTP/WS Endpoints:
    - `GET /` & `GET /health`
    - `POST /create-room`
    - `POST /resolve-code`
    - `POST /extend-room`
    - `POST /revoke-room`
    - `GET /turn-credentials`
    - `GET /room` (WebSocket upgrade)

---

## 3. Environment Variable Names (Secrets Never Logged)

| Component | Variable Name | Purpose | Storage / Visibility |
|---|---|---|---|
| **Cloudflare Worker (`worker/`)** | `ROOM_SECRET` | HMAC-SHA256 key signing/verifying `hostToken` & `viewerToken` | Wrangler Secret (`.dev.vars` locally) — **Private server secret** |
| **Cloudflare Worker (`worker/`)** | `TURN_KEY_ID`, `TURN_API_TOKEN` | Optional Cloudflare Realtime TURN credentials (currently **unset**) | Wrangler Secret — **Private server secret** |
| **Vercel (`mobile-view/`)** | `VITE_CLOUDFLARE_SIGNALING_URL` | Points browser viewer to `https://relay-signal.rohandhobale603.workers.dev` | Vercel Production Env + `mobile-view/.env.production` (public URL) |
| **Desktop (`portable-cloud/`)** | `VITE_CLOUDFLARE_SIGNALING_URL` | Points Electron app to `https://relay-signal.rohandhobale603.workers.dev` | `portable-cloud/.env.production` (gitignored, public URL) |
| **Desktop (`portable-cloud/`)** | `VITE_PUBLIC_VIEWER_URL` | Points generated QR/share links to `https://mobile-view-azure.vercel.app` | `portable-cloud/.env.production` (gitignored, public URL) |

---

## 4. Repeatable Deployment Commands

```powershell
# 1. Deploy Cloudflare Worker
cd worker
npm test
npx wrangler secret put ROOM_SECRET   # only if rotating/initializing secret
npx wrangler deploy

# 2. Deploy Browser Viewer to Vercel Hobby
cd ../mobile-view
npm run typecheck
npm run build
npx vercel --prod --yes

# 3. Build Desktop Production App / Windows Installer
cd ../portable-cloud
npm test
npm run build        # or `npm run build:win` for NSIS setup .exe
```

**Free-Tier Plan Notes:** Both Cloudflare Workers Free Tier and Vercel Hobby (personal/non-commercial use) are used with **zero** paid add-ons or payment cards attached.
