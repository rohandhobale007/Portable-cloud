// Room Durable Object (Ephemeral signaling only - ZERO STORAGE)
// No this.state.storage, KV, R2, or D1 is ever used.

const PEER_ID_RE = /^(host|v[1-9]\d{0,5})$/
const HEX_64_RE = /^[0-9a-f]{64}$/i
const DEVICE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const MAX_SIGNALING_FRAME_CHARS = 16384
const MAX_MESSAGES_PER_WINDOW = 60
const RATE_WINDOW_MS = 10000

function sanitizeSignalData(type, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  if (type === 'offer' || type === 'answer') {
    if (data.type !== type || typeof data.sdp !== 'string' || data.sdp.length === 0 || data.sdp.length > 14000) {
      return null
    }
    return { type: data.type, sdp: data.sdp }
  }
  if (type === 'ice') {
    if (typeof data.candidate !== 'string' || data.candidate.length > 2048) return null
    const out = { candidate: data.candidate }
    if (typeof data.sdpMid === 'string' && data.sdpMid.length <= 64) out.sdpMid = data.sdpMid
    if (Number.isInteger(data.sdpMLineIndex) && data.sdpMLineIndex >= 0 && data.sdpMLineIndex <= 64) {
      out.sdpMLineIndex = data.sdpMLineIndex
    }
    if (typeof data.usernameFragment === 'string' && data.usernameFragment.length <= 128) {
      out.usernameFragment = data.usernameFragment
    }
    return out
  }
  return null
}

export class Room {
  constructor(state, env) {
    this.state = state
    this.env = env
    // Active WebSockets in this ephemeral room: Map<WebSocket, { id, role, msgCount, windowStart }>
    this.sessions = new Map()
    this.nextViewerIndex = 1
    this.closed = false
    this.hostEverConnected = false
    this.hostPendingReconnect = false
    this.hostReconnectTimer = null
    this.roomId = null
    this.neverExpire = false
    this.keyCommitment = null
    this.expiresAt = 0
    this.expiryTimer = null
  }

