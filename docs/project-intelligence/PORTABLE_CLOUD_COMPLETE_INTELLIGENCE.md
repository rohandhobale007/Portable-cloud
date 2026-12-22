# Portable Cloud â€” Master Project Context

> **Central reference for engineers and AI coding agents.** All claims below are verified against the repository source (`portable-cloud/`, `mobile-view/`, `worker/`) as of 2026-12-12.

## 1. What Portable Cloud Is & Why It Exists

**Portable Cloud** lets a Windows desktop user plug in a USB drive, external SSD/HDD, or select a folder, click **LIVE**, and share read-only remote access via a public HTTPS link, `PC-XXXX-XXXX` access code, or QR code. Files **stay on the host's physical drive** and transfer peer-to-peer over encrypted WebRTC DataChannelsâ€”nothing is uploaded to centralized cloud storage.

## 2. Live Production Deployment (Free Tier)

- **Browser Viewer (Vercel Hobby, project `rohan-1425/mobile-view`):** `https://mobile-view-azure.vercel.app`
- **Signaling Worker (Cloudflare Free Tier, script `relay-signal`):** `https://relay-signal.rohandhobale603.workers.dev`
- **Production Config:** `portable-cloud/.env.production` & `mobile-view/.env.production` (both gitignored) wire `VITE_CLOUDFLARE_SIGNALING_URL` and `VITE_PUBLIC_VIEWER_URL` to these endpoints. `ROOM_SECRET` is stored as a Cloudflare Worker secret; `TURN_KEY_ID` / `TURN_API_TOKEN` are unset (free STUN only).

## 3. Component Map & Communication

| Component | Key Files | Role |
|---|---|---|
| **Worker Signaling** | `worker/src/index.js`, `room.js`, `directory.js`, `wrangler.toml` | HMAC-SHA256 room tickets (`hostToken`, `viewerToken`), `Directory` DO (`directory_state_v1` KV for `PC-XXXX-XXXX` codes, PBKDF2 password lockout, revocation), in-memory `Room` DO (max 5 WebSockets, 10s host grace window), optional `/turn-credentials` |
| **Desktop Main & Media** | `portable-cloud/src/main/index.ts`, `host-service.ts`, `progressive-indexer.ts`, `device_scanner.py`, `viewer-sink.ts` | Win32 USB/serial discovery, bounded progressive indexing, `validateSafePath()` realpath containment, `portable-file://` & `127.0.0.1:0` HTTP `206` proxy, FFprobe/FFmpeg photo thumbs (`sm`/`md`) & video remux/transcode caches |
| **Desktop Renderer** | `portable-cloud/src/renderer/src/p2p/*`, `context/*`, `pages/*`, `Layout.tsx` | Two-role UI (`RoleSelectPage`: **Hoster** vs **User**), `PeerManager`, `BrowseProtocol`, `P2PContext` |
| **Browser Viewer** | `mobile-view/src/p2p/*`, `public/stream-sw.js`, `context/P2PContext.tsx`, `pages/*` | Responsive SPA (`ConnectPage`, `FilesPage`, `PhotosPage`, `VideosPage`, `SettingsPage`), `stream-sw.js` HTTPS `HTTP 206` streaming, `showSaveFilePicker` / OPFS / bounded Blob downloads |

## 4. Security, WebRTC & File Transfer Contracts (Do Not Break)

1. **Auth & E2E Encryption:** Worker issues role-bound HMAC-SHA256 tickets (`host` vs `viewer`). Over the `'browse'` `RTCDataChannel`, `BrowseProtocol` runs an AES-GCM `auth-challenge` / `auth-response`; in short-code mode, the viewer first performs ephemeral RFC 7748 **X25519 + HKDF-SHA256** (`x25519.ts`) key unwrapping and verifies `SHA-256(key) === keyCommitment`. Chunks (`16 KiB`) use AES-256-GCM (`crypto.ts`, `@noble/ciphers` fallback on HTTP LAN) with `noncePrefix|reqId|seq` IVs.
2. **Integrity & Backpressure:** Every download checks strict chunk sequence (`seq === nextSeq`), exact byte count, and `IncrementalSha256` before finalizing (`viewer-sink.ts` / `disk-sink.ts`). `PeerManager.sendWithBackpressure()` pauses above `2 MiB` until `bufferedamountlow` (`512 KiB`).
3. **WebRTC & Optional TURN:** Uses free STUN (`stun.cloudflare.com:3478`, `stun.l.google.com:19302`), `{ iceRestart: true }` recovery, automatic `'relay'` fallback when `turnActive === true`, and clean failure cleanup/messaging when direct P2P fails without TURN.
4. **Media Pipeline:** `hostGetOrCreateVideoPreview()` fast-remuxes H.264 8-bit 4:2:0 streams (`-c:v copy -c:a copy|aac +faststart`) before falling back to `libx264`, and `cancelMediaJobsForRoot()` aborts FFmpeg on USB unplug. `._*` AppleDouble files are filtered in both `scanDevice()` and `hostListDirectory()`.

## 5. Verification Status & Remaining Limitations

- **Verified:** `worker` `12/12` tests, `portable-cloud` `12/12` tests, `desktop-smoke.cjs` Electron E2E (`104,873,984`-byte direct WebRTC transfer), production builds for desktop & mobile, live Worker & Vercel endpoints, and a **physical cross-network demonstration** (Windows host on iPhone hotspot â†” remote friend on independent laptop & phone).
- **Remaining Limitations:** No TURN relay is configured (strict symmetric/enterprise/cellular NATs may fail direct P2P); desktop remote `.docx` & `.zip` previews are unimplemented; 6 deprecated NAS page files remain unreferenced in `portable-cloud/src/renderer/src/pages/`.

## 6. Detailed Documentation Index

- [00_EXECUTIVE_SUMMARY.md](./00_EXECUTIVE_SUMMARY.md)
- [01_PROJECT_HISTORY.md](./01_PROJECT_HISTORY.md)
- [02_SYSTEM_ARCHITECTURE.md](./02_SYSTEM_ARCHITECTURE.md)
- [03_WEBRTC_AND_NETWORKING.md](./03_WEBRTC_AND_NETWORKING.md)
- [04_SECURITY_AND_ENCRYPTION.md](./04_SECURITY_AND_ENCRYPTION.md)
- [05_FILE_TRANSFER_ARCHITECTURE.md](./05_FILE_TRANSFER_ARCHITECTURE.md)
- [06_MEDIA_PROCESSING.md](./06_MEDIA_PROCESSING.md)
- [07_FEATURE_INVENTORY.md](./07_FEATURE_INVENTORY.md)
- [08_TECH_STACK.md](./08_TECH_STACK.md)
- [09_CODEBASE_DIRECTORY_MAP.md](./09_CODEBASE_DIRECTORY_MAP.md)
- [10_PRODUCTION_DEPLOYMENT.md](./10_PRODUCTION_DEPLOYMENT.md)
- [11_TESTING_AND_VERIFICATION.md](./11_TESTING_AND_VERIFICATION.md)
- [12_LIMITATIONS_AND_TECHNICAL_DEBT.md](./12_LIMITATIONS_AND_TECHNICAL_DEBT.md)
- [13_ROADMAP.md](./13_ROADMAP.md)
- [14_DEVELOPER_ONBOARDING.md](./14_DEVELOPER_ONBOARDING.md)


---

# 00 â€” Executive Summary

## What Portable Cloud Is

**Portable Cloud** is a peer-to-peer (P2P) private cloud storage application that lets a Windows desktop user connect a USB drive, external SSD, HDD, or local folder and share read-only access to its files with any modern web browser or another desktop clientâ€”without uploading file contents to Google Drive, S3, or any centralized cloud storage provider.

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


---

# 01 â€” Project History (From Concept to Deployed Product)

## Reconstruction Sources & Evidence Caveat

Git history in this workspace contains a single commit (`e165458 Checkpoint Portable Cloud source before engineering audit fixes`), so exact commit timestamps prior to `e165458` cannot be reconstructed from Git alone. The chronological history below is reconstructed from:
- Verified repository documents: [guidelines.md](../../guidelines.md), [implementation-plan.md](../../implementation-plan.md), [PROJECT_CONTEXT.md](../../PROJECT_CONTEXT.md), [PORTABLE_CLOUD_ENGINEERING_AUDIT.md](../../PORTABLE_CLOUD_ENGINEERING_AUDIT.md), [PORTABLE_CLOUD_PROGRESS.md](../../PORTABLE_CLOUD_PROGRESS.md), [SECURITY.md](../../SECURITY.md), [DEPLOYMENT.md](../../DEPLOYMENT.md).
- Verified source code and configuration in `portable-cloud/`, `mobile-view/`, and `worker/`.

---

## Chronological Evolution

### Stage 1: Initial Local Desktop Storage App *(Inferred from `implementation-plan.md`)*
- **Original Problem:** Users with external USB drives/SSDs wanted a modern personal storage explorer on Windows, without uploading files to third-party cloud providers.
- **Initial State:** `portable-cloud` began as a local-only Electron + React + TypeScript desktop app scanning connected drives and displaying Files, Photos, Videos, and Settings with zero networking code (`implementation-plan.md` Section 0).

### Stage 2: Ephemeral WebRTC P2P Architecture Design *(Verified in `guidelines.md` & `implementation-plan.md`)*
- **Initial P2P Vision:** `guidelines.md` designed an ephemeral 1-to-4 tree-relay file-transfer system over Cloudflare Workers + a zero-storage `Room` Durable Object (`max 5 sockets`).
- **Architectural Pivot to Remote Drive Browsing:** `implementation-plan.md` adapted that zero-storage signaling layer from one-shot file push to **interactive remote drive browsing** (`BrowseProtocol` over `RTCDataChannel`, `Host` + `Viewer`), keeping file bytes 100% peer-to-peer.
- **Note on Multi-Viewer Forwarding:** The tree-relay forwarding topology in `guidelines.md` was **never implemented**; the actual codebase connects the host directly to each viewer (`host` â†” `v1..v4`, capped at 5 sockets per `Room` DO in `worker/src/room.js`).

### Stage 3: Standalone Mobile/Web Viewer (`mobile-view/`) & NAS UI Expansion *(Verified in repo & `PORTABLE_CLOUD_PROGRESS.md`)*
- **Browser Viewer:** Added `mobile-view/` (React + Vite SPA) so viewers need no desktop installationâ€”connecting via `PORT-...` room tokens, then later short codes (`PC-XXXX-XXXX`) and `#code=` QR links.
- **NAS UI Expansion & Subsequent Simplification:** Desktop earlier expanded into a full NAS-style dashboard (`ActivityPage.tsx`, `AppsPage.tsx`, `BackupCenterPage.tsx`, `NetworkCenterPage.tsx`, `SharingHistoryPage.tsx`, `SystemMonitorPage.tsx`, `BackupService`). In a later UX simplification pass, the desktop UI was streamlined into a **two-role entry flow** (`RoleSelectPage.tsx`: **Hoster** vs **User**) and those 6 advanced NAS pages were removed from `Sidebar.tsx`/`Layout.tsx` navigation (though their `.tsx` files remain in `portable-cloud/src/renderer/src/pages/`).

