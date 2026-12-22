# 01 — Project History (From Concept to Deployed Product)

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
- **Note on Multi-Viewer Forwarding:** The tree-relay forwarding topology in `guidelines.md` was **never implemented**; the actual codebase connects the host directly to each viewer (`host` ↔ `v1..v4`, capped at 5 sockets per `Room` DO in `worker/src/room.js`).

### Stage 3: Standalone Mobile/Web Viewer (`mobile-view/`) & NAS UI Expansion *(Verified in repo & `PORTABLE_CLOUD_PROGRESS.md`)*
- **Browser Viewer:** Added `mobile-view/` (React + Vite SPA) so viewers need no desktop installation—connecting via `PORT-...` room tokens, then later short codes (`PC-XXXX-XXXX`) and `#code=` QR links.
- **NAS UI Expansion & Subsequent Simplification:** Desktop earlier expanded into a full NAS-style dashboard (`ActivityPage.tsx`, `AppsPage.tsx`, `BackupCenterPage.tsx`, `NetworkCenterPage.tsx`, `SharingHistoryPage.tsx`, `SystemMonitorPage.tsx`, `BackupService`). In a later UX simplification pass, the desktop UI was streamlined into a **two-role entry flow** (`RoleSelectPage.tsx`: **Hoster** vs **User**) and those 6 advanced NAS pages were removed from `Sidebar.tsx`/`Layout.tsx` navigation (though their `.tsx` files remain in `portable-cloud/src/renderer/src/pages/`).

### Stage 4: Security, Integrity & Large-File Hardening *(Verified in `PROJECT_CONTEXT.md` [2026-12-11] & `SECURITY.md`)*
- **Problems Solved:**
  - Early optional HMAC verification allowed unauthenticated room joins; replaced with mandatory role-bound HMAC-SHA256 `hostToken` / `viewerToken` (`worker/src/index.js`) and DataChannel `auth-challenge` / `auth-response` (`BrowseProtocol`).
  - Added pure-TS RFC 7748 `x25519.ts` + HKDF + `@noble/ciphers` AES-256-GCM fallback so short-code key exchange and chunk encryption work even on plain HTTP LAN origins where `crypto.subtle` is restricted.
  - Added incremental SHA-256 + exact byte-count + sequence verification (`IncrementalSha256`), `2 MiB` / `512 KiB` DataChannel backpressure, `viewer-sink.ts` temp-file atomic writes on desktop, and `showSaveFilePicker` → OPFS → bounded Blob fallback on mobile.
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
- **Physical Cross-Network Demonstration:** **CROSS-NETWORK ACCESS — SUCCESSFULLY DEMONSTRATED** with Windows laptop host on iPhone mobile hotspot and a remote friend on an independent internet connection (laptop & phone) browsing, previewing, and downloading files.
