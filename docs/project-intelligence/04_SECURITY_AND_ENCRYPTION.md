# 04 — Security & Encryption Architecture

## 1. Threat Model & Trust Boundaries

- **Cloudflare Edge (`worker/`):** Untrusted with file contents and room encryption keys. Enforces rate limits, room ticket HMAC verification, short-code brute-force lockout, and signaling schema validation.
- **Host Desktop (`portable-cloud/`):** Trusted owner of physical storage. Enforces path containment (`validateSafePath`), read-only viewer policy, drive serial identity verification, and per-peer DataChannel authentication.
- **Browser / Desktop Viewer (`mobile-view/`, `portable-cloud/` User role):** Untrusted until proving possession of the room key via DataChannel challenge-response (`auth-challenge` / `auth-response`).

---

## 2. Authentication & Access-Code Flow

```mermaid
sequenceDiagram
    participant H as Desktop Host
    participant W as Worker (/create-room, /resolve-code)
    participant D as Directory DO
    participant V as Viewer

    H->>H: Generate 256-bit AES key (rawKeyHex) + keyCommitment = SHA256(key)
    H->>W: POST /create-room { keyCommitment, ttlSeconds, password? }
    W->>W: Sign HMAC-SHA256 hostToken & viewerToken (ROOM_SECRET)
    W->>D: POST /register { roomId, viewerToken, hostTokenHash, keyCommitment, passwordHash }
    D-->>W: shortCode = PC-XXXX-XXXX (alphabet excludes 0,1,I,O)
    W-->>H: { roomId, shortCode, hostToken, viewerToken, expiresAt }

    V->>W: POST /resolve-code { code, password? }
    W->>D: POST /resolve
    D->>D: Check 20/min IP limit, revoked/offline/expired, 5-attempt/300s lockout, PBKDF2 password
    D-->>W: { roomId, viewerToken, expiresAt, keyCommitment }
    W-->>V: Ticket (no hostToken, no rawKeyHex)

    Note over H,V: Over WebRTC DataChannel (Short-Code Mode)
    H->>V: { t: "auth-challenge", nonce (32B), roomId, peerId }
    V->>V: Generate ephemeral X25519 keypair
    V->>H: { t: "key-req", x25519Pub }
    H->>H: Wrap rawKeyHex via HKDF-SHA256(X25519) + AES-256-GCM (AAD=roomId:shortCode)
    H->>V: { t: "key-res", x25519Pub, iv, wrappedKey }
    V->>V: Unwrap rawKeyHex & verify SHA256(rawKeyHex) === keyCommitment
    V->>H: { t: "auth-response", iv, ciphertext: AES-GCM({ nonce, roomId, peerId }) }
    H->>H: Decrypt & verify nonce, roomId, peerId -> add to authenticatedPeers
    H->>V: { t: "auth-ok" } + { t: "host-info", devices }
```

---

## 3. Cryptographic Primitives & Exact Parameters