### Stage 4: Security, Integrity & Large-File Hardening *(Verified in `PROJECT_CONTEXT.md` [2026-12-11] & `SECURITY.md`)*
- **Problems Solved:**
  - Early optional HMAC verification allowed unauthenticated room joins; replaced with mandatory role-bound HMAC-SHA256 `hostToken` / `viewerToken` (`worker/src/index.js`) and DataChannel `auth-challenge` / `auth-response` (`BrowseProtocol`).
  - Added pure-TS RFC 7748 `x25519.ts` + HKDF + `@noble/ciphers` AES-256-GCM fallback so short-code key exchange and chunk encryption work even on plain HTTP LAN origins where `crypto.subtle` is restricted.
  - Added incremental SHA-256 + exact byte-count + sequence verification (`IncrementalSha256`), `2 MiB` / `512 KiB` DataChannel backpressure, `viewer-sink.ts` temp-file atomic writes on desktop, and `showSaveFilePicker` â†’ OPFS â†’ bounded Blob fallback on mobile.
  - Added `validateSafePath()` realpath symlink-escape protection, `._*` AppleDouble filtering, and 2-second Windows USB unmount/serial checks.
  - Added `Directory` Durable Object (`worker/src/directory.js`) for persistent short codes (`PC-XXXX-XXXX`), optional password lockout, `neverExpire` / `/extend-room`, `/revoke-room`, and a 10-second host reconnect grace window in `Room`.

### Stage 5: Media Pipeline, Progressive Indexing & Video Playback Fixes *(Verified in `PORTABLE_CLOUD_PROGRESS.md` & `host-service.ts`)*
- **Problems Solved:**
  - Full-resolution photo decoding in galleries froze the UI; added FFmpeg disk-cached `sm` (`360px`) & `md` (`1280px`) JPEG thumbnails, bounded concurrency (`MAX_MEDIA_JOBS = 2`), cache-versioning (`media-cache-v2`), and `portable-file://` / `photo-thumb` P2P streaming.
  - Camera `.mov` / PCM / HEVC videos failed in HTML5 `<video>` with `"This video format or codec is not supported for browser playback."`; added FFprobe probing (`hostProbeVideo`), `pixFmt` / PCM audio detection (`video-support.ts`), automatic `onCodecError` preview fallback, fast-path H.264+PCM remuxing (`-c:v copy -c:a aac -movflags +faststart`) before `libx264` transcoding, `127.0.0.1` HTTP `206` loopback proxy on desktop, and `stream-sw.js` HTTP `206` Service Worker on HTTPS mobile.
  - Added `progressive-indexer.ts` so drives publish first-level files immediately while indexing nested folders concurrently.
  - Replaced default Electron taskbar atom icon with custom rounded-square Portable Cloud icon (`portable-cloud/resources/icon.png`, `build/icon.ico`).