  async fetch(request) {
    const url = new URL(request.url)

    if (url.pathname === '/close' && request.method === 'POST') {
      this.closeRoom('Session revoked by host')
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    if (url.pathname === '/extend' && request.method === 'POST') {
      if (this.closed) {
        return new Response(JSON.stringify({ error: 'Room is closed' }), { status: 410 })
      }
      const body = await request.json()
      const nextExp = Number(body?.expiresAt || 0)
      const nextNever = Boolean(body?.neverExpire)
      const now = Math.floor(Date.now() / 1000)
      if (!Number.isSafeInteger(nextExp) || nextExp <= now) {
        return new Response(JSON.stringify({ error: 'Invalid expiry' }), { status: 400 })
      }
      this.expiresAt = nextExp
      this.neverExpire = nextNever
      if (this.expiryTimer !== null) {
        clearTimeout(this.expiryTimer)
        this.expiryTimer = null
      }
      if (!nextNever) {
        const ttlMs = Math.max(1000, (nextExp - now) * 1000)
        this.expiryTimer = setTimeout(() => {
          this.closeRoom('Room token expired')
        }, Math.min(ttlMs, 2147483000))
      }
      return new Response(JSON.stringify({ ok: true, expiresAt: this.expiresAt, neverExpire: this.neverExpire }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Expected WebSocket upgrade', { status: 426 })
    }
    if (this.closed) {
      return new Response('Room is closed', { status: 410 })
    }

    const requestedRole = url.searchParams.get('role')
    const commit = (url.searchParams.get('commit') || '').toLowerCase()
    const exp = Number(url.searchParams.get('exp') || '0')
    const now = Math.floor(Date.now() / 1000)

    if (requestedRole !== 'host' && requestedRole !== 'viewer') {
      return new Response('Invalid peer role', { status: 400 })
    }
    if (!HEX_64_RE.test(commit) || !Number.isSafeInteger(exp) || exp <= now) {
      return new Response('Invalid or expired room authorization', { status: 403 })
    }

    if (requestedRole === 'host') {
      if (this.hostPendingReconnect) {
        if (this.keyCommitment !== commit) {
          return new Response('Room key commitment mismatch', { status: 403 })
        }
        this.hostPendingReconnect = false
        if (this.hostReconnectTimer !== null) {
          clearTimeout(this.hostReconnectTimer)
          this.hostReconnectTimer = null
        }
      } else if (this.hostEverConnected || this.sessions.size !== 0) {
        return new Response('Room already has or had a host', { status: 403 })
      }
      this.hostEverConnected = true
      this.roomId = url.searchParams.get('id') || null
      this.neverExpire = url.searchParams.get('neverExpire') === '1'
      this.keyCommitment = commit
      this.expiresAt = exp
      if (this.expiryTimer !== null) {
        clearTimeout(this.expiryTimer)
        this.expiryTimer = null
      }
      if (!this.neverExpire) {
        const ttlMs = Math.max(1000, (exp - now) * 1000)
        this.expiryTimer = setTimeout(() => {
          this.closeRoom('Room token expired')
        }, Math.min(ttlMs, 2147483000))
      }
    } else {
      const hasHost = [...this.sessions.values()].some((peer) => peer.role === 'host')
      if (!this.hostEverConnected) {
        return new Response('Host has not connected yet', { status: 403 })
      }
      if (!(hasHost || this.hostPendingReconnect)) {
        return new Response('Host is currently offline', { status: 410 })
      }
      if (!this.keyCommitment || this.keyCommitment !== commit || (!this.neverExpire && now >= this.expiresAt)) {
        return new Response('Room key commitment mismatch or expired', { status: 403 })
      }
    }

    // Capacity limit: max 5 devices total (1 host + 4 viewers)
    if (this.sessions.size >= 5) {
      return new Response('Room is full (max 5 devices)', { status: 403 })
    }

    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)

    server.accept()

    const role = requestedRole
    const peerId = role === 'host' ? 'host' : `v${this.nextViewerIndex++}`

    const sessionInfo = {
      id: peerId,
      role,
      msgCount: 0,
      windowStart: Date.now()
    }
    this.sessions.set(server, sessionInfo)

    const existingPeerIds = []
    for (const [ws, info] of this.sessions.entries()) {
      if (ws !== server) {
        existingPeerIds.push(info.id)
      }
    }

    server.send(
      JSON.stringify({
        t: 'welcome',
        id: peerId,
        peers: existingPeerIds,
        role
      })
    )

    this.broadcast(
      JSON.stringify({
        t: 'peer-joined',
        id: peerId,
        role
      }),
      server
    )

    server.addEventListener('message', (event) => {
      try {
        if (this.closed || (!this.neverExpire && Math.floor(Date.now() / 1000) >= this.expiresAt)) {
          this.closeRoom('Room token expired')
          return
        }

        if (typeof event.data !== 'string' || event.data.length > MAX_SIGNALING_FRAME_CHARS) {
          return
        }

        const sender = this.sessions.get(server)
        if (!sender) return

        // Per-socket rate limit
        const ts = Date.now()
        if (ts - sender.windowStart >= RATE_WINDOW_MS) {
          sender.windowStart = ts
          sender.msgCount = 1
        } else {
          sender.msgCount += 1
          if (sender.msgCount > MAX_MESSAGES_PER_WINDOW) {
            try { server.close(1008, 'Rate limit exceeded') } catch { /* ignore */ }
            return
          }
        }

        const msg = JSON.parse(event.data)
        if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.t !== 'string') return

        // 1. Point-to-point signaling (offer, answer, ice)
        if (msg.t === 'signal') {
          if (
            typeof msg.to !== 'string' ||
            !PEER_ID_RE.test(msg.to) ||
            !['offer', 'answer', 'ice'].includes(msg.type)
          ) {
            return
          }
          // Enforce host <-> viewer signaling only
          if (sender.role === 'viewer' && msg.to !== 'host') return
          if (sender.role === 'host' && msg.to === 'host') return

          const sanitizedData = sanitizeSignalData(msg.type, msg.data)
          if (!sanitizedData) return

          const targetWs = this.findSocketById(msg.to)
          if (targetWs && targetWs !== server) {
            targetWs.send(
              JSON.stringify({
                t: 'signal',
                from: sender.id,
                type: msg.type,
                data: sanitizedData
              })
            )
          }
          return
        }

        // 2. Host information broadcast (opaque drive metadata only, never filesystem paths)
        if (msg.t === 'host-info') {
          if (sender.role !== 'host' || !Array.isArray(msg.devices) || msg.devices.length > 16) return
          const devices = msg.devices
            .filter(
              (device) =>
                device &&
                typeof device === 'object' &&
                !Array.isArray(device) &&
                typeof device.id === 'string' &&
                DEVICE_ID_RE.test(device.id) &&
                typeof device.name === 'string' &&
                device.name.length > 0 &&
                device.name.length <= 128 &&
                ['usb', 'ssd', 'hdd'].includes(device.type) &&
                typeof device.capacity === 'string' &&
                device.capacity.length <= 40 &&
                typeof device.used === 'string' &&
                device.used.length <= 40 &&
                Number.isFinite(device.usedPercent) &&
                device.usedPercent >= 0 &&
                device.usedPercent <= 100
            )
            .map(({ id, name, type, capacity, used, usedPercent }) => ({
              id,
              name,
              type,
              capacity,
              used,
              usedPercent
            }))

          this.broadcast(
            JSON.stringify({
              t: 'host-info',
              from: sender.id,
              devices
            }),
            server
          )
          return
        }

        // 3. Ready / Ack / Abort / Close / Kick signals (strict field whitelist)
        if (msg.t === 'kick' && sender.role === 'host') {
          if (typeof msg.to === 'string' && PEER_ID_RE.test(msg.to) && msg.to !== 'host') {
            const targetWs = this.findSocketById(msg.to)
            if (targetWs && targetWs !== server) {
              try { targetWs.close(1008, 'Disconnected by host') } catch { /* ignore */ }
            }
          }
          return
        }

        if (msg.t === 'ready' || msg.t === 'ack' || msg.t === 'abort' || msg.t === 'close') {
          const payload = { t: msg.t, from: sender.id }
          if (msg.t === 'close' && sender.role === 'host') {
            this.closeRoom('Host closed session')
            return
          }
          if (msg.to !== undefined) {
            if (typeof msg.to !== 'string' || !PEER_ID_RE.test(msg.to)) return
            if (sender.role === 'viewer' && msg.to !== 'host') return
            const targetWs = this.findSocketById(msg.to)
            if (targetWs && targetWs !== server) {
              targetWs.send(JSON.stringify(payload))
            }
          } else if (sender.role === 'host' || msg.t === 'close') {
            this.broadcast(JSON.stringify(payload), server)
          }
          return
        }

        // 4. Ping heartbeat
        if (msg.t === 'ping') {
          server.send(JSON.stringify({ t: 'pong' }))
        }
      } catch {
        // Silently ignore malformed frames
      }
    })

    const handleClose = () => {
      const removed = this.sessions.get(server)
      this.sessions.delete(server)

      if (removed) {
        if (removed.role === 'host') {
          if (!this.closed) {
            this.hostPendingReconnect = true
            this.broadcast(JSON.stringify({ t: 'peer-left', id: 'host', temporary: true }), null)
            this.hostReconnectTimer = setTimeout(() => {
              this.hostReconnectTimer = null
              this.hostPendingReconnect = false
              this.closeRoom('Host disconnected')
            }, 10000)
          }
        } else {
          this.broadcast(
            JSON.stringify({
              t: 'peer-left',
              id: removed.id
            }),
            null
          )
        }
      }

      try {
        server.close(1000, 'Peer closed')
      } catch {
        // ignore
      }
    }

    server.addEventListener('close', handleClose)
    server.addEventListener('error', handleClose)

    return new Response(null, { status: 101, webSocket: client })
  }

  closeRoom(reason) {
    if (this.closed) return
    this.closed = true
    this.hostPendingReconnect = false
    if (this.hostReconnectTimer !== null) {
      clearTimeout(this.hostReconnectTimer)
      this.hostReconnectTimer = null
    }
    if (this.expiryTimer !== null) {
      clearTimeout(this.expiryTimer)
      this.expiryTimer = null
    }
    if (this.roomId && this.env?.DIRECTORY) {
      try {
        const dirStub = this.env.DIRECTORY.get(this.env.DIRECTORY.idFromName('global-directory-v1'))
        void dirStub.fetch(new Request('https://directory.internal/host-closed', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId: this.roomId, reason })
        })).catch(() => {})
      } catch {
        /* ignore */
      }
    }
    for (const [peerSocket] of this.sessions) {
      try {
        peerSocket.close(1001, reason)
      } catch {
        /* ignore */
      }
    }
    this.sessions.clear()
  }

  findSocketById(id) {
    for (const [ws, info] of this.sessions.entries()) {
      if (info.id === id) return ws
    }
    return null
  }

  broadcast(messageString, excludeWs) {
    for (const [ws] of this.sessions.entries()) {
      if (ws !== excludeWs) {
        try {
          ws.send(messageString)
        } catch {
          // ignore send error
        }
      }
    }
  }
}
