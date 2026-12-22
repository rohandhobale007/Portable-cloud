# 08 — Technology Stack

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
