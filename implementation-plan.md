# WebRTC P2P Remote Drive Browsing — Detailed Implementation Plan

## 0. Current State & Goal

### What exists today
An **Electron desktop app** (`portable-cloud`) that scans locally connected drives (USB/SSD/HDD), indexes their file hierarchies, and presents them in a polished UI with Files, Photos, Videos, and Settings pages. Everything is local — there is **zero networking code**.

### What we are building
Transform this app so that **any user running it can make their connected drives browsable over the internet** by other users running the same app, using **WebRTC P2P data channels** for all data flow and **Cloudflare Workers + Durable Objects** solely for signaling. No file data ever touches Cloudflare servers. No localhost relay server.

### User Experience Target
1. **Host** clicks "Go Online" → gets a **6-digit room code** displayed in the UI.
2. **Viewer** enters that code in a new input field → the host's drives appear in the **same DeviceDropdown** alongside local drives, tagged as "Remote".
3. Viewer browses remote drives identically to local drives — folder navigation, file preview (images, video, PDF, docx), file download — all streamed over WebRTC.
4. When either party disconnects, the room vanishes. Nothing persists on Cloudflare.

---

## 1. Architecture Overview

```mermaid
flowchart TB
    subgraph CF["Cloudflare Edge (Signaling Only)"]
        W["Worker<br/>(router + TURN creds)"]
        DO["Durable Object<br/>(Room — max 5 sockets)"]
        W --> DO
    end

    subgraph HOST["Host App (Electron)"]
        HM["Main Process<br/>fs access, chunking"]
        HR["Renderer<br/>UI + WebRTC peer"]
        HM <-->|IPC| HR
    end

    subgraph VIEWER["Viewer App (Electron)"]
        VM["Main Process<br/>file sink, save"]
        VR["Renderer<br/>UI + WebRTC peer"]
        VM <-->|IPC| VR
    end

    HR <-->|"WebSocket (signaling JSON)"| DO
    VR <-->|"WebSocket (signaling JSON)"| DO
    HR <-.->|"RTCDataChannel (DTLS)<br/>Browse requests + file data"| VR

    style CF fill:#f5f0ff,stroke:#7c3aed
    style HOST fill:#ecfdf5,stroke:#059669
    style VIEWER fill:#eff6ff,stroke:#2563eb
```

> [!IMPORTANT]
> **Zero storage on Cloudflare.** The Worker and Durable Object handle only signaling (SDP, ICE, control messages — a few KB). All file data flows directly between devices over encrypted WebRTC data channels.

---

## 2. Component Map

| Component | Location | Responsibility |
|---|---|---|
| **Cloudflare Worker** | `/worker/src/index.js` | Validate room code + HMAC token, route WebSocket upgrade to Room DO, mint short-lived TURN credentials. |
| **Room Durable Object** | `/worker/src/room.js` | Accept ≤5 WebSockets, assign peer IDs, route signaling messages by `to` tag, broadcast join/leave. **No `storage`, `KV`, `R2`, or `D1` calls.** |
| **Signaling Client** | `src/renderer/src/p2p/signaling.ts` | WebSocket connection to Room DO, message send/receive, reconnect logic. |
| **Peer Manager** | `src/renderer/src/p2p/peers.ts` | `RTCPeerConnection` lifecycle: create offer/answer, trickle ICE, open data channels. |
| **Browse Protocol** | `src/renderer/src/p2p/browse-protocol.ts` | Request/response framing over data channels for directory listings, file metadata, file chunk streaming. |
| **Crypto Module** | `src/renderer/src/p2p/crypto.ts` | AES-256-GCM encryption for file data, key generation, nonce management. |
| **Host Service** | `src/main/host-service.ts` | Main-process handler that serves directory listings and file chunks on demand via IPC from the renderer's WebRTC layer. |
| **Viewer Sink** | `src/main/viewer-sink.ts` | Main-process handler that writes received file streams to temp/download directory, verifies SHA-256. |
| **Remote Device Context** | `src/renderer/src/context/RemoteDeviceContext.tsx` | React state for remote peer connections, remote devices, and remote file trees. Merges into existing DeviceContext. |
| **UI: Connection Panel** | `src/renderer/src/components/ConnectionPanel/` | "Go Online" button, room code display, "Join Room" code entry input. |

---

## 3. Signaling Protocol (WebSocket JSON)

