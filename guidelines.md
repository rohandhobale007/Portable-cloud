# Guidelines: Ephemeral 1-to-4 Transfer over Cloudflare (WebRTC P2P)

Cloudflare only **introduces** devices to each other (signaling). File data flows directly between devices over WebRTC data channels. TURN relays encrypted packets only when a direct path is impossible. Nothing is ever written to Cloudflare storage.

---

## 1. Goals and non-goals

**Goals**
- One sender, up to 4 receivers (5 devices total), same program on every device.
- Cloudflare never stores file data, keys, or filenames.
- Sender upload is about 2x the file size, not 4x (relay tree).
- Works for large files (stream to disk, bounded memory).
- Room and all connections vanish when the transfer ends.

**Non-goals**
- Offline delivery or late joiners (that requires storage, which this design forbids).
- Resume after the room is closed.

---

## 2. Architecture

```
            Cloudflare Worker + Durable Object (Room)
            signaling only: SDP / ICE / control, a few KB
                          |
        +-----------------+-----------------+
        |                 |                 |
     Sender ----------> Recv 1 ---------> Recv 3
        |
        +-------------> Recv 2 ---------> Recv 4

   solid lines = RTCDataChannel (DTLS encrypted + app-level AES-GCM)
   TURN (Cloudflare Realtime) used per link only if direct connection fails
```

**Topology rules**
- Sender connects to R1 and R2.
- R1 forwards to R3, R2 forwards to R4 (cut-through: forward each chunk as it arrives).
- With fewer than 4 receivers: 1 = direct, 2 = both direct, 3 = R1 forwards to R3.
- Fallback: if the sender's upload is strong, use a full mesh (sender to all 4). Make topology a config option.

---

## 3. Components

| Component | Responsibility |
|---|---|
| **Worker (router)** | Validate room ID and token, route WebSocket to the Room Durable Object. Mint short-lived TURN credentials. |
| **Room Durable Object** | Accept max 5 WebSockets, assign peer IDs, pass signaling messages by `to` tag, broadcast join/leave. **No storage API.** |
| **Client program** | Signaling client, peer connection manager, chunker, encryptor, forwarder, disk writer, integrity checker. |
| **Cloudflare Realtime TURN** | Fallback relay for failed direct links. |

---

## 4. Suggested project layout

```
/worker
  wrangler.toml
  src/index.js        # router, token check, TURN credential endpoint
  src/room.js         # Room Durable Object (signaling only)
/client
  src/signaling.js    # WebSocket to Room, message routing
  src/peers.js        # RTCPeerConnection lifecycle per neighbor
  src/topology.js     # who connects to whom (tree / mesh)
  src/transfer.js     # chunking, forwarding, backpressure, reassembly
  src/crypto.js       # key import, AES-GCM, SHA-256
  src/sink.js         # stream-to-disk writer
  src/main.js
```

---

## 5. Room setup and authentication

1. Sender generates:
   - `roomId`: 16 to 64 chars, `[A-Za-z0-9_-]`, random.
   - `key`: 32 random bytes (AES-256-GCM), **never sent to Cloudflare**.
2. Share as a link or QR code, putting the key in the **URL fragment** so it is never sent in an HTTP request:
   `https://app.example.com/join#r=<roomId>&k=<base64url(key)>`
3. Worker auth: `token = HMAC_SHA256(env.ROOM_SECRET, roomId + "." + expiryUnix)`. Send `?token=...&exp=...`. Reject expired or invalid tokens in the Worker before touching the Durable Object.
4. Room cap: reject the 6th socket with 403.
5. Rate limit room creation per IP (Cloudflare rate limiting rules) so strangers cannot spin up rooms.

---

## 6. Worker configuration

`wrangler.toml`
```toml
name = "relay-signal"
main = "src/index.js"
compatibility_date = "2026-10-01"

[[durable_objects.bindings]]
name = "ROOM"
class_name = "Room"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["Room"]

# secrets (set with `wrangler secret put`):
#   ROOM_SECRET, TURN_KEY_ID, TURN_API_TOKEN
```

**TURN credentials**: your Worker calls the Cloudflare Realtime TURN API with `TURN_API_TOKEN` to generate credentials with a short TTL (for example 1 hour), then returns them to authenticated clients. Never ship the API token to clients. Confirm the current endpoint and request format in Cloudflare's Realtime TURN docs before implementing.

---

## 7. Signaling protocol (WebSocket JSON)

All messages are small JSON objects.

