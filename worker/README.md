# Cloudflare Ephemeral WebRTC Signaling Worker (Zero Storage)

This Cloudflare Worker handles WebRTC signaling and TURN credentials for **Portable Cloud**.
Per `guidelines.md`:
- **ZERO STORAGE**: No files, directory trees, keys, or data are stored on Cloudflare.
- **WebSocket Routing**: WebSockets connect to ephemeral Room Durable Objects.
- **Data Channels**: Once WebRTC connections are established, 100% of the drive data and file streams flow directly Peer-to-Peer between devices over encrypted data channels.

## Deployment to Cloudflare Workers

1. Install Wrangler (if not already installed):
   ```bash
   npm install -g wrangler
   ```

2. Log in to your Cloudflare account:
   ```bash
   wrangler login
   ```

3. Deploy this worker:
   ```bash
   cd worker
   wrangler deploy
   ```

4. Once deployed, Cloudflare gives you a URL like:
   `https://relay-signal.<your-subdomain>.workers.dev`

5. **Where to paste this link in the Portable Cloud Desktop app**:
   - Open Portable Cloud Desktop.
   - Go to **Settings** > **Cloudflare Signaling & P2P**.
   - Paste your worker URL: `https://relay-signal.<your-subdomain>.workers.dev`
   - You can also paste it in the **P2P Sharing** modal.
   - Or set `VITE_CLOUDFLARE_SIGNALING_URL` in `portable-cloud/.env`.

## Required Room Authorization Secret

Set a strong random secret before room creation or connections will fail closed with HTTP 503/403. For local `wrangler dev`, add `ROOM_SECRET="<random-secret>"` to `worker/.dev.vars`.

```bash
wrangler secret put ROOM_SECRET
```

### How Host and Viewer Obtain and Prove Authorization
1. **Key & Commitment**: The desktop host generates a random 256-bit AES-GCM key `k` and computes `keyCommitment = SHA-256(k)`. The key `k` is never sent to Cloudflare.
2. **Role-Bound Tickets (`POST /create-room`)**: The host sends `{ keyCommitment }` to the Worker and receives `{ roomId, expiresAt, hostToken, viewerToken }` where each HMAC-SHA256 token is bound to `roomId`, `expiresAt`, `keyCommitment`, and its specific `role` (`host` or `viewer`). Only `viewerToken` and `k` are embedded in the shareable `PORT-...` code.
3. **Signaling & TURN Authorization**: Both `/room` and `/turn-credentials` validate `id`, `token`, `exp`, `commit`, and `role`. Expired, missing, malformed, or role-mismatched requests are rejected with `403`. The `Room` Durable Object binds `keyCommitment`, `expiresAt`, and single-use host admission.
4. **End-to-End Key Proof (DataChannel)**: Once the WebRTC `browse` DataChannel opens, the host sends an `auth-challenge` nonce and rejects all `ls`, `file-meta`, and `file-get` requests until the viewer proves possession of `k` via an AES-256-GCM encrypted `auth-response`.

To enable Cloudflare Realtime TURN for restrictive NATs, also configure:

```bash
wrangler secret put TURN_KEY_ID
wrangler secret put TURN_API_TOKEN
```

TURN credentials are returned only to a caller presenting a valid role-bound room ticket. Best-effort per-isolate rate limiting is built in; configure Cloudflare edge rate-limiting rules for global enforcement across PoPs.