Follows [guidelines.md §7](file:///c:/Users/athar/Downloads/guidelines.md#L113-L127) with adaptations for browsing:

| Direction | Message | Purpose |
|---|---|---|
| Server → Client | `{t:"welcome", id, peers:[ids], role}` | Your peer ID and who's already in the room |
| Server → Client | `{t:"peer-joined", id}` / `{t:"peer-left", id}` | Membership changes |
| Client → Server | `{t:"signal", to, type:"offer"|"answer"|"ice", data}` | Routed to `to` peer, server adds `from` |
| Host → All | `{t:"host-info", devices:[{id,name,type,capacity,used}]}` | Advertise available drives |
| Any | `{t:"ready"}` | Peer's data channel is open and operational |
| Any | `{t:"close"}` | Graceful disconnect |

> [!NOTE]
> Unlike the guidelines' file-transfer `plan`/`meta`/`done` messages, our browse protocol runs **over the data channel** (not signaling) because directory requests and file streams are potentially large and frequent.

---

## 4. Browse Protocol (Over RTCDataChannel)

This is the core innovation adapting the guidelines' file-transfer protocol into an **interactive browsing protocol**. All messages are sent over a single ordered, reliable data channel named `browse`.

### 4.1 Request/Response Framing

**Control frames (string, JSON):**

```
Viewer → Host:
  { t:"ls",      reqId: 1, path: "/", deviceId: "E:" }
  { t:"file-meta", reqId: 2, path: "/photos/img.jpg", deviceId: "E:" }
  { t:"file-get",  reqId: 3, path: "/photos/img.jpg", deviceId: "E:", range?: [start, end] }
  { t:"file-cancel", reqId: 3 }

Host → Viewer:
  { t:"ls-res",   reqId: 1, items: [FileItem, ...], truncated: false }
  { t:"file-meta-res", reqId: 2, name, size, modified, sha256 }
  { t:"file-start", reqId: 3, size, totalChunks, chunkSize: 16384, noncePrefix: "..." }
  { t:"file-end",   reqId: 3, sha256 }
  { t:"error",       reqId: N, code: "NOT_FOUND"|"ACCESS_DENIED"|"CANCELLED", msg }
```

**Data frames (binary) — for file chunk streaming:**
```
[ 4 bytes: reqId (big-endian uint32) ]
[ 4 bytes: seq   (big-endian uint32) ]
[ ciphertext + 16-byte GCM tag      ]
```

### 4.2 Encryption Rules (per [guidelines.md §9](file:///c:/Users/athar/Downloads/guidelines.md#L145-L175))

- Host encrypts each file chunk with **AES-256-GCM** before sending.
- Key: 32 random bytes, shared out-of-band (encoded in room code or derived from it).
- Nonce (12 bytes) = `noncePrefix (4 bytes, random per file request) || reqId (4 bytes) || seq (4 bytes)`.
- `seq` used as additional authenticated data (AAD) to prevent reordering.
- **16 KB payload** per data channel message (safe cross-browser/cross-platform size).

### 4.3 Backpressure (per [guidelines.md §11](file:///c:/Users/athar/Downloads/guidelines.md#L186-L193))

- `dc.bufferedAmountLowThreshold = 1 MiB`
- Before every `dc.send()`: if `dc.bufferedAmount > 4 MiB`, await `bufferedamountlow` event.
- Host reads source files as streams (`fs.createReadStream` via IPC), never loads entire file into memory.
- Viewer writes to disk via write stream (via IPC), never accumulates in-memory blob.

### 4.4 Security (per [guidelines.md §13](file:///c:/Users/athar/Downloads/guidelines.md#L207-L218))

- [ ] Encryption key never sent to Cloudflare — only in the room code or URL fragment.
- [ ] Unique random nonce prefix per file transfer.
- [ ] HMAC-signed tokens with 5–15 min expiry for room join.
- [ ] TURN credentials minted by Worker with short TTL; API token only in Worker secrets.
- [ ] Durable Object: 5-socket cap, 16 KB message size cap.
- [ ] Sanitize all file paths on host side — reject `..`, control chars, ensure path is within a mounted drive root.
- [ ] No `console.log` of signaling payloads in production.

---

## 5. Data Flow Diagrams

### 5.1 Host Goes Online

```mermaid
sequenceDiagram
    actor User as Host User
    participant R as Host Renderer
    participant M as Host Main Process
    participant W as Cloudflare Worker
    participant DO as Room Durable Object

    User->>R: Clicks "Go Online"
    R->>R: Generate roomId (random), encryption key (32 bytes)
    R->>R: Derive 6-digit display code from roomId
    R->>W: HTTP GET /turn-credentials?token=HMAC(roomId)
    W-->>R: TURN server URLs + short-lived credentials
    R->>W: WebSocket upgrade /room?id=roomId&token=...&exp=...
    W->>W: Validate HMAC token + expiry
    W->>DO: Route to Room Durable Object
    DO-->>R: {t:"welcome", id:"host", peers:[], role:"host"}
    R->>R: Display 6-digit code to user
    R->>M: IPC: get local device list
    M-->>R: [{id:"E:", name:"USB Drive", ...}, ...]
```

### 5.2 Viewer Joins & Browses

```mermaid
sequenceDiagram
    actor User as Viewer User
    participant VR as Viewer Renderer
    participant VM as Viewer Main Process
    participant DO as Room Durable Object
    participant HR as Host Renderer
    participant HM as Host Main Process

    User->>VR: Enters 6-digit code
    VR->>VR: Decode roomId + encryption key from code
    VR->>DO: WebSocket join (same flow as host)
    DO-->>VR: {t:"welcome", id:"v1", peers:["host"]}
    DO-->>HR: {t:"peer-joined", id:"v1"}

    Note over HR,VR: WebRTC Offer/Answer/ICE exchange via DO

    HR->>VR: Data channel "browse" open
    HR->>DO: {t:"host-info", devices:[...]}
    DO-->>VR: {t:"host-info", devices:[...], from:"host"}
    VR->>VR: Add remote devices to DeviceDropdown

    User->>VR: Selects remote "E: USB Drive" in dropdown
    VR->>HR: dc.send({t:"ls", reqId:1, path:"/", deviceId:"E:"})
    HR->>HM: IPC: scanFiles("E:\\")
    HM-->>HR: FileItem[] tree
    HR->>VR: dc.send({t:"ls-res", reqId:1, items:[...]})
    VR->>VR: Render files in FilesPage (same UI)

    User->>VR: Clicks image file to preview
    VR->>HR: dc.send({t:"file-get", reqId:2, path:"/photo.jpg", deviceId:"E:"})
    HR->>HM: IPC: createReadStream("E:\\photo.jpg")
    loop Each 16KB chunk
        HM-->>HR: chunk data
        HR->>HR: AES-GCM encrypt chunk
        HR->>VR: dc.send(binary frame: [reqId][seq][ciphertext])
    end
    HR->>VR: dc.send({t:"file-end", reqId:2, sha256:"..."})
    VR->>VR: Decrypt, verify SHA-256, display in FileViewer
```

---

## 6. Project Layout (New + Modified Files)

### 6.1 New: Cloudflare Worker (`/worker/`)

```
worker/
├── wrangler.toml              # Worker + DO config, secrets
├── package.json               # wrangler devDep
└── src/
    ├── index.js               # HTTP router, HMAC token validation, TURN credential endpoint, WS upgrade
    └── room.js                # Room Durable Object: max 5 sockets, signaling relay, zero storage
```

### 6.2 New: Client P2P Layer (`src/renderer/src/p2p/`)

```
src/renderer/src/p2p/
├── signaling.ts               # WebSocket client → Room DO, message routing, reconnect
├── peers.ts                   # RTCPeerConnection lifecycle, offer/answer, ICE, data channel mgmt
├── browse-protocol.ts         # Request/response framing, reqId tracking, timeout handling
├── crypto.ts                  # AES-256-GCM encrypt/decrypt, key import, nonce builder, SHA-256
├── room-code.ts               # Generate/parse 6-digit code ↔ roomId + key encoding
├── backpressure.ts            # bufferedAmount monitoring, send queue with await-low-buffer
└── types.ts                   # Shared TypeScript interfaces for protocol messages
```

### 6.3 New: Main Process Services

```
src/main/
├── host-service.ts            # Serves directory listings + file chunk streams over IPC
└── viewer-sink.ts             # Receives file chunks, writes to temp/disk, SHA-256 verification
```

### 6.4 New: UI Components

```
src/renderer/src/components/
├── ConnectionPanel/
│   ├── ConnectionPanel.tsx    # "Go Online" button, code display, "Join Room" input
│   └── ConnectionPanel.module.css
├── RemoteDriveIndicator/
│   ├── RemoteDriveIndicator.tsx  # "Remote" badge + latency indicator for remote devices
│   └── RemoteDriveIndicator.module.css
└── TransferProgress/
    ├── TransferProgress.tsx    # File download progress bar overlay
    └── TransferProgress.module.css
```

### 6.5 Modified Existing Files

| File | Changes |
|---|---|
| [`Device.ts`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/data/Device.ts) | Add `source: 'local' \| 'remote'`, `peerId?: string`, `remoteRoomId?: string` fields |
| [`device-context.ts`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/context/device-context.ts) | Extend `DeviceContextType` with remote device state + P2P connection methods |
| [`DeviceContext.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/context/DeviceContext.tsx) | Merge remote devices into the device list, handle remote file loading via browse protocol |
| [`DeviceDropdown.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/DeviceDropdown/DeviceDropdown.tsx) | Show remote devices with "Remote" badge, add "Join Room" code input section |
| [`FilesPage.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/pages/FilesPage.tsx) | When `activeDevice.source === 'remote'`, fetch directory listings via browse protocol instead of IPC |
| [`FileViewer.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/FileViewer/FileViewer.tsx) | Support streaming remote file data into preview (Blob URLs from decrypted chunks) |
| [`PhotosPage.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/pages/PhotosPage.tsx) | Load remote photo thumbnails via browse protocol |
| [`VideosPage.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/pages/VideosPage.tsx) | Stream remote video via MediaSource API fed from browse protocol |
| [`Sidebar.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/Layout/Sidebar.tsx) | Add connection status indicator (online/connected peer count) |
| [`Layout.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/Layout/Layout.tsx) | Show `ConnectionPanel` in header; allow browsing when only remote devices available |
| [`TitleBar.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/Layout/TitleBar.tsx) | Add connection status dot + connected peer count |
| [`SettingsPage.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/pages/SettingsPage.tsx) | Add P2P configuration section (topology, TURN status, connection log) |
| [`index.ts` (main)](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/main/index.ts) | Register new IPC handlers for host-service and viewer-sink |
| [`index.ts` (preload)](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/preload/index.ts) | Expose new IPC channels: `host:ls`, `host:file-stream`, `viewer:save-chunk`, `viewer:finalize` |
| [`index.d.ts` (preload)](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/preload/index.d.ts) | Type declarations for new `window.hostApi` and `window.viewerApi` |
| [`package.json`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/package.json) | No new npm deps needed for renderer WebRTC (native APIs). Add `ws` only if main-process signaling is needed. |

---

## 7. Detailed Implementation Phases

### Phase 1: Cloudflare Worker + Room Durable Object (Signaling Skeleton)
**Estimated effort: 2–3 days**

**Deliverables:**
1. **`/worker/wrangler.toml`** — Worker config with DO binding, no storage bindings
2. **`/worker/src/index.js`** — HTTP router:
   - `GET /turn-credentials?token=...&exp=...` → Validate HMAC, call Cloudflare Realtime TURN API, return credentials
   - `GET /room?id=...&token=...&exp=...` → Validate HMAC, upgrade to WebSocket, route to Room DO
   - Rate limit room creation per IP (Cloudflare rate limiting rules)
3. **`/worker/src/room.js`** — Room Durable Object:
   - Accept max 5 WebSocket connections
   - Assign peer IDs (`host`, `v1`, `v2`, `v3`, `v4`)
   - On connect: send `welcome` to joiner, broadcast `peer-joined` to others
   - Route `signal` messages by `to` field, inject `from` field
   - Route `host-info` messages to all non-host peers
   - On disconnect: broadcast `peer-left`, close room when empty
   - **Enforce**: Max 16 KB message size, no `this.state.storage` calls anywhere
4. **HMAC token generation** — Utility function (used by client):
   - `token = HMAC_SHA256(ROOM_SECRET, roomId + "." + expiryUnix)`
   - Worker validates: recompute HMAC, check expiry < now + 15 min
5. **Deploy & test** with `wrangler dev` — two browser tabs connect, exchange text messages via signaling

**Verification:**
```
✅ Two tabs connect to same room, see each other's peer-joined
✅ Signaling messages route correctly by `to` field
✅ 6th connection rejected with 403
✅ Expired token rejected
✅ grep for storage/KV/R2/D1 returns zero hits
```

---

### Phase 2: Client Signaling + WebRTC Connection (Single Link)
**Estimated effort: 3–4 days**

**Deliverables:**
1. **`src/renderer/src/p2p/signaling.ts`**
   - `class SignalingClient` — connects WebSocket to Worker
   - Methods: `connect(roomId, token)`, `send(msg)`, `close()`
   - Events: `onWelcome`, `onPeerJoined`, `onPeerLeft`, `onSignal`, `onHostInfo`
   - Auto-reconnect with exponential backoff (max 3 attempts)

2. **`src/renderer/src/p2p/peers.ts`**
   - `class PeerManager` — manages `RTCPeerConnection` instances per peer
   - Creates offer (if upstream/host) or answer (if downstream/viewer)
   - Trickle ICE: relay `ice` candidates through signaling
   - ICE servers: `stun:stun.cloudflare.com:3478` + TURN credentials from Worker
   - Opens ordered, reliable data channel named `browse`
   - ICE timeout: 10 seconds, retry once, then abort with clear error
   - Events: `onDataChannelOpen`, `onDataChannelMessage`, `onDisconnected`

3. **`src/renderer/src/p2p/room-code.ts`**
   - `generateRoomCode()`: Generate `roomId` (16 chars, `[A-Za-z0-9_-]`) + `key` (32 random bytes) → encode into a compact 6–8 character alphanumeric code using base62
   - `parseRoomCode(code)`: Decode back to `roomId` + `key`
   - Alternative: Use the room code as a seed for HKDF to derive both `roomId` and `key`

4. **`src/renderer/src/p2p/types.ts`**
   - TypeScript interfaces for all signaling and browse protocol messages

5. **Test**: Host opens room, viewer joins with code, data channel opens, exchange ping/pong text messages.

**Verification:**
```
✅ Host and viewer on same machine exchange text over data channel
✅ Host and viewer on different networks (phone hotspot) connect
✅ Force TURN (iceTransportPolicy: "relay") — still works
✅ Graceful disconnect: peer-left fires, room cleans up
```

---

### Phase 3: Browse Protocol — Directory Listing Over P2P
**Estimated effort: 3–4 days**

**Deliverables:**
1. **`src/renderer/src/p2p/browse-protocol.ts`**
   - `class BrowseProtocol` — request/response layer over data channel
   - `listDirectory(deviceId, path): Promise<FileItem[]>` — sends `ls` request, awaits `ls-res`
   - Request tracking with `reqId` counter and timeout (10s per request)
   - Cancellation support via `file-cancel`

2. **`src/main/host-service.ts`**
   - IPC handler `host:ls` — receives `{deviceId, path}`, validates path is within mounted drive roots (reuse existing `knownMountedPaths` logic), returns `FileItem[]`
   - Path sanitization: reject `..`, control characters, symlinks outside drive root
   - Reuse existing `walk()` function from [`index.ts`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/main/index.ts) but for single-level directory listing (depth=1)

3. **Host-side renderer wiring:**
   - On `browse` channel message of type `ls`: forward to main process via IPC, send response back on channel
   - On `host-info` request from signaling: collect local devices and broadcast

4. **Viewer-side integration with DeviceContext:**
   - When viewer receives `host-info` via signaling, create `Device` objects with `source: 'remote'`
   - Merge remote devices into `DeviceContext.devices` array
   - When `activeDevice.source === 'remote'` and user navigates, call `browseProtocol.listDirectory()` instead of `window.deviceApi.scanFiles()`

5. **Modify [`DeviceDropdown.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/DeviceDropdown/DeviceDropdown.tsx):**
   - Add a divider between "Local Drives" and "Remote Drives" sections
   - Show remote drives with a globe/cloud icon and "Remote" badge
   - Add a "Join Room" input field at the bottom of the dropdown (or in `ConnectionPanel`)

6. **Modify [`FilesPage.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/pages/FilesPage.tsx):**
   - Detect `activeDevice.source` — if `'remote'`, use browse protocol for navigation
   - Folder click → `browseProtocol.listDirectory(deviceId, newPath)`
   - Loading states for remote directory fetches (skeleton/spinner)

**Verification:**
```
✅ Remote drives appear in dropdown after entering code
✅ Clicking remote drive shows root directory listing
✅ Navigating folders works (breadcrumbs update correctly)
✅ Path traversal attacks rejected (../../../etc/passwd → error)
✅ Remote device disappears from dropdown on disconnect
```

---

### Phase 4: File Streaming + Encryption Over P2P
**Estimated effort: 4–5 days**

**Deliverables:**
1. **`src/renderer/src/p2p/crypto.ts`**
   - `generateKey(): Promise<CryptoKey>` — 32 random bytes, import as AES-GCM key via `crypto.subtle`
   - `encryptChunk(key, noncePrefix, reqId, seq, plaintext): Promise<Uint8Array>` — nonce = `noncePrefix(4) || reqId(4) || seq(4)`, AAD = `seq`
   - `decryptChunk(key, noncePrefix, reqId, seq, ciphertext): Promise<Uint8Array>` — verify + decrypt
   - `sha256(data): Promise<string>` — hex digest via `crypto.subtle.digest`

2. **`src/renderer/src/p2p/backpressure.ts`**
   - `class BackpressureSender` — wraps `RTCDataChannel.send()`
   - Sets `dc.bufferedAmountLowThreshold = 1 MiB`
   - Before `send()`: if `dc.bufferedAmount > 4 MiB`, returns a Promise that resolves on `bufferedamountlow`
   - Prevents unbounded memory growth

3. **`src/main/host-service.ts` additions:**
   - IPC handler `host:file-stream-start` — receives `{deviceId, path}`, validates path, opens `fs.createReadStream` with `highWaterMark: 16384`, returns file metadata (size, hash)
   - IPC event `host:file-stream-chunk` — main process pushes chunks to renderer as they're read
   - IPC handler `host:file-stream-cancel` — abort in-progress stream

4. **`src/main/viewer-sink.ts`:**
   - IPC handler `viewer:save-init` — create temp file write stream in download directory
   - IPC handler `viewer:save-chunk` — write decrypted chunk to stream
   - IPC handler `viewer:save-finalize` — close stream, verify SHA-256, rename temp to final filename
   - IPC handler `viewer:save-cancel` — close and delete temp file

5. **Browse protocol additions (`browse-protocol.ts`):**
   - `getFile(deviceId, path): AsyncGenerator<Uint8Array>` — sends `file-get`, yields decrypted chunks as they arrive
   - `getFileAsBlob(deviceId, path): Promise<Blob>` — collects all chunks into a Blob (for preview)
   - `downloadFile(deviceId, path): Promise<void>` — streams chunks to viewer-sink via IPC

6. **Modify [`FileViewer.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/FileViewer/FileViewer.tsx):**
   - For remote files: fetch via browse protocol → `getFileAsBlob()` → create `URL.createObjectURL()` → display
   - Show loading progress bar during fetch
   - Images: display once fully received
   - Videos: use `MediaSource` API for streaming playback (append decrypted chunks to `SourceBuffer`)
   - PDF: display once fully received via iframe with blob URL
   - Word: fetch blob, extract XML in renderer (or send to main process)

7. **Preload additions ([`index.ts`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/preload/index.ts)):**
   - Expose `window.hostApi`: `listDir()`, `startFileStream()`, `cancelFileStream()`
   - Expose `window.viewerApi`: `saveInit()`, `saveChunk()`, `saveFinalize()`, `saveCancel()`
   - Update [`index.d.ts`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/preload/index.d.ts) with types

**Verification:**
```
✅ Preview remote image file — displays correctly
✅ Preview remote video — streams and plays
✅ Preview remote PDF — renders in iframe
✅ Download remote file — saved to disk with correct SHA-256
✅ Cancel mid-transfer — no memory leak, temp file cleaned
✅ 100 MB file — memory stays flat (streaming), hash matches
✅ Tamper with ciphertext byte → GCM auth failure → transfer aborts
```

---

### Phase 5: Multi-Viewer Support + Topology
**Estimated effort: 2–3 days**

**Deliverables:**
1. **`src/renderer/src/p2p/topology.ts`**
   - Implements topology rules from [guidelines.md §2](file:///c:/Users/athar/Downloads/guidelines.md#L22-L43):
     - 1 viewer: direct (host → V1)
     - 2 viewers: both direct (host → V1, host → V2)
     - 3 viewers: host → V1, host → V2, V1 → V3
     - 4 viewers: host → V1, host → V2, V1 → V3, V2 → V4
   - Config option: `topology: "tree" | "mesh"` (mesh = host connects to all)
   - `computeTopology(hostId, viewerIds[]): Edge[]`

2. **Forwarding logic in `browse-protocol.ts`:**
   - Intermediate viewers (V1, V2 when they have children) forward `ls-res` and file data frames to their children
   - Cut-through: forward each chunk as it arrives (don't wait for full file)
   - Ring buffer of last 256 chunks for nack-based retransmission

3. **PeerManager updates:**
   - Host sends `plan` message with topology once all expected viewers joined
   - Each peer creates connections per the plan
   - Handle re-parenting if an intermediate viewer disconnects

4. **Modify Room DO:** 
   - No changes needed (signaling is peer-ID routed, topology-agnostic)

**Verification:**
```
✅ 1 host + 4 viewers all see directory listings
✅ In tree mode, host upload bandwidth ≈ 2x file size (not 4x)
✅ Intermediate viewer disconnects → children re-parent to host
✅ All 4 viewers get matching file SHA-256
```

---

### Phase 6: UI Polish + Connection Panel
**Estimated effort: 2–3 days**

**Deliverables:**
1. **`ConnectionPanel.tsx`:**
   - **Host mode**: "Go Online" toggle button → shows 6-digit code + QR code (using `qrcode` library)
   - **Viewer mode**: Text input for entering 6-digit code + "Connect" button
   - Connected peers list with status indicators (connecting/connected/error)
   - "Disconnect" button to leave room

2. **Integration into [`Layout.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/Layout/Layout.tsx) / [`TitleBar.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/components/Layout/TitleBar.tsx):**
   - Connection status indicator in title bar (green dot + peer count)
   - ConnectionPanel accessible from title bar button or sidebar

3. **`TransferProgress.tsx`:**
   - Overlay progress bar when streaming a file for preview or download
   - Shows: filename, progress %, speed (KB/s), ETA
   - Cancel button

4. **[`EmptyState.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/pages/EmptyState.tsx) update:**
   - When no local devices but remote connection available: show "Browse Remote Drives" instead of "No Storage Devices Detected"
   - Add "Enter Code" prompt directly in empty state

5. **[`SettingsPage.tsx`](file:///d:/VIT/3rd%20Sem/EDI/Codebase/portable-cloud/src/renderer/src/pages/SettingsPage.tsx) update:**
   - P2P section: topology mode toggle, TURN status, connection log
   - Security info: "Your files are encrypted end-to-end. Cloudflare never sees your data."

**Verification:**
```
✅ Full UX flow: Go Online → see code → enter on another device → browse drives
✅ QR code works when scanned
✅ Progress bar accurate during file preview
✅ Graceful UI when remote peer disconnects
```

---

### Phase 7: Reliability + Hardening
**Estimated effort: 2–3 days**

**Deliverables:**
1. **Nack and resend:**
   - Viewer detects missing `seq` gaps, sends `{t:"nack", reqId, seq}` to host
   - Host resends from ring buffer (last 256 chunks)
   - If chunk not in buffer → abort and restart file from last contiguous seq

2. **Timeouts:**
   - ICE connection: 10s timeout, 1 retry, then abort
   - Browse request: 10s timeout per `ls` or `file-meta`
   - File stream: 30s inactivity timeout (no chunks received)
   - Room join window: 10 minutes (configurable)

3. **Graceful teardown (per [guidelines.md §12](file:///c:/Users/athar/Downloads/guidelines.md#L196-L204)):**
   - Host broadcasts `{t:"close"}` on disconnect
   - All peers close data channels, peer connections, signaling socket
   - Room DO evicted (zero sockets → garbage collected)
   - Verify: nothing remains on Cloudflare

4. **Path security hardening:**
   - Double-validate paths on host main process: `path.resolve()` must start with a `knownMountedPath`
   - Reject symlinks pointing outside drive roots
   - Strip control characters, reject names matching `$*`, `System Volume Information`
   - Max file size confirmation prompt on viewer before accepting large files

5. **Error handling:**
   - Network errors → user-facing toast notifications
   - WebRTC disconnection → attempt reconnect, show status
   - All errors have codes for debugging

**Verification (Full Test Matrix from [guidelines.md §16](file:///c:/Users/athar/Downloads/guidelines.md#L243-L257)):**
```
✅ Same LAN — direct connection, no TURN
✅ Different networks — connects (via TURN if needed)
✅ Symmetric NAT — TURN relay, browsing still works
✅ Mid-session disconnect — viewer sees error, can reconnect
✅ 6th device rejected with 403
✅ Expired/forged token rejected
✅ Slow viewer — backpressure, no memory growth
✅ 4 GB file download — memory flat, SHA-256 matches
✅ Tampered ciphertext — GCM auth fail, abort
✅ After disconnect — room empty, nothing on Cloudflare
```

---

### Phase 8: Remove Localhost Relay + Final Cleanup
**Estimated effort: 1 day**

**Deliverables:**
1. Audit codebase for any localhost HTTP server, Express, or local relay code — **remove it all**
2. Ensure the `portable-file://` protocol is still used for local file access (it's an in-process Electron protocol, not a network server)
3. All remote file access goes exclusively through WebRTC data channels
4. Update `package.json` — remove any unused relay/server dependencies
5. Final security audit:
   - `grep` for `storage`, `KV`, `R2`, `D1`, `cache.put` in `/worker/` → zero hits
   - No `console.log` of signaling payloads
   - Confirm no KV/R2/D1 bindings in Cloudflare dashboard

---

## 8. New IPC Channel Summary

| Channel | Direction | Purpose |
|---|---|---|
| `host:ls` | Renderer → Main → Renderer | List directory contents for a specific device + path |
| `host:file-stream-start` | Renderer → Main | Start reading a file as 16KB chunks |
| `host:file-stream-chunk` | Main → Renderer (event) | Push a file chunk to renderer for encryption + sending |
| `host:file-stream-cancel` | Renderer → Main | Cancel an in-progress file read |
| `viewer:save-init` | Renderer → Main | Create temp write stream for incoming file |
| `viewer:save-chunk` | Renderer → Main | Write a decrypted chunk to temp file |
| `viewer:save-finalize` | Renderer → Main → Renderer | Close stream, verify SHA-256, return final path |
| `viewer:save-cancel` | Renderer → Main | Cancel and delete temp file |

---

## 9. Config Defaults

Following [guidelines.md §17](file:///c:/Users/athar/Downloads/guidelines.md#L260-L274):

```json
{
  "maxDevices": 5,
  "topology": "tree",
  "chunkBytes": 16384,
  "bufferedAmountHigh": 4194304,
  "bufferedAmountLow": 1048576,
  "iceTimeoutMs": 10000,
  "joinWindowMinutes": 10,
  "turnTtlSeconds": 3600,
  "nackRingChunks": 256,
  "browseRequestTimeoutMs": 10000,
  "fileStreamInactivityTimeoutMs": 30000,
  "maxFileSizeNoConfirmBytes": 104857600
}
```

---

## 10. Dependency Changes

| Dependency | Where | Why |
|---|---|---|
| `wrangler` (devDep) | `/worker/package.json` | Deploy Cloudflare Worker |
| `qrcode` (dep) | `/portable-cloud/package.json` | Generate QR code for room code sharing |
| None for WebRTC | Electron renderer | `RTCPeerConnection`, `RTCDataChannel`, `crypto.subtle` are all native browser APIs |
| None for crypto | Electron renderer | Web Crypto API is native |

> [!TIP]
> The renderer process in Electron is a full Chromium instance — `RTCPeerConnection`, `RTCDataChannel`, `WebSocket`, and `crypto.subtle` are all available natively with zero npm dependencies.

---

## 11. Definition of Done

Per [guidelines.md §20](file:///c:/Users/athar/Downloads/guidelines.md#L300-L308), adapted for browsing:

- [ ] Host makes drives online, viewer enters code, remote drives appear in dropdown
- [ ] Viewer browses remote files/folders with identical UX to local drives
- [ ] File preview (image, video, PDF, docx) works for remote files
- [ ] File download works with SHA-256 verification
- [ ] Works across two different networks, including TURN-forced run
- [ ] Up to 4 viewers can browse simultaneously (tree topology)
- [ ] Host upload ≈ 2x in tree mode (not 4x)
- [ ] Memory stays bounded on large file streams
- [ ] Room vanishes after disconnect — Cloudflare holds zero data
- [ ] Security checklist ([§13](file:///c:/Users/athar/Downloads/guidelines.md#L207-L218)) fully ticked
- [ ] No localhost relay server exists anywhere in the codebase

---

## 12. Risk Mitigation

| Risk | Mitigation |
|---|---|
| WebRTC blocked by corporate firewalls | TURN relay via Cloudflare Realtime as fallback |
| Large directory listings exceed data channel message size | Paginate `ls-res` responses (max 500 items per message, request more with cursor) |
| Video streaming latency over P2P | Use `MediaSource` API for adaptive buffering; show loading spinner |
| Cloudflare TURN API changes | Pin API version; verify endpoint before deploying per [guidelines.md §6](file:///c:/Users/athar/Downloads/guidelines.md#L89-L111) |
| Room code collision | 16-char `[A-Za-z0-9_-]` roomId = 96 bits entropy, collision probability negligible |
| Electron CSP blocks WebSocket/WebRTC | Configure CSP in main process to allow `wss://` to Worker domain |
