# 02 — Complete System Architecture

## 1. Overall System Architecture

Cloudflare Workers and Durable Objects handle **only** authentication, short-code lookup, and WebRTC signaling metadata (a few KB per session). All directory listings, thumbnails, media streams, and file downloads travel directly between Host and Viewer over DTLS + AES-256-GCM encrypted `RTCDataChannel`s.

```mermaid
flowchart TB
    subgraph CF["Cloudflare Edge (Signaling & Directory Only — Zero File Storage)"]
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