| Direction | Message | Purpose |
|---|---|---|
| server to client | `{t:"welcome", id, peers:[ids], role}` | Your peer ID and who is already in the room |
| server to client | `{t:"peer-joined", id}` / `{t:"peer-left", id}` | Membership changes |
| client to server | `{t:"signal", to, type:"offer"\|"answer"\|"ice", data}` | Routed to `to`, server adds `from` |
| sender to all | `{t:"plan", tree:{...}}` | Topology assignment (who connects to whom) |
| any | `{t:"ready"}` | Receiver is connected to its upstream and the disk sink is open |
| sender to all | `{t:"abort", reason}` | Cancel and tear down |

The Durable Object validates `to` and `type`, enforces a max message size (for example 16 KB), and never persists anything. Do not call `this.state.storage`, KV, R2 or D1 anywhere.

---

## 8. Connection establishment

1. Every device joins the Room and receives its ID.
2. The sender waits until all expected receivers have joined (or a timeout, with a confirmation prompt to proceed with fewer).
3. Sender computes the topology and broadcasts `plan`.
4. For each edge in the plan, the **upstream** peer creates the `RTCPeerConnection` and offer; the downstream peer answers.
5. Use trickle ICE; relay `ice` messages through signaling.
6. ICE servers: `stun:stun.cloudflare.com:3478` plus the TURN credentials from section 6.
7. Open one ordered, reliable data channel named `file` per edge.
8. Each receiver sends `ready` once its upstream channel is open and its disk sink is ready.
9. The sender starts only after **all** receivers are `ready`.
10. If an edge fails ICE within about 10 s, retry once, then fall back to routing that receiver through the sender directly or abort with a clear error.

---

## 9. Data protocol (over the data channel)

**Control frame (string, JSON), sent first by the sender and forwarded verbatim:**
```json
{ "t": "meta", "name": "file.bin", "size": 1073741824,
  "chunk": 16384, "total": 65536, "noncePrefix": "<base64 4 bytes>",
  "sha256": "<hex of plaintext>" }
```
- Include `sha256` of the plaintext if known up front (hash while reading). If not, send it in the final `done` frame instead.
- Send `meta` encrypted if filenames are sensitive. A simple option: send it as an AES-GCM frame with seq 0xFFFFFFFF.

**Data frame (binary):**
```
[ 4 bytes: seq (big-endian uint32) ][ ciphertext + 16-byte GCM tag ]
```

**Encryption rules**
- Sender encrypts each chunk once. Intermediate peers **forward ciphertext unchanged** (no decrypt and re-encrypt, no extra CPU).
- Nonce (12 bytes) = `noncePrefix (4 bytes) || seq (8 bytes)`. Random prefix per transfer, counter per chunk, so a nonce is never reused under one key.
- Use `seq` as AES-GCM additional data so frames cannot be reordered or swapped silently.
- Never reuse a key across transfers.

**Chunk size**
- Use **16 KB** payload per data channel message (the safe cross-browser size). Larger is possible only between known-compatible stacks.

**Final frame**
```json
{ "t": "done", "total": 65536 }
```

---

## 10. Forwarding (relay tree)

- A receiver with children opens a channel to each child after its own upstream is up.
- On each incoming data frame: write it to disk **and** push the same bytes to each child channel, subject to child backpressure.
- Keep a small ring buffer (for example the last 64 to 256 chunks) so a child that stalls briefly can be caught up, and so a child can request a missing `seq` with `{t:"nack", seq}`.
- If a parent disconnects mid-transfer, the child tells the sender via signaling, and the sender re-parents it (typically attaching it directly to the sender) and resumes from the child's highest contiguous `seq`.

---

## 11. Backpressure and memory

- Set `dc.bufferedAmountLowThreshold = 1 MiB`.
- Before every `dc.send`, if `dc.bufferedAmount > 4 MiB`, await the `bufferedamountlow` event.
- A forwarder must respect backpressure **per child** and slow the whole chain to the slowest child (or drop to the nack path), never buffer unboundedly.
- Read the source file in a streaming fashion (`file.stream()` in browsers, `fs.createReadStream` in Node). Never load the whole file.
- Write with the File System Access API (browser) or a write stream (Node), not an in-memory Blob.

---

## 12. Integrity and completion

1. Receiver tracks received `seq` bitmap. When all `total` chunks are present, it finalizes the file.
2. Verify SHA-256 of the written file against `meta.sha256` (or `done.sha256`).
3. Receiver sends `{t:"ack", ok:true|false}` to the sender via signaling.
4. When the sender has an ack from every receiver (or abort/timeout), it broadcasts `{t:"close"}`.
5. Everyone closes data channels, peer connections, and the signaling socket. The Durable Object has zero sockets and is evicted. **Nothing remains on Cloudflare.**
6. On hash mismatch: request re-send of the affected range if detectable, otherwise fail loudly and delete the partial file.