| Mechanism | Algorithm / Format | Implementation Location | Purpose |
|---|---|---|---|
| **Room Ticket Signing** | HMAC-SHA256 over `${roomId}.${expiresAt}.${keyCommitment}.${role}` with `ROOM_SECRET` | `worker/src/index.js` (`signRoomTicket`, `verifyHmac`) | Binds `roomId`, `exp`, `keyCommitment`, and `role` (`host` vs `viewer`) |
| **Short-Code Password Hash** | PBKDF2-HMAC-SHA256, `10,000` iterations, 16-byte salt, 256-bit hash | `worker/src/directory.js` (`hashAccessPassword`) | Protects optional room passwords without storing plaintext |
| **Short-Code Key Exchange** | Pure-TS RFC 7748 X25519 (`P25519 = 2^255 - 19`, `A24 = 121665`, basepoint `9`); rejects all-zero shared secret | `portable-cloud/.../p2p/x25519.ts`, `mobile-view/.../p2p/x25519.ts` | Ephemeral key agreement; works on both HTTPS and HTTP LAN |
| **Key Derivation** | HKDF-SHA256 with salt `'PortableCloud-X25519-Wrap-v1'`, info `${roomId}:${shortCode}`, 32-byte output | `x25519.ts` (`deriveX25519WrapKeyBytes`) | Derives AES-256 wrap key for `rawKeyHex` |
| **Key Commitment** | `SHA-256(rawKeyBytes)` (lowercase 64-char hex) | `room-code.ts`, `x25519.ts` (`sha256HexSync`) | Prevents MITM key substitution during `key-res` |
| **Content & Auth Encryption** | AES-256-GCM (128-bit tag). Dual backend: WebCrypto `SubtleCrypto` on HTTPS/Electron, `@noble/ciphers/aes.js` (`gcm`) fallback on HTTP LAN | `crypto.ts` (`encryptChunk`, `decryptChunk`, `encryptAuthProof`, `decryptAuthProof`) | Encrypts every DataChannel file chunk & auth proof |
| **Chunk Nonce & AAD** | 12-byte IV: `[4B random noncePrefix][4B reqId BE][4B seq BE]`; 4-byte AAD: `[4B seq BE]` | `crypto.ts` (`buildNonce`) | Prevents chunk replay, reordering, or cross-transfer tampering |
| **File Integrity** | Incremental SHA-256 over decrypted plaintext chunks + exact byte-count & `totalChunks` check | `crypto.ts` (`IncrementalSha256`), `browse-protocol.ts`, `viewer-sink.ts` | Rejects corrupted, truncated, or out-of-order downloads |

*(Note: `crypto.ts` also retains legacy WebCrypto ECDH P-256 wrap helpers (`PortableCloud-ECDH-Wrap-v1`) and `createRoomProof`/`verifyRoomProof`, while active sessions use X25519 + `encryptAuthProof`/`decryptAuthProof`.)*

---

## 4. Worker, Host & Viewer Security Controls

- **Worker Endpoint & Signaling Validation (`worker/src/index.js`, `worker/src/room.js`):**
  - Fails closed (`503`) if `ROOM_SECRET` is missing.
  - Per-isolate IP rate limits (`20/min` `/create-room` & `/resolve-code`, `30/min` `/extend-room`, `/revoke-room`, `/turn-credentials`, `60/min` `/room`).
  - `Room` DO caps sockets at `5`, frames at `16,384` chars, signaling rate at `60` msgs / `10s`, enforces host↔viewer routing, and sanitizes SDP (`<= 14,000` chars) and ICE candidates (`<= 2,048` chars).
- **Session Expiration & Revocation:** `POST /revoke-room` verifies host HMAC, records `revoked` in `Directory` DO (returning HTTP `410` on subsequent `/resolve-code` or `/room` attempts), and closes all sockets in `Room` DO.
- **Filesystem Containment (`portable-cloud/src/main/host-service.ts`):**
  - `validateSafePath()` strips control chars, resolves virtual P2P paths against `allowedRoot` (verified in `knownMountedPaths`), calls `realpath()` to resolve symlinks, and verifies `relative(resolvedRoot, safeTarget)` does not start with `..` or become absolute.
  - Read-only enforcement: `BrowseProtocol` exposes zero write/delete/rename/upload commands to viewers.
  - Drive serial verification (`devices:check-mounted` every 2s): unplugging a drive pauses/revokes sharing and cancels active transfers; inserting a different USB drive on the same drive letter blocks auto-restore.
- **Electron & SVG Hardening:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`; `sanitizeSvg()` strips `<script>`, `on*` handlers, and `javascript:` URIs before SVG preview.
- **Secrets Hygiene:** `ROOM_SECRET` lives only in `worker/.dev.vars` (local) and Wrangler secrets (production). `vite` `VITE_*` variables contain only public URLs (`VITE_CLOUDFLARE_SIGNALING_URL`, `VITE_PUBLIC_VIEWER_URL`), and `.env.production` is gitignored.
