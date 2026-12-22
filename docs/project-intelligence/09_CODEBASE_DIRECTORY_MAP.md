# 09 — Codebase Directory Map

## Root Workspace (`Codebase/`)

- `portable-cloud/` — Electron + React + TypeScript desktop application (Hoster & User modes).
- `mobile-view/` — React + TypeScript + Vite standalone browser viewer deployed to Vercel Hobby.
- `worker/` — Cloudflare Worker & Durable Objects signaling backend.
- `docs/project-intelligence/` — This technical knowledge base.
- `.agents/skills/portable-cloud-deployment/SKILL.md` — Workspace deployment skill.
- Root docs: `README.md`, `DEPLOYMENT.md`, `SECURITY.md`, `TESTING.md`, `TROUBLESHOOTING.md`, `PROJECT_CONTEXT.md`, `PORTABLE_CLOUD_PROGRESS.md`, `PORTABLE_CLOUD_ENGINEERING_AUDIT.md`, `guidelines.md`, `implementation-plan.md`.

---

## `portable-cloud/` (Desktop App)

### Build, Packaging & Config
- `portable-cloud/package.json` — Scripts (`dev`, `build`, `build:win`, `start`, `test`) and dependencies.
- `portable-cloud/electron-builder.yml` — NSIS/DMG/Linux packaging config, `afterPack` media bundler hook.
- `portable-cloud/build/package-media.cjs` — Bundles `ffmpeg.exe`, `ffprobe.exe`, and `LICENSE.txt` on `win32`.
- `portable-cloud/resources/icon.png`, `build/icon.png`, `build/icon.ico` — Portable Cloud rounded-square cloud app icons.
- `portable-cloud/.env.production.example` (and untracked `.env.production`) — `VITE_CLOUDFLARE_SIGNALING_URL`, `VITE_PUBLIC_VIEWER_URL`.

### Electron Main & Preload
- `portable-cloud/src/main/index.ts` — App lifecycle, `BrowserWindow`, IPC handlers, `portable-file://` protocol, `127.0.0.1:0` HTTP `206` loopback streaming proxy, drive mount monitoring.
- `portable-cloud/src/main/host-service.ts` — `validateSafePath()`, `hostListDirectory()`, `hostReadFileChunk()`, `hostGetFileMeta()`, FFprobe/FFmpeg probing, thumbnail & preview caches, `cancelMediaJobsForRoot()`.
- `portable-cloud/src/main/progressive-indexer.ts` — Bounded concurrent BFS directory scanner (`scanDirectoryTree`).
- `portable-cloud/src/main/device_scanner.py` — Win32 USB/removable drive & volume serial scanner.
- `portable-cloud/src/main/viewer-sink.ts` — Atomic temp-file + SHA-256 download sink for desktop viewer.
- `portable-cloud/src/main/backup-service.ts` — `LocalBackupService` (verified copy/restore/scheduling).
- `portable-cloud/src/preload/index.ts` & `index.d.ts` — `contextBridge` exposing `electron`, `deviceApi`, `nasApi`, `p2pApi`.

### Renderer — P2P, Contexts & Pages
- `portable-cloud/src/renderer/src/p2p/`
  - `config.ts` — Signaling/viewer URL normalization, `buildSharingUrl()`, `fetchIceServersWithStatus()`.
  - `P2PContext.tsx` — Host & User-role session state, room creation/extension/revocation, `forceRelay` fallback, 2s USB monitor.
  - `peers.ts` — `PeerManager` (`RTCPeerConnection`, backpressure, `restartPeerIce`, `getStats()` diagnostics).
  - `signaling.ts` — `SignalingClient` WebSocket wrapper + 15s heartbeat.
  - `browse-protocol.ts` — `BrowseProtocol` (auth challenge, X25519 key wrap, `ls`, `file-get`, `photo-thumb`, `video-thumb`, `video-probe`, `video-preview`, `IncrementalSha256`).
  - `crypto.ts`, `x25519.ts`, `room-code.ts`, `video-support.ts`, `types.ts`.
