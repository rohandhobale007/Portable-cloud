# Portable Cloud

Portable Cloud is a peer-to-peer private cloud storage system that lets you share external USB drives, SSDs, or selected folders directly from a Windows desktop application to any web browser or another desktop without uploading files to third-party servers.

---

## Architecture

- **`portable-cloud/` (Desktop App):** Electron + React + TypeScript + Vite (`electron-vite`). Discovers connected storage devices (`device_scanner.py` + Win32 drive metadata + volume serial IDs), hosts encrypted WebRTC file sharing sessions, and provides a desktop viewer with progressive HTTP `206` byte-range media streaming.
- **`mobile-view/` (Browser Viewer):** React + TypeScript + Vite web application. Connects via short sharing codes (`PC-XXXX-XXXX`), QR URLs (`#code=...`), or full `PORT-` tokens, and supports directory browsing, search/sort, multi-select batch downloads, an expandable Transfer Drawer, image/video/audio/PDF/DOCX/text previews (with Service Worker HTTP `206` range streaming on HTTPS), and SHA-256 verified file downloads.
- **`worker/` (Signaling Backend):** Cloudflare Worker + Durable Objects (`ROOM` & SQLite-backed `DIRECTORY`). Coordinates authenticated WebSocket signaling, role-bound room creation/extension/revocation, persisted rate-limited short-code resolution (distinguishing `HOST_OFFLINE`, `REVOKED`, `EXPIRED`, and `NOT_FOUND`), and ephemeral Cloudflare Realtime TURN credential issuance. File bytes never touch Cloudflare.

---

## Quick Start (Local Development)

Open three terminals from the project root:

### 1. Cloudflare Signaling Worker
```powershell
cd worker
npm install
npx wrangler dev --ip 0.0.0.0
```
Ensure `worker/.dev.vars` exists with a local 256-bit `ROOM_SECRET` (gitignored, never commit to source control).

### 2. Desktop Application (`portable-cloud/`)
```powershell
cd portable-cloud
npm install
npm run dev
```

### 3. Mobile / Web Viewer (`mobile-view/`)
```powershell
cd mobile-view
npm install
npm run dev
```

---

## Key Capabilities

1. **One-Click LIVE Hosting:** Select an external drive or add a folder, choose session lifetime (`15m`–`24h`, Custom, or `No Expiry`), optionally add a room password, and click **Make Storage LIVE**.
2. **Short Codes & QR Sharing:** Generates a rate-limited short code (`PC-XXXX-XXXX`) and LAN/production `#code=` QR link using viewer-only credentials.
3. **End-to-End Encryption & Integrity:** Authenticated X25519 key exchange -> HKDF session keys -> AES-256-GCM chunk encryption + incremental SHA-256 hash and exact byte-count verification before finalizing downloads.
4. **Resilient Transfers & Reconnection:** DataChannel backpressure buffering, bounded WebSocket/WebRTC auto-recovery inside a 10-second host reconnect grace window, drive serial identity verification on Windows reconnects, and sanitized diagnostics export.
5. **Cross-Platform Streaming & Downloads:** Progressive P2P byte-range (`<= 4 MB` verified chunks) video and audio playback via Service Worker `HTTP 206` range proxy on HTTPS (`stream-sw.js`, falling back cleanly on plain HTTP LAN to bounded in-memory buffers or direct download) and an authenticated `127.0.0.1` loopback proxy on desktop; direct disk streaming via File System Access API (`showSaveFilePicker`) when available, OPFS staging fallback, and configurable bounded in-memory Blob fallback.
6. **Sharing Is Not Backup:** Portable Cloud shares live read-only access directly from mounted storage; always keep independent backups of critical files.

---

## Additional Guides

- [DEPLOYMENT.md](./DEPLOYMENT.md) — Production deployment of Worker, Web Viewer, and Windows Installer.
- [SECURITY.md](./SECURITY.md) — Cryptographic design, authentication model, and storage isolation guarantees.
- [TESTING.md](./TESTING.md) — Automated verification suites and manual cross-network test matrix.
- [TROUBLESHOOTING.md](./TROUBLESHOOTING.md) — Common issues and diagnostic procedures.
