# Portable Cloud — Master Project Context

> **Central reference for engineers and AI coding agents.** All claims below are verified against the repository source (`portable-cloud/`, `mobile-view/`, `worker/`) as of 2026-12-12.

## 1. What Portable Cloud Is & Why It Exists

**Portable Cloud** lets a Windows desktop user plug in a USB drive, external SSD/HDD, or select a folder, click **LIVE**, and share read-only remote access via a public HTTPS link, `PC-XXXX-XXXX` access code, or QR code. Files **stay on the host's physical drive** and transfer peer-to-peer over encrypted WebRTC DataChannels—nothing is uploaded to centralized cloud storage.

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

- **Verified:** `worker` `12/12` tests, `portable-cloud` `12/12` tests, `desktop-smoke.cjs` Electron E2E (`104,873,984`-byte direct WebRTC transfer), production builds for desktop & mobile, live Worker & Vercel endpoints, and a **physical cross-network demonstration** (Windows host on iPhone hotspot ↔ remote friend on independent laptop & phone).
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