- `portable-cloud/src/renderer/src/context/` — `DeviceContext.tsx`, `NasContext.tsx`, `ThemeContext.tsx`.
- `portable-cloud/src/renderer/src/components/` — `Layout/` (`Layout.tsx`, `Sidebar.tsx`, `TitleBar.tsx`, `GlobalSearchModal.tsx`), `FileViewer/` (`FileViewer.tsx`, `MediaPlayer.tsx`), `Lightbox/`, `PhotoCard/`, `DeviceDropdown/`, `QrScannerModal.tsx`.
- `portable-cloud/src/renderer/src/pages/`
  - Active: `RoleSelectPage.tsx`, `DashboardPage.tsx`, `DevicesPage.tsx`, `HomePage.tsx` (Live Sharing), `UserConnectPage.tsx`, `FilesPage.tsx`, `PhotosPage.tsx`, `VideosPage.tsx`, `MusicPage.tsx`, `DocumentsPage.tsx`, `DownloadsPage.tsx`, `DrivesPage.tsx`, `StorageAnalyticsPage.tsx`, `StorageReview.tsx`, `SettingsPage.tsx`.
  - Legacy/Unreferenced: `ActivityPage.tsx`, `AppsPage.tsx`, `BackupCenterPage.tsx`, `NetworkCenterPage.tsx`, `SharingHistoryPage.tsx`, `SystemMonitorPage.tsx`.

### Tests (`portable-cloud/tests/`)
- `backup.test.cjs`, `peer-negotiation.test.cjs`, `performance.test.cjs`, `media-pipeline.test.cjs`, `desktop-smoke.cjs`, `peer-transfer.mjs`.

---

## `mobile-view/` (Browser Viewer)

- `mobile-view/package.json`, `vite.config.ts`, `vercel.json` (SPA rewrite & Vite config), `.env.production.example`.
- `mobile-view/public/stream-sw.js` — Service Worker HTTP `206` progressive video/audio streaming proxy.
- `mobile-view/src/App.tsx` & `context/P2PContext.tsx`, `DeviceContext.tsx`, `ThemeContext.tsx`.
- `mobile-view/src/p2p/` — `config.ts`, `crypto.ts`, `x25519.ts`, `room-code.ts`, `signaling.ts`, `peers.ts`, `browse-protocol.ts`, `disk-sink.ts` (FSA + OPFS), `video-stream.ts`, `video-support.ts`, `types.ts`.
- `mobile-view/src/pages/` — `ConnectPage.tsx`, `FilesPage.tsx`, `PhotosPage.tsx`, `VideosPage.tsx`, `SettingsPage.tsx`.
- `mobile-view/src/components/` — `Layout/` (`MobileLayout.tsx`, `TopBar.tsx`, `BottomNav.tsx`), `FileViewer/` (`FileViewer.tsx`, `MediaPlayer.tsx`, `PdfPreview.tsx`), `Lightbox/`, `PhotoCard/`, `DriveSheet/`, `QrScannerModal.tsx`.

---

## `worker/` (Cloudflare Signaling Backend)

- `worker/wrangler.toml` — Worker name `relay-signal`, Durable Objects `ROOM` (`Room`) & `DIRECTORY` (`Directory`), SQLite migrations `v1` & `v2`.
- `worker/package.json` — Scripts (`dev`, `deploy`, `test`), `wrangler ^3.114.0`.
- `worker/.dev.vars` — Local `ROOM_SECRET` (gitignored).
- `worker/src/index.js` — HTTP router, CORS/PNA, rate limiter, HMAC auth, `/create-room`, `/resolve-code`, `/extend-room`, `/revoke-room`, `/turn-credentials`, `/room`.
- `worker/src/room.js` — `Room` DO (in-memory WebSocket relay, max 5 sockets, 10s host grace window).
- `worker/src/directory.js` — `Directory` DO (KV-persisted `PC-XXXX-XXXX` codes, PBKDF2 password lockout, revocation state).
- `worker/src/index.test.js` & `worker/src/room.test.js` — 12 Worker unit tests.