---

## 13. Security checklist

- [ ] Key only in the URL fragment or an out-of-band channel, never in Worker requests, logs, or signaling.
- [ ] Unique random nonce prefix per transfer, counter per chunk.
- [ ] Tokens are HMAC-signed with an expiry (5 to 15 minutes to join).
- [ ] TURN credentials are minted by the Worker with a short TTL; API token only in Worker secrets.
- [ ] Durable Object has a 5-socket cap and a message size cap.
- [ ] No `console.log` of signaling payloads in production, and Logpush off for this Worker (or metadata only).
- [ ] Sanitize `meta.name` on receivers (strip paths, reject `..`, control characters) to prevent path traversal.
- [ ] Optional: show a short code derived from the key on all devices so users can visually confirm they joined the same session.
- [ ] Optional: add a size limit and confirmation prompt on receivers before accepting a file.

---

## 14. Verifying "nothing is stored"

- Code review: grep the Worker for `storage`, `KV`, `R2`, `D1`, `cache.put`. There should be zero hits in the transfer path.
- In the dashboard, confirm no KV namespaces, R2 buckets or D1 databases are bound to this Worker.
- Inspect traffic: signaling frames are under a few KB; no frame carries file data.
- After a transfer, confirm the Durable Object has no sockets and no stored keys (use `wrangler tail` with payload logging off, and check metrics).

---

## 15. Implementation phases

1. **Signaling skeleton**: Worker, Room DO, join/leave, welcome message. Test with two browser tabs.
2. **Single link**: sender to 1 receiver over WebRTC, text messages only.
3. **Add TURN**: Worker-minted credentials. Test across two different networks (for example phone hotspot vs home Wi-Fi) and force relay with `iceTransportPolicy: "relay"` to confirm TURN works.
4. **File transfer**: chunking, AES-GCM, backpressure, stream to disk, SHA-256.
5. **Multi-receiver**: topology planner and forwarding (start with full mesh, then enable the tree).
6. **Reliability**: nack and resend, parent-failure re-parenting, timeouts, abort.
7. **Hardening**: auth tokens, rate limits, filename sanitizing, UX confirmations.
8. **Cleanup and teardown**: ack collection, `close` broadcast, verify the room disappears.

---

## 16. Test matrix

| Scenario | Expected |
|---|---|
| 1 sender, 1 receiver, same LAN | Direct connection, no TURN |
| 1 sender, 4 receivers, different networks | Tree forms, all hashes match |
| Receiver behind symmetric NAT | That edge uses TURN, transfer still completes |
| Mid-transfer parent drop (R1) | R3 re-parents, finishes with correct hash |
| 6th device tries to join | Rejected with 403 |
| Expired or forged token | Rejected by Worker |
| Slow receiver | Backpressure slows chain, no memory growth |
| 4 GB file | Memory stays flat (streaming), hash matches |
| Tamper with a ciphertext byte | GCM auth fails, transfer aborts |
| After completion | Room empty, no data on Cloudflare |

---

## 17. Config defaults (suggested)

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
  "nackRingChunks": 256
}
```

---

## 18. Cost and limits notes

- Signaling usage is tiny (a few KB per device plus the WebSocket connection time).
- TURN bandwidth is only billed for relayed links, so most transfers cost almost nothing.
- Check Cloudflare's current pricing and free-tier limits for Workers, Durable Objects and Realtime TURN before launch, since these change.

---

## 19. Platform notes

| Platform | WebRTC library |
|---|---|
| Browser | Native `RTCPeerConnection` |
| Node.js | `node-datachannel` or `wrtc` |
| Python | `aiortc` |
| Android / iOS | Native WebRTC SDKs |
| C++ | `libdatachannel` or Google `libwebrtc` |

Keep the **frame format, signaling protocol, and crypto rules identical** across platforms so mixed-device sessions work.

---

## 20. Definition of done

- [ ] 1 sender and 4 receivers complete a transfer with matching SHA-256 on every device.
- [ ] Works across at least two different networks, including a TURN-forced run.
- [ ] Sender upload measured at roughly 2x file size in tree mode.
- [ ] Memory usage stays bounded on large files on all devices.
- [ ] Room is gone and Cloudflare holds no data after completion.
- [ ] Security checklist (section 13) fully ticked.
