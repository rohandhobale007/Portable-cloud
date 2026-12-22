# 00 — Executive Summary

## What Portable Cloud Is

**Portable Cloud** is a peer-to-peer (P2P) private cloud storage application that lets a Windows desktop user connect a USB drive, external SSD, HDD, or local folder and share read-only access to its files with any modern web browser or another desktop client—without uploading file contents to Google Drive, S3, or any centralized cloud storage provider.

All file bytes, directory listings, media previews, and encryption keys flow directly between the host and viewer over encrypted **WebRTC `RTCDataChannel`** connections. **Cloudflare Workers + Durable Objects** act solely as an authenticated signaling and short-code directory broker (`0` bytes of user files stored on Cloudflare), while **Vercel Hobby** serves the browser viewer SPA (`mobile-view`).

---

## Core Architecture at a Glance

| Component | Directory | Runtime & Hosting | Primary Responsibility |
|---|---|---|---|
| **Desktop Host & Viewer** | `portable-cloud/` | Electron `^39.2.6`, React `^19.2.1`, TypeScript `^5.9.3`, Vite `^7.2.6` (`electron-vite`) | Physical drive discovery (`device_scanner.py` + Win32 fallbacks), progressive directory indexing, FFmpeg/FFprobe media pipeline, `portable-file://` & `127.0.0.1` HTTP `206` loopback streaming proxy, WebRTC host & user-role viewer |
| **Browser Viewer** | `mobile-view/` | React `^19.0.0`, TypeScript `^5.7.3`, Vite `^6.1.0` on **Vercel Hobby** (`https://mobile-view-azure.vercel.app`) | Responsive mobile/desktop browser client: code/QR/link join, remote folder browsing, photo/video/audio/PDF/DOCX/text previews, Service Worker `HTTP 206` streaming (`stream-sw.js`), `showSaveFilePicker` / OPFS / bounded Blob downloads |
| **Signaling Backend** | `worker/` | Cloudflare Worker + Durable Objects (`Room`, `Directory`) on **Cloudflare Workers Free Tier** (`https://relay-signal.rohandhobale603.workers.dev`) | Room creation (`/create-room`), role-bound HMAC-SHA256 tickets, short-code resolution (`PC-XXXX-XXXX`), WebSocket SDP/ICE signaling (`/room`), session extension/revocation, optional `/turn-credentials` with free STUN fallback |

---

## Current Product & Deployment State

- **Production Endpoints (Free Tier):**
  - **Website (Vercel Hobby, project `rohan-1425/mobile-view`):** `https://mobile-view-azure.vercel.app`
  - **Signaling Worker (Cloudflare Free Tier, script `relay-signal`):** `https://relay-signal.rohandhobale603.workers.dev`
- **Connectivity Model:** Free STUN (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`) with optional, modular TURN support. Paid Cloudflare Realtime/TURN is **not** activated (no payment card).
- **Verified Cross-Network Demonstration:** A physical cross-network test succeeded with a Windows laptop host on an iPhone mobile hotspot sharing a link & code to a friend on an independent internet connection (laptop & phone), who browsed, previewed, and downloaded files. *Note: Without TURN, permissive NATs work, whereas strict symmetric NATs/corporate firewalls/some cellular CGNATs can still block direct P2P and surface a connection-failure message.*
- **Automated Verification:**
  - `worker`: `12/12` unit tests pass.
  - `portable-cloud`: `12/12` unit/media/ICE/performance tests pass; `electron.exe tests/desktop-smoke.cjs` acceptance walkthrough passes (including 10,000-file search, media playback across refresh intervals, and `104,873,984`-byte direct WebRTC transfer).
  - `portable-cloud` & `mobile-view`: TypeScript checks and production builds pass.

---

## Navigation

- Central AI/developer handoff: [MASTER_PROJECT_CONTEXT.md](./MASTER_PROJECT_CONTEXT.md)
- Detailed guides: [01_PROJECT_HISTORY.md](./01_PROJECT_HISTORY.md) through [14_DEVELOPER_ONBOARDING.md](./14_DEVELOPER_ONBOARDING.md)
