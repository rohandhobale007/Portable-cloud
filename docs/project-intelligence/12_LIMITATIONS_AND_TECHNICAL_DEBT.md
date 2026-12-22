# 12 — Known Issues, Limitations & Technical Debt

## Critical / High-Impact Limitations

1. **No TURN Relay Configured (Optional Paid Dependency):**
   - `TURN_KEY_ID` and `TURN_API_TOKEN` are unset (paid Cloudflare Realtime/TURN was not activated because no payment card is available).
   - Direct STUN P2P (`stun:stun.cloudflare.com:3478`, `stun:stun.l.google.com:19302`) works on permissive NATs and was demonstrated across a mobile hotspot ↔ independent ISP, **but** strict symmetric NATs, enterprise firewalls, or restrictive CGNATs will fail and show a connection error.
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
   - Video playback falls back to buffered `Blob` downloads capped at `getMobileMemoryLimitBytes()` (`64 MB` default, `16–512 MB` configurable), and large file downloads are bounded by that same limit on plain HTTP. *(Production `https://mobile-view-azure.vercel.app` avoids this limitation via HTTPS.)*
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