### Stage 6: Free-Tier Production Deployment & Cross-Network Verification *(2026-12-11 to 2026-12-12)*
- **Free-Tier Constraint:** Paid Cloudflare Realtime/TURN was intentionally omitted (no payment card); kept `/turn-credentials` modular/optional with free STUN defaults (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`) and clean failure/timeout cleanup when direct P2P fails.
- **Deployed Infrastructure:**
  - Cloudflare Worker `relay-signal` deployed to `https://relay-signal.rohandhobale603.workers.dev` with `ROOM_SECRET`.
  - Web viewer `mobile-view` deployed to Vercel Hobby (`rohan-1425/mobile-view`) at `https://mobile-view-azure.vercel.app`.
  - Desktop `portable-cloud` configured via `.env.production` and built against both production endpoints.
- **Physical Cross-Network Demonstration:** **CROSS-NETWORK ACCESS â€” SUCCESSFULLY DEMONSTRATED** with Windows laptop host on iPhone mobile hotspot and a remote friend on an independent internet connection (laptop & phone) browsing, previewing, and downloading files.


---

# 02 â€” Complete System Architecture

## 1. Overall System Architecture

Cloudflare Workers and Durable Objects handle **only** authentication, short-code lookup, and WebRTC signaling metadata (a few KB per session). All directory listings, thumbnails, media streams, and file downloads travel directly between Host and Viewer over DTLS + AES-256-GCM encrypted `RTCDataChannel`s.

```mermaid
flowchart TB
    subgraph CF["Cloudflare Edge (Signaling & Directory Only â€” Zero File Storage)"]
        W["Cloudflare Worker<br/>worker/src/index.js<br/>(/create-room, /resolve-code, /extend-room, /revoke-room, /turn-credentials, /room)"]
        DIR["Directory Durable Object<br/>worker/src/directory.js<br/>(DO KV: directory_state_v1)"]
        ROOM["Room Durable Object<br/>worker/src/room.js<br/>(In-memory only, max 5 sockets)"]
        W --> DIR
        W --> ROOM
    end

    subgraph VERCEL["Vercel Hobby (Public HTTPS Viewer SPA)"]
        MV_HOST["https://mobile-view-azure.vercel.app<br/>mobile-view/dist (Vite + React)"]
    end

    subgraph HOST["Windows Desktop Host (portable-cloud/)"]
        MAIN["Electron Main Process<br/>index.ts, host-service.ts, progressive-indexer.ts,<br/>device_scanner.py, FFmpeg/FFprobe"]
        PRELOAD["Preload Bridge<br/>preload/index.ts (contextIsolation: true, sandbox: true)"]
        HR["Host Renderer (React)<br/>P2PContext, PeerManager, BrowseProtocol, Crypto"]
        USB["Connected USB / SSD / Folder"]
        USB <--> MAIN
        MAIN <-->|"IPC & portable-file://"| PRELOAD
        PRELOAD <--> HR
    end

    subgraph VIEWER["Remote Browser Viewer (mobile-view/) or Desktop User Role"]
        VR["Viewer Renderer (React)<br/>P2PContext, PeerManager, BrowseProtocol, Crypto"]
        SW["stream-sw.js (HTTPS HTTP 206 Proxy)"]
        SINK["File Sink: showSaveFilePicker / OPFS / Bounded Blob"]
        VR <--> SW
        VR --> SINK
    end

    VIEWER -->|"HTTPS SPA Load"| VERCEL
    HR <-->|"HTTPS + WSS /room (hostToken)"| W
    VR <-->|"HTTPS + WSS /room (viewerToken)"| W
    HR <-->|"WebRTC RTCDataChannel 'browse'<br/>(DTLS + X25519/HKDF + AES-256-GCM)<br/>STUN / Optional TURN"| VR
```

### Why Cloudflare Workers Are Not Used as File Storage
1. **Privacy & Zero-Knowledge Hosting:** Files stay on the user's physical USB drive; Cloudflare never sees file bytes, filenames, or room encryption keys.
2. **Cost & Free-Tier Scalability:** Routing gigabytes of user media through Workers or R2/KV would incur storage/egress costs and hit free-tier limits. P2P DataChannels offload bandwidth directly to the peers.
3. **Low-Latency Ephemeral Rooms:** Durable Objects (`Room` for in-memory WebSocket routing, `Directory` for short-code state) provide strong single-point coordination per room without maintaining traditional databases.

---

## 2. Windows Desktop Host (`portable-cloud/`)

```mermaid
flowchart LR
    subgraph MAIN["Electron Main Process (src/main/)"]
        IDX["index.ts<br/>Window, IPC, portable-file://,<br/>127.0.0.1:0 Loopback Proxy"]
        DEV["device_scanner.py<br/>+ Win32 PowerShell Fallback"]
        PROG["progressive-indexer.ts<br/>Bounded BFS (concurrency=2)"]
        HS["host-service.ts<br/>validateSafePath, FFprobe/FFmpeg,<br/>Thumb & Preview Caches"]
        VS["viewer-sink.ts<br/>Temp-file + SHA-256 Download Sink"]
        BK["backup-service.ts<br/>LocalBackupService (legacy/startup)"]
        IDX --> DEV
        IDX --> PROG
        IDX --> HS
        IDX --> VS
        IDX --> BK
    end

    subgraph PRE["Preload (src/preload/index.ts)"]
        API["window.electron<br/>window.deviceApi<br/>window.nasApi<br/>window.p2pApi"]
    end

    subgraph REN["Renderer Process (src/renderer/src/)"]
        CTX["ThemeContext -> P2PProvider -> DeviceProvider -> NasProvider"]
        UI["Layout.tsx (RoleSelectPage -> Hoster / User Views)"]
        P2P["P2PContext, PeerManager, BrowseProtocol, Crypto"]
        CTX --> UI
        CTX --> P2P
    end

    MAIN <-->|"contextBridge IPC"| PRE
    PRE <--> REN
```

- **Main Process Security (`src/main/index.ts`):** `BrowserWindow` uses `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`. Local media bypasses `file://` via custom privileged scheme `portable-file://local/?path=...` validated by `getVerifiedMountedPath()`.
- **Drive Discovery:** `device_scanner.py` queries Windows `GetLogicalDrives`, `IOCTL_STORAGE_QUERY_PROPERTY` (`BusType == 7` USB or `RemovableMedia == True`), and `GetVolumeInformationW` (volume serial, label, filesystem), with a PowerShell `DriveInfo::GetDrives()` fallback.
- **Progressive Indexing (`src/main/progressive-indexer.ts`):** Publishes first-level items immediately, then walks subdirectories via bounded concurrent BFS (`concurrency = 2`), skipping `$*`, `._*`, `System Volume Information`, `node_modules`, and symlinks.
- **Media & Storage Caches:** Stored under Electron `userData` (`thumb-cache/`, `video-preview-cache/`). Disconnecting a drive triggers `cancelMediaJobsForRoot()` to abort active FFmpeg processes.
- **Session Lifecycle:** Host creates a room via `POST /create-room`, opens WebSocket to `/room?role=host`, monitors USB mount/serial every 2s (`devices:check-mounted`), and revokes via `POST /revoke-room` on Stop Sharing.

---

## 3. Browser-Based Viewer (`mobile-view/`)

```mermaid
flowchart TB
    APP["App.tsx (ThemeProvider -> P2PProvider -> DeviceProvider -> MobileLayout)"]
    APP -->|"!hasRemoteDrive"| CONN["ConnectPage.tsx<br/>(Code / Link / #code= / QrScannerModal)"]
    APP -->|"hasRemoteDrive"| TABS["BottomNav Tabs"]
    TABS --> FILES["FilesPage.tsx<br/>(Browse, Search, Sort, Filter, Batch Download)"]
    TABS --> PHOTOS["PhotosPage.tsx + Lightbox.tsx<br/>(Date-grouped Grid, sm/md Thumbs, Zoom)"]
    TABS --> VIDEOS["VideosPage.tsx + MediaPlayer.tsx<br/>(FFprobe Check, SW HTTP 206 or 64 MB Buffer)"]
    TABS --> SETTINGS["SettingsPage.tsx<br/>(Signaling URL, Memory Limit, Diagnostics)"]
    FILES --> FV["FileViewer.tsx<br/>(PDF via pdfjs-dist, DOCX via jszip, Text/Code, Audio)"]
    APP --> DOCK["Download Dock & Transfer History"]
```

- **Routing & SPA (`vercel.json`, `vite.config.ts`):** Uses React state/tabs in `MobileLayout.tsx` plus URL `#code=` fragment auto-join in `ConnectPage.tsx`. `vercel.json` rewrites `/(.*)` to `/index.html` so direct paths like `/browse` load cleanly without 404s.
- **Responsive Design:** Single-column mobile-first layout (`TopBar`, `BottomNav`, `DriveSheet` bottom sheet, floating download dock) that also works in desktop Chrome/Safari.
- **Browser Compatibility:** Pure-TS X25519 + `@noble/ciphers` AES-256-GCM allows crypto to work even on plain HTTP LANs, while HTTPS (`https://mobile-view-azure.vercel.app`) unlocks `SubtleCrypto`, `showSaveFilePicker`, OPFS, `BarcodeDetector` QR scanning, and `stream-sw.js` progressive `HTTP 206` streaming.

---

## 4. Cloudflare Infrastructure (`worker/`)

```mermaid
flowchart LR
    REQ["Client HTTPS / WSS Request"] --> INDEX["worker/src/index.js<br/>Rate Limiter + CORS/PNA + verifyRoomRequestAuth()"]
    INDEX -->|"POST /create-room, /resolve-code,<br/>/extend-room, /revoke-room, /status"| DIR["Directory DO (global-directory-v1)<br/>DO KV: directory_state_v1<br/>Short codes, PBKDF2 password hash,<br/>lockout, revoked/expired/offline sets"]
    INDEX -->|"GET /room (Upgrade: websocket)<br/>POST /extend, /close"| ROOM["Room DO (idFromName(roomId))<br/>In-Memory Only (max 5 sockets)<br/>SDP/ICE routing + 10s host grace timer"]
    INDEX -->|"GET /turn-credentials"| TURN["Cloudflare Realtime TURN API<br/>(Optional: falls back to free STUN<br/>when TURN secrets unset)"]
```

- **`worker/src/index.js`:** Router, per-isolate IP rate limiter, CORS + Private Network Access headers, HMAC-SHA256 ticket signer/verifier (`ROOM_SECRET`), and `/turn-credentials` proxy.
- **`worker/src/directory.js` (`Directory` DO):** Singleton `global-directory-v1` persisting short-code entries (`PC-XXXX-XXXX`), PBKDF2-SHA256 optional password hashes, 5-attempt / 300s lockout, and the last 500 `revoked` / `expired` / `hostOffline` room IDs in DO KV (`directory_state_v1`).
- **`worker/src/room.js` (`Room` DO):** Pure in-memory WebSocket relay per `roomId` (zero DO storage API calls), enforcing max 5 sockets (`host` + `v1..v4`), 16,384-char frame cap, 60 msgs / 10s rate limit, and a 10-second host reconnect grace window.


---

# 03 â€” WebRTC & Networking Architecture

## 1. Complete Connection Lifecycle

1. **Room Creation:** Desktop host generates a 256-bit AES room key (`rawKeyHex`) and computes `keyCommitment = SHA-256(rawKeyBytes)`. Host sends `POST /create-room` with `{ keyCommitment, ttlSeconds | neverExpire, password? }` to the Cloudflare Worker (`worker/src/index.js`).
2. **Ticket & Code Issuance:** Worker generates a 24-byte hex `roomId`, signs role-bound HMAC-SHA256 `hostToken` and `viewerToken`, registers the session in `Directory` DO (returning `PC-XXXX-XXXX` short code), and returns `{ roomId, shortCode, expiresAt, neverExpire, hostToken, viewerToken, passwordProtected }`.
3. **Invitation Generation:** Desktop builds `https://mobile-view-azure.vercel.app/#code=PC-XXXX-XXXX` (or `PORT-...` fallback) via `buildSharingUrl()` (`portable-cloud/src/renderer/src/p2p/config.ts`) and renders a QR code + copyable link/code.
4. **Viewer Resolution:** Viewer opens the URL (auto-reading `#code=`) or enters `PC-XXXX-XXXX`. `resolveJoinInput()` (`room-code.ts`) calls `POST /resolve-code` (with optional `password`), receiving `{ roomId, viewerToken, expiresAt, keyCommitment }`.
5. **ICE Server Retrieval:** Host and viewer each call `GET /turn-credentials?...` (`fetchIceServersWithStatus()`). Worker returns Cloudflare TURN credentials if `TURN_KEY_ID` + `TURN_API_TOKEN` are set, or falls back to free STUN (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`) with `turnActive: false`.
6. **Signaling WebSocket:** Host (`role=host`) and viewer (`role=viewer`) open `wss://.../room?id=...&token=...&exp=...&commit=...&role=...` via `SignalingClient` (`signaling.ts`, 15s `ping`/`pong` heartbeat).
7. **Offer / Answer / ICE Exchange:** When `Room` DO broadcasts `{ t: 'peer-joined', id: 'v1' }` to the host, the host creates an `RTCPeerConnection` (`iceCandidatePoolSize: 4`), opens ordered reliable `RTCDataChannel('browse', { ordered: true })`, creates an SDP offer, and sends `{ t: 'signal', to: 'v1', type: 'offer', data }` through `Room` DO. Viewer creates `RTCPeerConnection`, sets remote description, sends `{ type: 'answer' }`, and both trickle ICE candidates (`{ type: 'ice' }`).
8. **DataChannel & E2E Auth:** Once `'browse'` opens, `BrowseProtocol.initiatePeerAuth()` runs the X25519 key wrap (in short-code mode) and AES-GCM `auth-challenge` / `auth-response` handshake, then sends `host-info` (available drives).
9. **Session End / Revocation:** Clicking **Stop Sharing** calls `POST /revoke-room`, marking the room revoked in `Directory` DO and closing all WebSockets in `Room` DO (`1001, 'Session revoked by host'`).

---

## 2. Signaling & WebRTC Establishment Sequences

```mermaid
sequenceDiagram
    participant H as Desktop Host
    participant W as Worker + Directory DO
    participant R as Room DO (WebSocket)
    participant V as Browser/Desktop Viewer

    H->>W: POST /create-room { keyCommitment, ttlSeconds, password? }
    W-->>H: { roomId, shortCode, hostToken, viewerToken, expiresAt }
    H->>W: GET /turn-credentials (hostToken)
    W-->>H: { iceServers: [STUN...], turnActive: false }
    H->>R: WSS /room?role=host&token=hostToken...
    R-->>H: { t: "welcome", id: "host", peers: [] }

    Note over H,V: Host shares https://mobile-view-azure.vercel.app/#code=PC-XXXX-XXXX
    V->>W: POST /resolve-code { code, password? }
    W-->>V: { roomId, viewerToken, expiresAt, keyCommitment }
    V->>W: GET /turn-credentials (viewerToken)
    W-->>V: { iceServers: [STUN...], turnActive: false }
    V->>R: WSS /room?role=viewer&token=viewerToken...
    R-->>V: { t: "welcome", id: "v1", peers: ["host"] }
    R-->>H: { t: "peer-joined", id: "v1" }
```

```mermaid
sequenceDiagram
    participant H as Host PeerManager
    participant R as Room DO
    participant V as Viewer PeerManager

    H->>H: createOffer() + createDataChannel("browse")
    H->>R: { t: "signal", to: "v1", type: "offer", data: sdp }
    R->>V: { t: "signal", from: "host", type: "offer", data: sdp }
    V->>V: setRemoteDescription(offer) + createAnswer()
    V->>R: { t: "signal", to: "host", type: "answer", data: sdp }
    R->>H: { t: "signal", from: "v1", type: "answer", data: sdp }
    par Trickle ICE (STUN srflx / host / prflx)
        H->>R: { t: "signal", to: "v1", type: "ice", data: candidate }
        R->>V: { t: "signal", from: "host", type: "ice", data: candidate }
    and
        V->>R: { t: "signal", to: "host", type: "ice", data: candidate }
        R->>H: { t: "signal", from: "v1", type: "ice", data: candidate }
    end
    H<==>V: RTCDataChannel "browse" OPEN (DTLS 1.2+)
```

---

## 3. NAT Traversal, ICE Restart, Relay Fallback & Failure Handling

- **SDP & ICE Handling (`peers.ts`):**
  - `seenRemoteCandidates` deduplicates remote candidates by `${usernameFragment}|${candidate}|${sdpMid}|${sdpMLineIndex}`.
  - Early ICE candidates arriving before `setRemoteDescription()` are queued in `iceCandidateQueues` and flushed immediately after offer/answer application (`peer-negotiation.test.cjs` verifies early ICE survives offer creation and restart generations are not deduplicated).
- **STUN & Optional TURN (`worker/src/index.js`, `config.ts`):**
  - Free STUN servers (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`) discover public reflexive (`srflx`) IP/port mappings for direct P2P hole-punching.
  - TURN is **optional**: `worker/src/index.js` only calls `https://rtc.live.cloudflare.com/v1/turn/keys/${TURN_KEY_ID}/credentials/generate` when both `TURN_KEY_ID` and `TURN_API_TOKEN` are set. Because no paid TURN subscription is active, `/turn-credentials` returns `turnActive: false` and STUN-only servers.
- **ICE Restart & Reconnection (`peers.ts`, `room.js`):**
  - On `pc.connectionState === 'disconnected'`, desktop `PeerManager.restartPeerIce()` triggers `createOffer({ iceRestart: true })` (if offerer and not `iceRestartInFlight`), and both desktop and mobile start an `8000 ms` `disconnectTimers` watchdog before calling `closePeer()`.
  - On host WebSocket drop, `Room` DO enters a `10000 ms` `hostPendingReconnect` grace window, broadcasting `{ t: 'peer-left', id: 'host', temporary: true }` so viewers wait instead of immediately failing.
- **Relay Fallback & Clean Failure Handling (`P2PContext.tsx`):**
  - Viewers start with `iceTransportPolicy: 'all'`. If `connectionState === 'failed'` or the `22000 ms` handshake timer expires before `sawHostInfo`:
    - If `iceResult.turnActive === true` and `!forceRelay`, the viewer automatically retries with `iceTransportPolicy: 'relay'`.
    - If `iceResult.turnActive === false` (current STUN-only deployment), both `mobile-view` and `portable-cloud` tear down sockets cleanly (`teardownSocketsOnly()` / `cleanupConnections()`) and surface an explicit NAT/firewall failure message instead of hanging indefinitely.
- **Transport Diagnostics (`getConnectionDiagnostics` in `peers.ts`):** Inspects `pc.getStats()` `selectedCandidatePairId` / nominated `candidate-pair` to report `connectionType` (`'direct' | 'relayed' | 'unknown'`), `localCandidateType`, `remoteCandidateType`, `transportProtocol`, `rttMs`, `bytesSent`, `bytesReceived`, `connectDurationMs`, and `failureCount` (with raw IPs scrubbed in exported diagnostics).


---

# 04 â€” Security & Encryption Architecture

## 1. Threat Model & Trust Boundaries

- **Cloudflare Edge (`worker/`):** Untrusted with file contents and room encryption keys. Enforces rate limits, room ticket HMAC verification, short-code brute-force lockout, and signaling schema validation.
- **Host Desktop (`portable-cloud/`):** Trusted owner of physical storage. Enforces path containment (`validateSafePath`), read-only viewer policy, drive serial identity verification, and per-peer DataChannel authentication.
- **Browser / Desktop Viewer (`mobile-view/`, `portable-cloud/` User role):** Untrusted until proving possession of the room key via DataChannel challenge-response (`auth-challenge` / `auth-response`).

---

## 2. Authentication & Access-Code Flow

```mermaid
sequenceDiagram
    participant H as Desktop Host
    participant W as Worker (/create-room, /resolve-code)
    participant D as Directory DO
    participant V as Viewer

    H->>H: Generate 256-bit AES key (rawKeyHex) + keyCommitment = SHA256(key)
    H->>W: POST /create-room { keyCommitment, ttlSeconds, password? }
    W->>W: Sign HMAC-SHA256 hostToken & viewerToken (ROOM_SECRET)
    W->>D: POST /register { roomId, viewerToken, hostTokenHash, keyCommitment, passwordHash }
    D-->>W: shortCode = PC-XXXX-XXXX (alphabet excludes 0,1,I,O)
    W-->>H: { roomId, shortCode, hostToken, viewerToken, expiresAt }

    V->>W: POST /resolve-code { code, password? }
    W->>D: POST /resolve
    D->>D: Check 20/min IP limit, revoked/offline/expired, 5-attempt/300s lockout, PBKDF2 password
    D-->>W: { roomId, viewerToken, expiresAt, keyCommitment }
    W-->>V: Ticket (no hostToken, no rawKeyHex)

    Note over H,V: Over WebRTC DataChannel (Short-Code Mode)
    H->>V: { t: "auth-challenge", nonce (32B), roomId, peerId }
    V->>V: Generate ephemeral X25519 keypair
    V->>H: { t: "key-req", x25519Pub }
    H->>H: Wrap rawKeyHex via HKDF-SHA256(X25519) + AES-256-GCM (AAD=roomId:shortCode)
    H->>V: { t: "key-res", x25519Pub, iv, wrappedKey }
    V->>V: Unwrap rawKeyHex & verify SHA256(rawKeyHex) === keyCommitment
    V->>H: { t: "auth-response", iv, ciphertext: AES-GCM({ nonce, roomId, peerId }) }
    H->>H: Decrypt & verify nonce, roomId, peerId -> add to authenticatedPeers
    H->>V: { t: "auth-ok" } + { t: "host-info", devices }
```

---

## 3. Cryptographic Primitives & Exact Parameters

| Mechanism | Algorithm / Format | Implementation Location | Purpose |
|---|---|---|---|
| **Room Ticket Signing** | HMAC-SHA256 over `${roomId}.${expiresAt}.${keyCommitment}.${role}` with `ROOM_SECRET` | `worker/src/index.js` (`signRoomTicket`, `verifyHmac`) | Binds `roomId`, `exp`, `keyCommitment`, and `role` (`host` vs `viewer`) |
| **Short-Code Password Hash** | PBKDF2-HMAC-SHA256, `10,000` iterations, 16-byte salt, 256-bit hash | `worker/src/directory.js` (`hashAccessPassword`) | Protects optional room passwords without storing plaintext |
| **Short-Code Key Exchange** | Pure-TS RFC 7748 X25519 (`P25519 = 2^255 - 19`, `A24 = 121665`, basepoint `9`); rejects all-zero shared secret | `portable-cloud/.../p2p/x25519.ts`, `mobile-view/.../p2p/x25519.ts` | Ephemeral key agreement; works on both HTTPS and HTTP LAN |
| **Key Derivation** | HKDF-SHA256 with salt `'PortableCloud-X25519-Wrap-v1'`, info `${roomId}:${shortCode}`, 32-byte output | `x25519.ts` (`deriveX25519WrapKeyBytes`) | Derives AES-256 wrap key for `rawKeyHex` |
| **Key Commitment** | `SHA-256(rawKeyBytes)` (lowercase 64-char hex) | `room-code.ts`, `x25519.ts` (`sha256HexSync`) | Prevents MITM key substitution during `key-res` |
| **Content & Auth Encryption** | AES-256-GCM (128-bit tag). Dual backend: WebCrypto `SubtleCrypto` on HTTPS/Electron, `@noble/ciphers/aes.js` (`gcm`) fallback on HTTP LAN | `crypto.ts` (`encryptChunk`, `decryptChunk`, `encryptAuthProof`, `decryptAuthProof`) | Encrypts every DataChannel file chunk & auth proof |
| **Chunk Nonce & AAD** | 12-byte IV: `[4B random noncePrefix][4B reqId BE][4B seq BE]`; 4-byte AAD: `[4B seq BE]` | `crypto.ts` (`buildNonce`) | Prevents chunk replay, reordering, or cross-transfer tampering |
| **File Integrity** | Incremental SHA-256 over decrypted plaintext chunks + exact byte-count & `totalChunks` check | `crypto.ts` (`IncrementalSha256`), `browse-protocol.ts`, `viewer-sink.ts` | Rejects corrupted, truncated, or out-of-order downloads |

*(Note: `crypto.ts` also retains legacy WebCrypto ECDH P-256 wrap helpers (`PortableCloud-ECDH-Wrap-v1`) and `createRoomProof`/`verifyRoomProof`, while active sessions use X25519 + `encryptAuthProof`/`decryptAuthProof`.)*

---

## 4. Worker, Host & Viewer Security Controls

- **Worker Endpoint & Signaling Validation (`worker/src/index.js`, `worker/src/room.js`):**
  - Fails closed (`503`) if `ROOM_SECRET` is missing.
  - Per-isolate IP rate limits (`20/min` `/create-room` & `/resolve-code`, `30/min` `/extend-room`, `/revoke-room`, `/turn-credentials`, `60/min` `/room`).
  - `Room` DO caps sockets at `5`, frames at `16,384` chars, signaling rate at `60` msgs / `10s`, enforces hostâ†”viewer routing, and sanitizes SDP (`<= 14,000` chars) and ICE candidates (`<= 2,048` chars).
- **Session Expiration & Revocation:** `POST /revoke-room` verifies host HMAC, records `revoked` in `Directory` DO (returning HTTP `410` on subsequent `/resolve-code` or `/room` attempts), and closes all sockets in `Room` DO.
- **Filesystem Containment (`portable-cloud/src/main/host-service.ts`):**
  - `validateSafePath()` strips control chars, resolves virtual P2P paths against `allowedRoot` (verified in `knownMountedPaths`), calls `realpath()` to resolve symlinks, and verifies `relative(resolvedRoot, safeTarget)` does not start with `..` or become absolute.
  - Read-only enforcement: `BrowseProtocol` exposes zero write/delete/rename/upload commands to viewers.
  - Drive serial verification (`devices:check-mounted` every 2s): unplugging a drive pauses/revokes sharing and cancels active transfers; inserting a different USB drive on the same drive letter blocks auto-restore.
- **Electron & SVG Hardening:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; `sanitizeSvg()` strips `<script>`, `on*` handlers, and `javascript:` URIs before SVG preview.
- **Secrets Hygiene:** `ROOM_SECRET` lives only in `worker/.dev.vars` (local) and Wrangler secrets (production). `vite` `VITE_*` variables contain only public URLs (`VITE_CLOUDFLARE_SIGNALING_URL`, `VITE_PUBLIC_VIEWER_URL`), and `.env.production` is gitignored.


---

# 05 â€” Complete File Transfer Architecture

## 1. End-to-End File Transfer Data Flow

Files are **never** uploaded to Cloudflare or Vercel. Every byte travels from the host's mounted drive through Electron IPC, gets encrypted chunk-by-chunk with AES-256-GCM, and flows over `RTCDataChannel` directly to the viewer's verified download sink.

```mermaid
sequenceDiagram
    participant UI as Viewer UI (mobile-view / User role)
    participant BP_V as Viewer BrowseProtocol
    participant DC as RTCDataChannel ("browse")
    participant BP_H as Host BrowseProtocol
    participant IPC as Electron Main (host-service.ts)
    participant USB as Physical USB Drive

    UI->>BP_V: downloadFile / getFileBlob / getFileRange
    BP_V->>DC: { t: "file-get", reqId, deviceId, path, offset?, length? }
    DC->>BP_H: JSON control frame
    BP_H->>IPC: hostGetFileMeta(path) (validateSafePath + SHA-256 for full download)
    IPC->>USB: stat() + streaming SHA-256 read
    USB-->>IPC: size, modified, sha256
    BP_H-->>DC: { t: "file-preparing", reqId } (4s keepalive if hashing large file)
    BP_H->>DC: { t: "file-start", reqId, size, totalChunks, chunkSize: 16384, noncePrefix, sha256 }

    loop seq = 0 .. totalChunks - 1
        BP_H->>IPC: hostReadFileChunk(path, offset, 16384)
        IPC->>USB: pread 16 KiB slice
        USB-->>BP_H: plaintext bytes
        BP_H->>BP_H: AES-256-GCM encrypt (IV=noncePrefix|reqId|seq, AAD=seq)
        BP_H->>DC: sendWithBackpressure(binaryFrame: [reqId][seq][ciphertext+tag])
        Note over DC: Pause if bufferedAmount > 2 MiB until bufferedamountlow (512 KiB)
        DC-->>BP_V: ArrayBuffer binary frame
        BP_V->>BP_V: Decrypt + verify strict seq === nextSeq + update IncrementalSha256
        BP_V->>UI: Write to sink (Desktop temp / FSA / OPFS / Blob) + update progress
    end

    BP_H->>DC: { t: "file-end", reqId, sha256 }
    BP_V->>BP_V: Verify nextSeq === totalChunks && receivedBytes === size && digestHex === sha256
    BP_V-->>UI: Finalize file (rename to Downloads / trigger download) or abort & unlink on mismatch
```

---

## 2. Protocol & Framing Details (`browse-protocol.ts`)

- **Constants:**
  - `CHUNK_SIZE = 16384` (16 KiB plaintext per chunk).
  - `TRANSFER_TIMEOUT_MS = 30000` (30s inactivity timeout; refreshed by `file-preparing` every 4s during pre-transfer SHA-256 hashing and by each received chunk).
  - `LS_TIMEOUT_MS = 20000` (20s timeout for directory listings; large listings split into `ls-res-part` chunks within `safeLimit` up to `MAX_LS_PARTS = 4096` / `24 MiB`).
- **Binary Chunk Layout:**
  - Bytes `0..3`: `reqId` (uint32 big-endian)
  - Bytes `4..7`: `seq` (uint32 big-endian, must match `incoming.nextSeq` strictly)
  - Bytes `8..N`: AES-256-GCM ciphertext + 16-byte authentication tag.
- **Backpressure (`peers.ts`: `sendWithBackpressure`):**
  - `dc.bufferedAmountLowThreshold = 524288` (512 KiB).
  - Before sending a frame, loops while `dc.bufferedAmount > 2097152` (2 MiB), awaiting `'bufferedamountlow'` (with `15000 ms` timeout and `'close'`/`'error'` abort).
  - Validates JSON control frames against `pc.sctp.maxMessageSize` (default `65536` bytes).
- **Cancellation & Disconnect Cleanup:**
  - Viewer sends `{ t: 'file-cancel', reqId }` and aborts its local sink/temp file.
  - Host checks `ActiveHostTransfer.cancelled` before each chunk loop iteration and cleans up on `onDataChannelClose`.

---

## 3. Viewer Download Sinks & Memory Management

### Desktop Viewer (`portable-cloud/src/main/viewer-sink.ts`)
1. `viewer:init-save` sanitizes `fileName`, verifies destination inside `app.getPath('downloads')`, opens a `WriteStream` to `temp/pcloud_<uuid>_<safeName>`, and initializes Node `crypto.createHash('sha256')`.
2. `viewer:configure-save` locks `totalExpectedBytes` and `sha256Expected` before chunks arrive.
3. `viewer:write-chunk` enforces `configured === true`, byte ceiling, stream `drain` backpressure, and updates SHA-256.
4. `viewer:finalize-save` closes the stream, verifies exact byte count + SHA-256, and moves temp â†’ `Downloads` (`rename` with `EXDEV` `copyFile` + `rename` fallback). Failure/cancel unlinks the temp file.

### Mobile / Browser Viewer (`mobile-view/src/p2p/disk-sink.ts` & `browse-protocol.ts`)
1. **File System Access API (`tryCreatePickerSink`):** On HTTPS Chromium desktop/Android browsers supporting `window.showSaveFilePicker()`, streams decrypted chunks directly to disk (`FileSystemWritableFileStream`).
2. **OPFS Staging Fallback (`tryCreateOpfsSink`):** On HTTPS browsers without `showSaveFilePicker()` (e.g., iOS Safari / Firefox), checks `navigator.storage.estimate()` quota and writes chunks to an Origin Private File System temp file (`pcloud_tmp_*`), then triggers browser download via `handle.getFile()` and deletes the temp file 15s later.
3. **Bounded In-Memory Blob Fallback:** On plain HTTP origins (where `isSecureContext === false`) or browsers without OPFS, chunks collect in memory up to `getMobileMemoryLimitBytes()` (`DEFAULT_MOBILE_MEMORY_LIMIT_MB = 64` MB, configurable `16â€“512` MB in Settings). Files exceeding that limit are rejected cleanly in `file-start` with guidance to use HTTPS or a supported browser.


---

# 06 â€” Media Processing Pipeline

## 1. Media Pipeline Overview

```mermaid
flowchart TB
    SRC["Source File on Mounted Drive (validateSafePath)"] --> TYPE{"File Type"}

    TYPE -->|"Image (jpg, png, webp, gif, bmp, svg, heic, heif, avif, tif, tiff)"| IMG["hostGetPhotoThumbnailPath()"]
    IMG -->|"sm (360px, q=6) / md (1280px, q=4)"| CACHE_P["userData/thumb-cache/<sha256>.jpg<br/>(Max 800 files / 256 MiB)"]
    CACHE_P -->|"Local"| PF_IMG["portable-file://local/?path=...&thumb=sm|md"]
    CACHE_P -->|"Remote P2P"| P2P_IMG["BrowseProtocol: photo-thumb -> photo-thumb-res (base64 JPEG)"]

    TYPE -->|"Video (mp4, mov, mkv, avi, webm, m4v, mpeg)"| VID_T["hostGetVideoThumbnail()<br/>(FFmpeg -ss 2 -> fallback -ss 0, 360px JPEG)"]
    TYPE -->|"Video Playback"| PROBE["hostProbeVideo() -> FFprobe JSON (.vmeta.json cache)"]
    PROBE --> CHECK["checkBrowserVideoSupport()<br/>(canPlayType, MediaSource, pixFmt, PCM audio)"]
    CHECK -->|"Supported"| STREAM["Direct Stream:<br/>Local: portable-file:// (HTTP 206)<br/>Desktop Remote: 127.0.0.1:0 Loopback (HTTP 206)<br/>Mobile HTTPS: stream-sw.js (HTTP 206, <=4 MB ranges)"]
    CHECK -->|"Unsupported or onCodecError"| PREVIEW["hostGetOrCreateVideoPreview()"]
    PREVIEW -->|"videoCodec === h264 & 8-bit 4:2:0"| REMUX["Fast-Path Remux:<br/>-c:v copy + (-c:a copy | aac 128k) +faststart"]
    PREVIEW -->|"HEVC / ProRes / 10-bit / Remux Fail"| XCODE["libx264 Fallback:<br/>scale<=1280, yuv420p, veryfast crf 24, aac 128k, +faststart"]
    REMUX --> CACHE_V["userData/video-preview-cache/<sha256>.preview.mp4<br/>(Max 20 files / 2 GiB)"]
    XCODE --> CACHE_V
```

All FFmpeg/FFprobe work runs through `withMediaSlot()` (`MAX_MEDIA_JOBS = 2` in `portable-cloud/src/main/host-service.ts`), using `mediaTool()` (`process.resourcesPath/media-tools/{ffmpeg,ffprobe}.exe` in packaged Windows builds via `portable-cloud/build/package-media.cjs`, falling back to `PATH`).

---

## 2. Images (`host-service.ts`, `main/index.ts`, `Photo.ts`, `PhotoCard.tsx`, `Lightbox.tsx`)

- **Classified Extensions (`classifyFile` & `scanDevice`):** `.jpg`, `.jpeg`, `.png`, `.gif`, `.webp`, `.bmp`, `.heic`, `.heif`, `.avif`, `.tif`, `.tiff`, `.svg`. AppleDouble `._*` files are filtered out in both `scanDevice()` and `hostListDirectory()`.
- **Thumbnail Generation & Caching (`hostGetPhotoThumbnailPath`):**
  - Sizes: `'sm'` (`scale='min(360,iw)':-2`, `-q:v 6`) for grids; `'md'` (`scale='min(1280,iw)':-2`, `-q:v 4`) for Lightbox previews.
  - Cache key: `sha256('${MEDIA_CACHE_VERSION}:pthumb:${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}:${size}')` (`MEDIA_CACHE_VERSION = 'media-cache-v2'`).
  - Deduplication: `inflightPhotoThumbs` Map prevents duplicate FFmpeg runs for the same key.
  - Atomic writes via `.tmp.jpg` + `rename`; max output `512 KiB`; `pruneFileCacheBySuffix()` bounds cache to `800` files / `256 MiB`.
  - Background pre-warmer in `portable-cloud/src/renderer/src/context/NasContext.tsx` pre-generates `sm` thumbnails sequentially (1 at a time, 90 ms yield, max 160 items).
- **Large & Special Formats:**
  - `TIFF`, `WebP`, `PNG`, `JPEG` thumbnailing is verified via `media-pipeline.test.cjs` (corrupt inputs return `null` cleanly).
  - `HEIC`/`HEIF`/`AVIF` are classified as `'image'` and have MIME entries in `getLocalMimeType()`, though decoding depends on FFmpeg decoder support and Chromium/Safari native support; if a Lightbox image fails to load, `Lightbox.tsx` shows a Download Original fallback.

---

## 3. Videos (`host-service.ts`, `video-support.ts`, `VideosPage.tsx`, `FileViewer.tsx`, `MediaPlayer.tsx`)

- **Probing (`hostProbeVideo`):** Runs `ffprobe -v quiet -print_format json -show_format -show_streams` (`6000 ms` timeout) and caches `.vmeta.json` (`container`, `videoCodec`, `videoProfile`, `audioCodec`, `pixFmt`, `durationSec`, `width`, `height`, `fps`).
- **Codec & Compatibility Detection (`video-support.ts` on desktop & mobile):**
  - Inspects `pixFmt` (`10le`/`10be`/`12le`/`12be`/`422`/`444`) and audio codecs (`pcm_u8`, `pcm_s16le`, `pcm_s16be`, `pcm_s24le`, `pcm_s24be`, `pcm_s32le`, `pcm_f32le`, `twos`, `sowt`, `alaw`, `mulaw`), plus `HTMLMediaElement.canPlayType()` and container checks.
  - Both upfront compatibility rejection and `<video>` runtime `MEDIA_ERR_SRC_NOT_SUPPORTED` / `MEDIA_ERR_DECODE` (`onCodecError`) automatically trigger preview generation (`forcePreview`).
- **Remuxing & Transcoding (`hostGetOrCreateVideoPreview`):**
  - Cache key: `sha256('${MEDIA_CACHE_VERSION}:vpreview:${safeFile}:${s.size}:${Math.floor(s.mtimeMs)}')`. Deduplicated via `inflightPreviewJobs`, pruned at `20` files / `2 GiB`.
  - **Fast-path remux:** If `videoCodec === 'h264'` and `pixFmt` is `yuv420p` / `yuvj420p` / undefined, runs `-c:v copy` (audio `copy` if `aac`, else `-c:a aac -b:a 128k -ac 2`) with `-movflags +faststart` (`180s` timeout).
  - **Transcode fallback:** `libx264 -preset veryfast -crf 24 -pix_fmt yuv420p -vf "scale='min(1280,iw)':-2" -c:a aac -b:a 128k -ac 2 -movflags +faststart` (`600s` timeout).
- **Progressive Playback, Seeking & Cancellation:**
  - **Local Desktop:** `portable-file://` parses `Range: bytes=...` (`2 MiB` slice cap, `HTTP 206` / `416`).
  - **Remote Desktop:** `ensureStreamServer()` (`127.0.0.1:0` authenticated by `streamToken`) serves `HTTP 206` slices fetched via `BrowseProtocol.getFileRange()` (`<= 4 MiB` verified chunks).
  - **Remote Mobile:** On HTTPS, `stream-sw.js` intercepts `/__p2p_stream__/*` via `MessageChannel` (`video-stream.ts`: `512 KiB` aligned reads, `MAX_CACHE_SEGMENTS = 8`); on plain HTTP LAN, falls back to buffered `Blob` up to `getMobileMemoryLimitBytes()` (`64 MB` default).
  - **Drive Disconnect Cancellation:** `activeMediaControllers` tracks `AbortController` per active FFmpeg job; `cancelMediaJobsForRoot(rootPath)` aborts jobs and unlinks `.tmp.mp4` when a drive unmounts.

---

## 4. Audio & Documents

- **Audio:** Classified extensions `.mp3`, `.wav`, `.aac`, `.flac`, `.ogg`, `.m4a`. Desktop plays locally via `NasContext`'s persistent `<audio>` engine + mini-player (`MusicPage.tsx`) and `hostProbeAudio()` metadata; mobile plays via `MediaPlayer` (`kind="audio"`) inside `FileViewer.tsx` (using `stream-sw.js` progressive streaming on HTTPS or bounded `Blob` on HTTP). Note: `audio-probe` is local IPC only (`files:audio-probe`), not exposed over `BrowseProtocol`.
- **Documents:**
  - **PDF:** Desktop `FileViewer.tsx` embeds `<iframe src={mediaUrl}>`; Mobile `PdfPreview.tsx` uses `pdfjs-dist` (`<canvas>` pagination + zoom `75%â€“200%`).
  - **Word (`.docx`):** Desktop local uses main-process `yauzl` (`readWordDocument()`, up to 20 MB `word/document.xml`) + `DOMParser`; desktop remote shows a Download prompt; mobile uses dynamic `jszip` + `DOMParser`.
  - **Text / Code / SVG:** Text/code sliced to `300,000` chars (desktop) or `512 KB` (mobile); SVGs sanitized via `sanitizeSvg()`; unsupported formats (including `.zip`) show a Download fallback.


---

# 07 â€” Complete Feature Inventory

| Feature | Description | Implementation Location | Status | Verification Evidence |
|---|---|---|---|---|
| **Two-Role Entry & Switching** | Hoster vs User role selection & persisted switching | `portable-cloud/.../pages/RoleSelectPage.tsx`, `Layout.tsx` | Implemented and verified | `desktop-smoke.cjs` switches Hoster (12 nav) â†” User (8 nav) |
| **USB / External Drive Discovery** | Win32 IOCTL USB/Removable detection + PowerShell fallback | `portable-cloud/src/main/device_scanner.py`, `index.ts` | Implemented and verified | Verified on physical `E: Drive` & `desktop-smoke.cjs` |
| **Custom Folder Sharing** | Add/remove non-system folders (`userData/custom-storage-roots.json`) | `portable-cloud/src/main/index.ts` (`storage:add-folder`) | Implemented and verified | Used by `desktop-smoke.cjs` (`Acceptance fixture`) |
| **Progressive Drive Indexing** | Publishes first-level items fast, indexes nested tree concurrently | `portable-cloud/src/main/progressive-indexer.ts`, `DeviceContext.tsx` | Implemented and verified | `performance.test.cjs` (10,000 files: `30.72 ms` L1 / `4.5s` tree) |
| **LIVE Sharing & Session Expiry** | Create room (`15mâ€“24h`, Custom, `No Expiry`), extend, password | `portable-cloud/.../p2p/P2PContext.tsx`, `HomePage.tsx`, `worker/src/index.js` | Implemented and verified | `worker` `12/12` tests + live Worker `/create-room` & `/extend-room` |
| **Public Sharing Links & Short Codes** | `PC-XXXX-XXXX` codes + `https://mobile-view-azure.vercel.app/#code=...` | `portable-cloud/.../p2p/config.ts`, `room-code.ts`, `worker/src/directory.js` | Implemented and verified | Live Worker `/resolve-code` + cross-network friend test |
| **QR Code Generation & Scanning** | QR display/PNG export on host; `BarcodeDetector` camera scanner on viewer | `HomePage.tsx`, `QrScannerModal.tsx` | Implemented but not fully verified | QR rendering verified; camera scan depends on browser `BarcodeDetector` |
| **Browser Viewer (`mobile-view`)** | Responsive SPA on Vercel Hobby for browsing, previewing, downloading | `mobile-view/src/App.tsx`, `MobileLayout.tsx`, `ConnectPage.tsx` | Implemented and verified | `mobile-view` build passes; HTTP `200` on Vercel; friend cross-network test |
| **Room & DataChannel Auth** | HMAC-SHA256 `hostToken`/`viewerToken` + X25519 + AES-GCM challenge | `worker/src/index.js`, `x25519.ts`, `crypto.ts`, `browse-protocol.ts` | Implemented and verified | `worker` `12/12` tests + `desktop-smoke.cjs` WebRTC transfer |
| **Directory Browsing & Navigation** | Virtual drive-relative paths, chunked `ls-res-part`, breadcrumbs | `browse-protocol.ts`, `FilesPage.tsx` | Implemented and verified | `desktop-smoke.cjs` & physical cross-network test |
| **Search, Sort & AppleDouble Filter** | `Ctrl+K` keyboard search, sort/filter, `._*` AppleDouble exclusion | `GlobalSearchModal.tsx`, `FilesPage.tsx`, `host-service.ts` | Implemented and verified | `desktop-smoke.cjs` (10,000 files) & `media-pipeline.test.cjs` |
| **Photos & Thumbnail Pipeline** | FFmpeg `sm` (`360px`) / `md` (`1280px`) JPEG disk cache, Lightbox zoom | `host-service.ts`, `PhotoCard.tsx`, `Lightbox.tsx`, `PhotosPage.tsx` | Implemented and verified | `performance.test.cjs` (`2.52 ms` warm) & `media-pipeline.test.cjs` |
| **Videos & Codec Fallback Pipeline** | FFprobe detection, H.264+PCM remux, `libx264` transcode, HTTP `206` proxy | `host-service.ts`, `video-support.ts`, `VideosPage.tsx`, `MediaPlayer.tsx` | Implemented and verified | `media-pipeline.test.cjs` (`182.1 ms` remux / `306.2 ms` transcode) + `desktop-smoke.cjs` |
| **Music / Audio Playback** | Persistent desktop mini-player + `hostProbeAudio`; mobile `MediaPlayer` | `NasContext.tsx`, `MusicPage.tsx`, `mobile-view/.../MediaPlayer.tsx` | Implemented and verified | `desktop-smoke.cjs` verifies playback persists across navigation |
| **Document Previews (PDF/DOCX/Text)** | Desktop `iframe`/local `yauzl`; Mobile `pdfjs-dist`/`jszip`; 300K/512K text | `FileViewer.tsx`, `PdfPreview.tsx`, `main/index.ts` | Partially implemented | Desktop `.txt` verified in `desktop-smoke.cjs`; desktop remote `.docx` shows download prompt; `.zip` preview not implemented |
| **Encrypted File Downloads & Integrity** | `16 KiB` AES-GCM chunks, backpressure, incremental SHA-256, exact size check | `browse-protocol.ts`, `viewer-sink.ts`, `disk-sink.ts` | Implemented and verified | `desktop-smoke.cjs` (`104,873,984` bytes) & friend cross-network test |
| **Session Revocation & Grace Window** | `POST /revoke-room` (`410`), 10s host reconnect grace, USB serial check | `worker/src/room.js`, `directory.js`, `P2PContext.tsx` | Implemented and verified | `worker` `12/12` tests + live Worker `410` after `/revoke-room` |
| **Optional TURN Relay** | `/turn-credentials` + automatic `'relay'` fallback when configured | `worker/src/index.js`, `P2PContext.tsx` | Partially implemented | Unit-tested in `worker` (`12/12`); **no paid TURN credentials configured** in production |
| **Drive & Storage Analytics** | Capacity/usage bars, snapshot history, SHA-256 duplicate finder | `DrivesPage.tsx`, `StorageAnalyticsPage.tsx`, `StorageReview.tsx` | Implemented and verified | `desktop-smoke.cjs` verifies `Drives` & `Storage Analytics` across 10,000 files |
| **Local Backup & Restore** | Scheduled/manual verified local backups (`backup-service.ts`) | `portable-cloud/src/main/backup-service.ts` | Deprecated or removed (from UI) | `backup.test.cjs` (`6/6`) + startup recovery in `desktop-smoke.cjs`; `BackupCenterPage.tsx` removed from active nav |
| **Legacy NAS Admin Pages** | `ActivityPage`, `AppsPage`, `NetworkCenterPage`, `SharingHistoryPage`, `SystemMonitorPage` | `portable-cloud/src/renderer/src/pages/` | Deprecated or removed | Unreferenced in `Layout.tsx` / `Sidebar.tsx` after two-role simplification |
| **Multi-Viewer Relay Tree** | 1-to-4 cut-through chunk forwarding described in `guidelines.md` | *(none)* | Not implemented | Host connects directly to up to 4 viewers (`Room` DO cap = 5 sockets) |


---

# 08 â€” Technology Stack

*(Exact versions extracted directly from `portable-cloud/package.json`, `mobile-view/package.json`, `worker/package.json`, and observed runtime tools.)*

## 1. Desktop Application (`portable-cloud/`)

| Technology | Exact Version / Spec | Where Used | Why Used |
|---|---|---|---|
| **Electron** | `^39.2.6` | `portable-cloud/src/main/`, `preload/` | Cross-platform desktop shell, native filesystem/USB access, `BrowserWindow`, `protocol.handle('portable-file')` |
| **electron-vite** | `^5.0.0` | Build & dev (`electron-vite dev/build`) | Unified Vite bundling for Electron main, preload, and renderer |
| **electron-builder** | `^26.0.12` | `electron-builder.yml`, `npm run build:win` | Windows NSIS installer packaging + `afterPack` hook (`package-media.cjs`) |
| **React / React DOM** | `^19.2.1` | `portable-cloud/src/renderer/` | Desktop UI components and context state management |
| **TypeScript** | `^5.9.3` | `portable-cloud/src/` | Static type checking (`tsconfig.node.json`, `tsconfig.web.json`) |
| **Vite** | `^7.2.6` (`@vitejs/plugin-react ^5.1.1`) | Renderer & SSR main/preload build | Fast HMR and production bundling |
| **Framer Motion** | `^13.4.1` | Desktop UI transitions | Modals and UI motion |
| **Lucide React** | `^1.47.0` | Icons & Cloud brand logo | Consistent vector iconography |
| **yauzl** | `^2.10.0` | `src/main/index.ts` (`readWordDocument`) | Streaming `.docx` `word/document.xml` extraction in main process |
| **@electron-toolkit/utils** | `^4.0.0` | `src/main/index.ts` | Electron app ID, optimizer, and dev/prod helpers |
| **Python 3 + Win32 `ctypes`** | System Python (`python.exe` / `py.exe -3`) | `src/main/device_scanner.py` | `IOCTL_STORAGE_QUERY_PROPERTY` USB bus detection + volume serial numbers (PowerShell fallback if absent) |
| **FFmpeg & FFprobe** | Bundled on Win32 via `package-media.cjs`; tested locally on `N-121271-g74115b017c-20250930` | `src/main/host-service.ts`, `build/package-media.cjs` | Video/audio codec probing, photo/video JPEG thumbnails, H.264+PCM remuxing, `libx264` preview transcoding |
| **Node Test Runner + `esbuild`** | Node.js `v24.15.0` (`node --test`), `esbuild` (via Vite) | `portable-cloud/tests/*.test.cjs`, `desktop-smoke.cjs` | Unit/media/ICE/performance tests and live Electron E2E smoke test |

---

## 2. Browser Viewer (`mobile-view/`)

| Technology | Exact Version / Spec | Where Used | Why Used |
|---|---|---|---|
| **React / React DOM** | `^19.0.0` | `mobile-view/src/` | Mobile & desktop browser UI |
| **TypeScript** | `^5.7.3` | `mobile-view/src/` | Type safety (`tsc --noEmit -p tsconfig.app.json`) |
| **Vite** | `^6.1.0` (`@vitejs/plugin-react ^4.3.4`) | `mobile-view/vite.config.ts` | Production SPA bundle (`dist/`) |
| **@noble/ciphers** | `^2.5.0` | `mobile-view/src/p2p/crypto.ts` | Pure-JS AES-256-GCM fallback when `crypto.subtle` is unavailable (HTTP LAN) |
| **pdfjs-dist** | `^6.5.438` | `mobile-view/src/components/FileViewer/PdfPreview.tsx` | Client-side canvas PDF rendering with zoom & pagination |
| **jszip** | `^3.10.1` | `mobile-view/src/components/FileViewer/FileViewer.tsx` | Client-side `.docx` XML parsing (lazy-loaded) |
| **Framer Motion** | `^12.4.7` | Mobile UI | Smooth sheets and transitions |
| **Lucide React** | `^0.475.0` | Mobile UI | Icons |
| **Browser Web APIs** | WebRTC (`RTCPeerConnection`, `RTCDataChannel`), Service Worker (`stream-sw.js`), `showSaveFilePicker`, OPFS, `BarcodeDetector` | `mobile-view/src/p2p/`, `public/stream-sw.js`, `QrScannerModal.tsx` | Direct P2P transport, HTTP `206` progressive streaming, disk-backed large-file downloads, QR scanning |
| **Vercel Hobby** | `rohan-1425/mobile-view` | Hosting | Free HTTPS static SPA hosting with `vercel.json` rewrites |

---

## 3. Signaling Backend (`worker/`)

| Technology | Exact Version / Spec | Where Used | Why Used |
|---|---|---|---|
| **Cloudflare Workers** | `compatibility_date = "2026-10-01"` | `worker/src/index.js` | Edge HTTP router, HMAC-SHA256 room auth, rate limiting, TURN credential proxy |
| **Cloudflare Durable Objects** | `Room` (`v1`), `Directory` (`v2`) (`new_sqlite_classes`) | `worker/src/room.js`, `worker/src/directory.js` | Single-instance WebSocket signaling coordinator per room & persistent short-code directory |
| **Wrangler** | `^3.114.0` (CLI `3.114.17`) | `worker/package.json`, `wrangler.toml` | Local dev (`wrangler dev --ip 0.0.0.0`), secret management, deployment (`wrangler deploy`) |
| **Web Crypto API** | Cloudflare Workers runtime `crypto.subtle` | `worker/src/index.js`, `directory.js` | HMAC-SHA256 ticket signing/verification, SHA-256, PBKDF2-HMAC-SHA256 |
| **Node Test Runner** | `node --test src/*.test.js` | `worker/src/*.test.js` | Unit testing Worker routing, auth, DO persistence, and grace window |


---

# 09 â€” Codebase Directory Map

## Root Workspace (`Codebase/`)

- `portable-cloud/` â€” Electron + React + TypeScript desktop application (Hoster & User modes).
- `mobile-view/` â€” React + TypeScript + Vite standalone browser viewer deployed to Vercel Hobby.
- `worker/` â€” Cloudflare Worker & Durable Objects signaling backend.
- `docs/project-intelligence/` â€” This technical knowledge base.
- `.agents/skills/portable-cloud-deployment/SKILL.md` â€” Workspace deployment skill.
- Root docs: `README.md`, `DEPLOYMENT.md`, `SECURITY.md`, `TESTING.md`, `TROUBLESHOOTING.md`, `PROJECT_CONTEXT.md`, `PORTABLE_CLOUD_PROGRESS.md`, `PORTABLE_CLOUD_ENGINEERING_AUDIT.md`, `guidelines.md`, `implementation-plan.md`.

---

## `portable-cloud/` (Desktop App)

### Build, Packaging & Config
- `portable-cloud/package.json` â€” Scripts (`dev`, `build`, `build:win`, `start`, `test`) and dependencies.
- `portable-cloud/electron-builder.yml` â€” NSIS/DMG/Linux packaging config, `afterPack` media bundler hook.
- `portable-cloud/build/package-media.cjs` â€” Bundles `ffmpeg.exe`, `ffprobe.exe`, and `LICENSE.txt` on `win32`.
- `portable-cloud/resources/icon.png`, `build/icon.png`, `build/icon.ico` â€” Portable Cloud rounded-square cloud app icons.
- `portable-cloud/.env.production.example` (and untracked `.env.production`) â€” `VITE_CLOUDFLARE_SIGNALING_URL`, `VITE_PUBLIC_VIEWER_URL`.

### Electron Main & Preload
- `portable-cloud/src/main/index.ts` â€” App lifecycle, `BrowserWindow`, IPC handlers, `portable-file://` protocol, `127.0.0.1:0` HTTP `206` loopback streaming proxy, drive mount monitoring.
- `portable-cloud/src/main/host-service.ts` â€” `validateSafePath()`, `hostListDirectory()`, `hostReadFileChunk()`, `hostGetFileMeta()`, FFprobe/FFmpeg probing, thumbnail & preview caches, `cancelMediaJobsForRoot()`.
- `portable-cloud/src/main/progressive-indexer.ts` â€” Bounded concurrent BFS directory scanner (`scanDirectoryTree`).
- `portable-cloud/src/main/device_scanner.py` â€” Win32 USB/removable drive & volume serial scanner.
- `portable-cloud/src/main/viewer-sink.ts` â€” Atomic temp-file + SHA-256 download sink for desktop viewer.
- `portable-cloud/src/main/backup-service.ts` â€” `LocalBackupService` (verified copy/restore/scheduling).
- `portable-cloud/src/preload/index.ts` & `index.d.ts` â€” `contextBridge` exposing `electron`, `deviceApi`, `nasApi`, `p2pApi`.

### Renderer â€” P2P, Contexts & Pages
- `portable-cloud/src/renderer/src/p2p/`
  - `config.ts` â€” Signaling/viewer URL normalization, `buildSharingUrl()`, `fetchIceServersWithStatus()`.
  - `P2PContext.tsx` â€” Host & User-role session state, room creation/extension/revocation, `forceRelay` fallback, 2s USB monitor.
  - `peers.ts` â€” `PeerManager` (`RTCPeerConnection`, backpressure, `restartPeerIce`, `getStats()` diagnostics).
  - `signaling.ts` â€” `SignalingClient` WebSocket wrapper + 15s heartbeat.
  - `browse-protocol.ts` â€” `BrowseProtocol` (auth challenge, X25519 key wrap, `ls`, `file-get`, `photo-thumb`, `video-thumb`, `video-probe`, `video-preview`, `IncrementalSha256`).
  - `crypto.ts`, `x25519.ts`, `room-code.ts`, `video-support.ts`, `types.ts`.
- `portable-cloud/src/renderer/src/context/` â€” `DeviceContext.tsx`, `NasContext.tsx`, `ThemeContext.tsx`.
- `portable-cloud/src/renderer/src/components/` â€” `Layout/` (`Layout.tsx`, `Sidebar.tsx`, `TitleBar.tsx`, `GlobalSearchModal.tsx`), `FileViewer/` (`FileViewer.tsx`, `MediaPlayer.tsx`), `Lightbox/`, `PhotoCard/`, `DeviceDropdown/`, `QrScannerModal.tsx`.
- `portable-cloud/src/renderer/src/pages/`
  - Active: `RoleSelectPage.tsx`, `DashboardPage.tsx`, `DevicesPage.tsx`, `HomePage.tsx` (Live Sharing), `UserConnectPage.tsx`, `FilesPage.tsx`, `PhotosPage.tsx`, `VideosPage.tsx`, `MusicPage.tsx`, `DocumentsPage.tsx`, `DownloadsPage.tsx`, `DrivesPage.tsx`, `StorageAnalyticsPage.tsx`, `StorageReview.tsx`, `SettingsPage.tsx`.
  - Legacy/Unreferenced: `ActivityPage.tsx`, `AppsPage.tsx`, `BackupCenterPage.tsx`, `NetworkCenterPage.tsx`, `SharingHistoryPage.tsx`, `SystemMonitorPage.tsx`.

### Tests (`portable-cloud/tests/`)
- `backup.test.cjs`, `peer-negotiation.test.cjs`, `performance.test.cjs`, `media-pipeline.test.cjs`, `desktop-smoke.cjs`, `peer-transfer.mjs`.

---

## `mobile-view/` (Browser Viewer)

- `mobile-view/package.json`, `vite.config.ts`, `vercel.json` (SPA rewrite & Vite config), `.env.production.example`.
- `mobile-view/public/stream-sw.js` â€” Service Worker HTTP `206` progressive video/audio streaming proxy.
- `mobile-view/src/App.tsx` & `context/P2PContext.tsx`, `DeviceContext.tsx`, `ThemeContext.tsx`.
- `mobile-view/src/p2p/` â€” `config.ts`, `crypto.ts`, `x25519.ts`, `room-code.ts`, `signaling.ts`, `peers.ts`, `browse-protocol.ts`, `disk-sink.ts` (FSA + OPFS), `video-stream.ts`, `video-support.ts`, `types.ts`.
- `mobile-view/src/pages/` â€” `ConnectPage.tsx`, `FilesPage.tsx`, `PhotosPage.tsx`, `VideosPage.tsx`, `SettingsPage.tsx`.
- `mobile-view/src/components/` â€” `Layout/` (`MobileLayout.tsx`, `TopBar.tsx`, `BottomNav.tsx`), `FileViewer/` (`FileViewer.tsx`, `MediaPlayer.tsx`, `PdfPreview.tsx`), `Lightbox/`, `PhotoCard/`, `DriveSheet/`, `QrScannerModal.tsx`.

---

## `worker/` (Cloudflare Signaling Backend)

- `worker/wrangler.toml` â€” Worker name `relay-signal`, Durable Objects `ROOM` (`Room`) & `DIRECTORY` (`Directory`), SQLite migrations `v1` & `v2`.
- `worker/package.json` â€” Scripts (`dev`, `deploy`, `test`), `wrangler ^3.114.0`.
- `worker/.dev.vars` â€” Local `ROOM_SECRET` (gitignored).
- `worker/src/index.js` â€” HTTP router, CORS/PNA, rate limiter, HMAC auth, `/create-room`, `/resolve-code`, `/extend-room`, `/revoke-room`, `/turn-credentials`, `/room`.
- `worker/src/room.js` â€” `Room` DO (in-memory WebSocket relay, max 5 sockets, 10s host grace window).
- `worker/src/directory.js` â€” `Directory` DO (KV-persisted `PC-XXXX-XXXX` codes, PBKDF2 password lockout, revocation state).
- `worker/src/index.test.js` & `worker/src/room.test.js` â€” 12 Worker unit tests.


---

# 10 â€” Current Production Architecture & Deployment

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
  - `mobile-view/vercel.json`: `framework: "vite"`, `buildCommand: "npm run build"`, `outputDirectory: "dist"`, rewrite `/(.*)` â†’ `/index.html`.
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
| **Cloudflare Worker (`worker/`)** | `ROOM_SECRET` | HMAC-SHA256 key signing/verifying `hostToken` & `viewerToken` | Wrangler Secret (`.dev.vars` locally) â€” **Private server secret** |
| **Cloudflare Worker (`worker/`)** | `TURN_KEY_ID`, `TURN_API_TOKEN` | Optional Cloudflare Realtime TURN credentials (currently **unset**) | Wrangler Secret â€” **Private server secret** |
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


---

# 11 â€” Testing & Verification Record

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
  - `GET /health` â†’ HTTP `200`: `{"status":"ok","service":"portable-cloud-relay-signal","zeroStorage":true,"authRequired":true,"turnConfigured":false,"shortCodesEnabled":true}`.
  - `POST /create-room` â†’ Issued `PC-XXXX-XXXX` short code + distinct `hostToken` & `viewerToken`.
  - `POST /resolve-code` â†’ Resolved `roomId` without returning `hostToken`.
  - `GET /turn-credentials` â†’ Returned `2` STUN servers (`turnActive: false`).
  - `POST /revoke-room` â†’ Returned `ok: true`; subsequent `POST /resolve-code` returned HTTP `410`.
- **Vercel Website (`https://mobile-view-azure.vercel.app`):**
  - `GET /` â†’ HTTP `200` (public, no Vercel login gate).
  - `GET /browse` â†’ HTTP `200` (verified `vercel.json` SPA rewrite).
  - Deployed JS bundle verified to reference `https://relay-signal.rohandhobale603.workers.dev` and zero `127.0.0.1:8787` URLs.
- **Automated Chrome DevTools Browser Test:** **NOT TESTED** in headless Chrome due to `DevToolsActivePort` `ENOENT` in the automation environment.

---

## 3. Physical Cross-Network Demonstration

**CROSS-NETWORK ACCESS â€” SUCCESSFULLY DEMONSTRATED**

- **Test Topology:**
  1. Windows laptop acted as **Hoster** running Portable Cloud while connected to an **iPhone mobile hotspot**.
  2. Desktop created a live session and generated the public Vercel sharing link and `PC-XXXX-XXXX` access code.
  3. A remote friend on an **independent internet connection** opened `https://mobile-view-azure.vercel.app` on both their **laptop and phone** and entered the code.
  4. **Observed Outcome:** Viewer authenticated, connected directly to the Windows host, browsed folders, previewed media, and downloaded files from the host's drive.
- **Honest Scope Note:** This proves cross-network STUN P2P works between those real networks; it does **not** guarantee connectivity across every symmetric NAT, corporate firewall, or restrictive cellular carrier without a TURN relay.


---

# 12 â€” Known Issues, Limitations & Technical Debt

## Critical / High-Impact Limitations

1. **No TURN Relay Configured (Optional Paid Dependency):**
   - `TURN_KEY_ID` and `TURN_API_TOKEN` are unset (paid Cloudflare Realtime/TURN was not activated because no payment card is available).
   - Direct STUN P2P (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`) works on permissive NATs and was demonstrated across a mobile hotspot â†” independent ISP, **but** strict symmetric NATs, enterprise firewalls, or restrictive CGNATs will fail and show a connection error.
2. **In-Memory `Room` DO & Per-Isolate Rate Limiting:**
   - `worker/src/index.js` uses a per-isolate `ipRateLimits` `Map` (resets on cold start and is not shared across Cloudflare edge PoPs).
   - `worker/src/directory.js` caps persisted `revoked`, `expired`, and `hostOffline` history sets at `500` entries each (`slice(-500)`).
   - `Room` DO caps concurrent WebSockets at `5` (`1` host + up to `4` viewers); multi-viewer relay forwarding is not implemented.
3. **Host Availability Requirement:**
   - Because files remain on the physical USB drive, the host laptop must stay powered on, awake, and running Portable Cloud with the drive mounted for viewers to browse or download.

---

## Media, Browser & Desktop Limitations

4. **Plain HTTP LAN Browser Restrictions:**
   - When `mobile-view` is served over plain `http://<LAN-IP>:5174` during local dev, browsers disable Service Workers (`stream-sw.js`), `showSaveFilePicker`, and OPFS (`isSecureContext === false`).
   - Video playback falls back to buffered `Blob` downloads capped at `getMobileMemoryLimitBytes()` (`64 MB` default, `16â€“512 MB` configurable), and large file downloads are bounded by that same limit on plain HTTP. *(Production `https://mobile-view-azure.vercel.app` avoids this limitation via HTTPS.)*
5. **Desktop Remote `.docx` & `.zip` Previews:**
   - Desktop `FileViewer.tsx` parses `.docx` locally via `yauzl`, **but** remote `.docx` files on desktop show a Download prompt (unlike `mobile-view`, which parses remote `.docx` via `jszip`).
   - `.zip` archive browsing/preview is not implemented on either desktop or mobile.
6. **HEIC / Special Formats & Large Video Transcoding Time:**
   - `HEIC`/`HEIF`/`AVIF` decoding depends on FFmpeg build decoders and browser codec support; desktop `portable-file://` serves raw files when thumbnailing fails.
   - Non-H.264 high-resolution videos (e.g., 4K HEVC/ProRes) require full `libx264` software transcoding (`600s` timeout) before playback starts (`hostGetOrCreateVideoPreview`), rather than live fragmented-MP4/HLS streaming.
7. **QR Camera Scanner Browser Support:**
   - `QrScannerModal.tsx` relies on the browser `BarcodeDetector` API, which is supported in Chromium/Android Chrome but unavailable in some desktop/iOS browsers (manual code/link entry and paste work everywhere).

---

## Technical Debt & Testing Gaps

8. **Legacy Unreferenced NAS Pages:**
   - `ActivityPage.tsx`, `AppsPage.tsx`, `BackupCenterPage.tsx`, `NetworkCenterPage.tsx`, `SharingHistoryPage.tsx`, and `SystemMonitorPage.tsx` remain in `portable-cloud/src/renderer/src/pages/` unreferenced by `Layout.tsx` / `Sidebar.tsx`, increasing maintenance surface area.
9. **Console Logging & Bundle Size Warnings:**
   - `BrowseProtocol` occasionally logs raw objects (`[BrowseProtocol] [object Object]`) in `desktop-smoke.cjs` console output.
   - `mobile-view` Vite build emits a chunk-size warning (`index-*.js` ~551 kB) and `@noble/ciphers` `/* @__PURE__ */` Rollup annotation warning.
10. **Testing Gaps:**
    - Interactive Electron testing with the user's specific physical camera fixture (`A001_11042052_C929.mov` on physical USB) was not run by the automated suite inside an interactive window.
    - Live `TURN` relay fallback (`forceRelay`) has only been unit/simulation-tested, not tested against a live TURN server.
    - Clean-machine installation/uninstall of the NSIS `.exe` installer (`npm run build:win`) has not been tested on a fresh Windows VM.


---

# 13 â€” Product Vision & Future Roadmap

## Existing Capabilities vs. Unimplemented Ideas

- **What Exists Today (Verified):**
  - Two-role Electron Windows app (**Hoster** & **User**) + Vercel-hosted responsive browser viewer (`mobile-view`) + Cloudflare Worker/DO signaling (`worker`).
  - Zero-storage signaling, role-bound HMAC-SHA256 room auth, X25519 + AES-256-GCM E2E encryption, SHA-256 integrity verification, free STUN direct P2P, FFmpeg/FFprobe photo & video preview pipeline, and progressive directory indexing.
- **Historical Ideas Not Implemented (Do Not Treat as Existing):**
  - 1-to-4 cut-through chunk forwarding tree (`guidelines.md`).
  - Full NAS operating-system suite (`BackupCenter`, `SystemMonitor`, `AppsPage`, `NetworkCenter`) â€” deprecated from active two-role UI.

---

## Recommended Engineering Roadmap

### Short-Term (Stability & Polish)
1. **Optional Free/Self-Hosted TURN Provider:** Add coturn or Cloudflare Realtime TURN credentials (`TURN_KEY_ID` + `TURN_API_TOKEN`) when available so symmetric-NAT and strict 4G/5G connections succeed reliably without code changes.
2. **Progressive Fragmented-MP4 / HLS Streaming for Unsupported Codecs:** Stream `libx264` transcode output incrementally instead of waiting for full `.preview.mp4` completion on multi-gigabyte HEVC/ProRes videos.
3. **Desktop Remote `.docx` Parity & Cleanup:** Port `jszip` remote `.docx` preview to desktop User mode, fix `[BrowseProtocol] [object Object]` log formatting, and archive/remove the 6 unreferenced legacy NAS page files if no longer needed.

### Medium-Term (Product & Cross-Platform)
4. **Pure-JS QR Decoder Fallback:** Bundle a lightweight JS QR decoder fallback in `QrScannerModal.tsx` for iOS Safari / Firefox browsers lacking `BarcodeDetector`.
5. **Cloudflare Edge Rate Limiting & Signed Installer:** Add Cloudflare WAF/Rate-Limiting rules in front of `/create-room` and `/resolve-code`, and code-sign the Windows NSIS installer (`PortableCloud-1.0.0-setup.exe`).
6. **macOS / Linux Packaging Verification:** Test `electron-builder --mac` and `--linux` builds and bundle FFmpeg/FFprobe for non-Windows targets in `package-media.cjs`.


---

# 14 â€” Developer Onboarding Guide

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
# Terminal 1 â€” Local Worker (0.0.0.0:8787)
cd worker
npm run dev

# Terminal 2 â€” Desktop App (Dev)
cd portable-cloud
npm run dev

# Terminal 3 â€” Mobile Viewer (LAN + QR on port 5174)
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

