# 14 — Developer Onboarding Guide

## Prerequisites

- **Node.js** (tested on `v24.15.0`) & **npm**
- **FFmpeg & FFprobe** on `PATH` (for local desktop dev & media tests; bundled on Windows release via `package-media.cjs`)
- **Python 3** (optional on Windows for `device_scanner.py` USB bus/serial metadata; PowerShell fallback exists)
- **Wrangler CLI** (`worker/node_modules/.bin/wrangler`) & **Vercel CLI** (`npx vercel`) for deployments

---

## 1. Install Dependencies

```powershell
cd worker; npm install
cd ..\portable-cloud; npm install
cd ..\mobile-view; npm install
```

---

## 2. Run in Production Mode (Uses Live Worker + Vercel Viewer)

`portable-cloud/.env.production` is already configured with:
- `VITE_CLOUDFLARE_SIGNALING_URL=https://relay-signal.rohandhobale603.workers.dev`
- `VITE_PUBLIC_VIEWER_URL=https://mobile-view-azure.vercel.app`

```powershell
cd portable-cloud
npm run build   # required after any code change
npm run start   # launches Electron production build
```

---

## 3. Run in Local Development Mode (Offline / LAN)

Ensure `worker/.dev.vars` contains `ROOM_SECRET=<64-hex-secret>`, then open **3 PowerShell terminals**:

```powershell
# Terminal 1 — Local Worker (0.0.0.0:8787)
cd worker
npm run dev

# Terminal 2 — Desktop App (Dev)
cd portable-cloud
npm run dev

# Terminal 3 — Mobile Viewer (LAN + QR on port 5174)
cd mobile-view
npm run dev
```

---

## 4. Run All Automated Verification Suites

```powershell
# Worker (12 tests)
cd worker
node --check src/index.js; node --check src/room.js; node --check src/directory.js; npm test

# Desktop (12 unit/media/ICE/perf tests + typecheck + build + Electron E2E smoke)
cd ..\portable-cloud
npm test
npm run build
.\node_modules\electron\dist\electron.exe tests\desktop-smoke.cjs --no-sandbox

# Mobile (typecheck + build)
cd ..\mobile-view
npm run typecheck
npm run build
```

---

## 5. Key Rules for Future Contributors / AI Agents

- **Do not restore deprecated NAS navigation** (`ActivityPage`, `AppsPage`, `BackupCenterPage`, `NetworkCenterPage`, `SharingHistoryPage`, `SystemMonitorPage`) unless explicitly requested.
- **Never commit secrets or place `ROOM_SECRET` / `TURN_API_TOKEN` in `VITE_*` variables.**
- **Preserve dual-crypto HTTP LAN compatibility:** Keep `x25519.ts` and `@noble/ciphers` fallbacks working alongside `SubtleCrypto`.
- **Preserve path containment:** All host file operations must pass through `validateSafePath()` in `portable-cloud/src/main/host-service.ts`.
