# 11 — Testing & Verification Record

## 1. Automated Tests & Production Builds

| Suite / Check | Command | Latest Observed Result | Scope Covered |
|---|---|---|---|
| **Worker Syntax & Unit Tests** | `cd worker; node --check src/index.js; node --check src/room.js; node --check src/directory.js; npm test` | **PASSED (`12/12`)** (`duration_ms 270.0979`) | HMAC ticket binding/expiry/rejection, missing `ROOM_SECRET` fail-closed (`503`), short-code PBKDF2 password + lockout, `neverExpire` & `/extend-room`, `/revoke-room`, `Directory` DO KV persistence across restart, `/turn-credentials` STUN fallback & Cloudflare object/array payload normalization, `Room` 10s host reconnect grace window |
| **Desktop Unit, ICE, Backup, Perf & Media Tests** | `cd portable-cloud; npm test` | **PASSED (`12/12`)** (`duration_ms 10982.9275`) | `backup.test.cjs` (6 tests), `media-pipeline.test.cjs` (H.264+PCM MOV remux `213.7 ms`, HEVC MOV transcode `267.1 ms`, cache reuse & `mtime` invalidation, TIFF cold `169.3 ms` / warm `4 ms`, WebP, corrupt JPEG `null`, `._*` filter), `peer-negotiation.test.cjs` (desktop & mobile early ICE + restart generation), `performance.test.cjs` (10,000-file progressive index `16.03 ms` L1 / `2166.15 ms` remainder; photo thumb cache `146.18 ms` cold / `2.22 ms` warm) |
| **Desktop Typecheck & Vite/Electron Build** | `cd portable-cloud; npm run build` | **PASSED** (exit `0`) | Node & web `tsc --noEmit`, `out/main/index.js` (`106.74 kB`), `out/preload/index.js` (`7.07 kB`), `out/renderer/` (`1,559.69 kB` JS verified to embed production Worker & Vercel URLs) |
| **Mobile Typecheck & Vite Build** | `cd mobile-view; npm run typecheck; npm run build` | **PASSED** (exit `0`) | `tsc --noEmit -p tsconfig.app.json`, Vite production `dist/` (`551.13 kB` main bundle + `pdf.worker.min.mjs`) |
| **Live Electron Acceptance Walkthrough** | `portable-cloud/tests/desktop-smoke.cjs` (via `electron.exe --no-sandbox`) | **PASSED** (exit `0`) | Role entry & switching (`12` Hoster & `8` User nav items), light/dark themes, music persistence, `.txt` preview, photo zoom/albums, video playback/seeking across 22s refresh, 10,000-file `Storage Analytics` & `Ctrl+K` search, startup backup, and **`104,873,984`-byte direct authenticated WebRTC transfer** (`peer-transfer.mjs`, `3` requests) |

---

## 2. Live Production Endpoint & HTTP Tests

- **Cloudflare Worker (`https://relay-signal.rohandhobale603.workers.dev`):**
  - `GET /health` → HTTP `200`: `{"status":"ok","service":"portable-cloud-relay-signal","zeroStorage":true,"authRequired":true,"turnConfigured":false,"shortCodesEnabled":true}`.
  - `POST /create-room` → Issued `PC-XXXX-XXXX` short code + distinct `hostToken` & `viewerToken`.
  - `POST /resolve-code` → Resolved `roomId` without returning `hostToken`.
  - `GET /turn-credentials` → Returned `2` STUN servers (`turnActive: false`).
  - `POST /revoke-room` → Returned `ok: true`; subsequent `POST /resolve-code` returned HTTP `410`.
- **Vercel Website (`https://mobile-view-azure.vercel.app`):**
  - `GET /` → HTTP `200` (public, no Vercel login gate).
  - `GET /browse` → HTTP `200` (verified `vercel.json` SPA rewrite).
  - Deployed JS bundle verified to reference `https://relay-signal.rohandhobale603.workers.dev` and zero `127.0.0.1:8787` URLs.
- **Automated Chrome DevTools Browser Test:** **NOT TESTED** in headless Chrome due to `DevToolsActivePort` `ENOENT` in the automation environment.

---

## 3. Physical Cross-Network Demonstration

**CROSS-NETWORK ACCESS — SUCCESSFULLY DEMONSTRATED**

- **Test Topology:**
  1. Windows laptop acted as **Hoster** running Portable Cloud while connected to an **iPhone mobile hotspot**.
  2. Desktop created a live session and generated the public Vercel sharing link and `PC-XXXX-XXXX` access code.
  3. A remote friend on an **independent internet connection** opened `https://mobile-view-azure.vercel.app` on both their **laptop and phone** and entered the code.
  4. **Observed Outcome:** Viewer authenticated, connected directly to the Windows host, browsed folders, previewed media, and downloaded files from the host's drive.
- **Honest Scope Note:** This proves cross-network STUN P2P works between those real networks; it does **not** guarantee connectivity across every symmetric NAT, corporate firewall, or restrictive cellular carrier without a TURN relay.
