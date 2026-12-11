# Portable Cloud — Security Architecture & Threat Model

## 1. Zero-Storage Principle
Cloudflare Workers and Durable Objects handle **only**:
- Room lifecycle (`create-room`, `resolve-code`, `extend-room`, `close`)
- Rate-limited WebSocket signaling (`offer`, `answer`, `ice`, `welcome`, `peer-joined`, `peer-left`)
- Short-lived TURN credential retrieval (when `TURN_KEY_ID` and `TURN_API_TOKEN` are configured)

No file contents, directory listings, or end-to-end encryption keys are ever uploaded to Cloudflare.

---

## 2. Authentication & Role Separation
- **Server-Side Room Tokens (`worker/src/index.js`):** Each room receives two distinct HMAC-SHA256 signed tickets bound to `roomId`, `role` (`host` vs `viewer`), and `expiresAt` (`neverExpire` supported up to server shutdown/revocation):
  - `hostToken`: Held only by the desktop host; required to join WebSocket as `host`, extend expiry, or close/revoke the room.
  - `viewerToken`: Shared only with viewers (directly or resolved via short code); rejected for host actions.
- **Short Code Protection:** Short codes (`PC-XXXX-XXXX`) act strictly as lookup handles stored durably in the SQLite-backed `DIRECTORY` Durable Object (persisting metadata across DO restarts without writing `hostToken` or `ROOM_SECRET` to disk), rate-limited per IP, explicitly distinguishing `HOST_OFFLINE`, `REVOKED`, `EXPIRED`, and `NOT_FOUND`, and paired with key commitment verification over WebRTC DataChannel handshake before serving drive contents.
- **Loopback Media Proxy (Desktop):** Progressive desktop video/audio range streaming binds strictly to `127.0.0.1` on an ephemeral port and enforces a per-session secret token before serving `HTTP 206` P2P byte slices.
- **Password Protection (Optional):** Verified during WebRTC DataChannel key/auth handshake with failed-attempt lockout.

---

## 3. Transport & Content Encryption
- **Transport Layer:** WebRTC DTLS 1.2+ on `RTCDataChannel`.
- **Application E2E Layer:** Ephemeral X25519 key exchange paired with HKDF-derived AES-256-GCM symmetric keys and per-message counters/nonces (`@noble/ciphers`), functioning securely even on local HTTP LAN origins where Web Crypto `SubtleCrypto` is restricted.
- **HTTPS Requirement in Production:** Public web deployments (`mobile-view`) **must** be served over HTTPS to protect against active network MITM, enable Web Crypto / File System Access / OPFS APIs, and keep URL `#code=` fragments out of HTTP server logs.

---

## 4. Host Storage Isolation & Safety
- **Read-Only Viewer Policy:** Viewers can only list directories, read preview ranges/blobs, and download files. Write, delete, rename, and upload commands are rejected.
- **Drive & Folder Scoping:** `BrowseProtocol` maintains an explicit map of authorized root paths per session. All incoming paths pass strict validation rejecting:
  - `..` path traversal segments
  - Absolute/UNC paths or alternate drive-letter injections
  - Symlink escapes pointing outside the authorized storage root (`fs.realpathSync` containment checks)
- **Drive Unmount & Serial Verification:** A lightweight 2-second mount monitor checks mounted paths and volume serial numbers on Windows (`device_scanner.py` + `devices:check-mounted`). Unplugging a USB drive cancels active P2P transfers immediately; re-inserting a different USB drive on the same drive letter blocks auto-restore and warns the host instead of silently exposing another drive.
- **Filename & Preview Sanitization:** Downloaded filenames strip control characters and path separators; SVG previews strip `<script>`, inline `on*` event attributes, and `javascript:` URIs.

---

## 5. Secrets & Diagnostics Hygiene
- `ROOM_SECRET` is stored solely in Cloudflare Worker secrets (`.dev.vars` locally, `wrangler secret` in production) and is never bundled into desktop or web builds.
- Copy/Export Diagnostics outputs intentionally scrub and omit tokens, keys, passwords, raw ICE credentials, and host local filesystem root paths.
