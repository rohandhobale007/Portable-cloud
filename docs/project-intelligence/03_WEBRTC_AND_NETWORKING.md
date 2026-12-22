# 03 — WebRTC & Networking Architecture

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
