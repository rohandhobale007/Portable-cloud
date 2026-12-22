// Cloudflare Worker entry point: router, role-bound HMAC token validation,
// short-code session resolution, revocation, rate limiting, TURN credential endpoint
import { Room } from './room.js'
import { Directory, hashAccessPassword, normalizeShortCode } from './directory.js'

export { Room, Directory }

const ROOM_ID_RE = /^[A-Za-z0-9_-]{16,64}$/
const HEX_64_RE = /^[0-9a-f]{64}$/i
const EXPIRY_RE = /^[0-9]{10}$/
const DEFAULT_ROOM_TTL_SECONDS = 3600
const MIN_ROOM_TTL_SECONDS = 300
const MAX_ROOM_TTL_SECONDS = 86400
const NEVER_EXPIRE_HORIZON_SECONDS = 30 * 86400

// Best-effort per-isolate rate limiter (resets on cold start)
const ipRateLimits = new Map()

function checkRateLimit(ip, bucket, maxRequests, windowMs) {
  const now = Date.now()
  const key = `${bucket}:${ip}`
  let entry = ipRateLimits.get(key)
  if (!entry || now >= entry.resetAt) {
    entry = { count: 1, resetAt: now + windowMs }
    ipRateLimits.set(key, entry)
    if (ipRateLimits.size > 2000) {
      for (const [k, v] of ipRateLimits.entries()) {
        if (now >= v.resetAt) ipRateLimits.delete(k)
      }
    }
    return true
  }
  entry.count += 1
  return entry.count <= maxRequests
}

function getClientIp(request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'unknown'
}

function corsHeaders(request) {
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  }
  if (request?.headers?.get('Access-Control-Request-Private-Network') === 'true') {
    headers['Access-Control-Allow-Private-Network'] = 'true'
  }
  return headers
}

async function sha256Hex(value) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('')
}

async function verifyHmac(secret, message, tokenHex) {
  try {
    const enc = new TextEncoder()
    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    )
    const pairs = tokenHex.match(/../g)
    if (!pairs || pairs.length !== 32) return false
    const sigBytes = new Uint8Array(pairs.map((h) => parseInt(h, 16)))
    return await crypto.subtle.verify('HMAC', key, sigBytes, enc.encode(message))
  } catch {
    return false
  }
}

async function signRoomTicket(secret, roomId, expiresAt, keyCommitment, role) {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, enc.encode(`${roomId}.${expiresAt}.${keyCommitment}.${role}`))
  )
  return Array.from(signature, (value) => value.toString(16).padStart(2, '0')).join('')
}

function randomRoomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  return Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('')
}

function hasConfiguredRoomSecret(env) {
  return typeof env?.ROOM_SECRET === 'string' && env.ROOM_SECRET.trim().length > 0
}

function getDirectoryStub(env) {
  if (!env?.DIRECTORY) return null
  return env.DIRECTORY.get(env.DIRECTORY.idFromName('global-directory-v1'))
}

async function getRoomDirectoryStatus(env, roomId) {
  const dir = getDirectoryStub(env)
  if (!dir) return { revoked: false, expired: false, hostOffline: false, neverExpire: false }
  try {
    const res = await dir.fetch(new Request(`https://directory.internal/status?roomId=${encodeURIComponent(roomId)}`))
    if (!res.ok) return { revoked: false, expired: false, hostOffline: false, neverExpire: false }
    const data = await res.json()
    return {
      revoked: Boolean(data.revoked),
      expired: Boolean(data.expired),
      hostOffline: Boolean(data.hostOffline),
      neverExpire: Boolean(data.neverExpire)
    }
  } catch {
    return { revoked: false, expired: false, hostOffline: false, neverExpire: false }
  }
}

export async function verifyRoomRequestAuth(url, env, allowedRoles = ['host', 'viewer']) {
  if (!hasConfiguredRoomSecret(env)) {
    return {
      ok: false,
      status: 503,
      error: 'Room authorization is not configured (ROOM_SECRET missing; set it in worker/.dev.vars for local dev or via wrangler secret put ROOM_SECRET)'
    }
  }

  const roomId = url.searchParams.get('id')
  const token = url.searchParams.get('token')
  const expStr = url.searchParams.get('exp')
  const commitment = url.searchParams.get('commit')
  const role = url.searchParams.get('role')

  if (!roomId && !token && !expStr && !commitment) {
    return { ok: false, status: 403, error: 'Room authorization required' }
  }
  if (!roomId || !ROOM_ID_RE.test(roomId)) {
    return { ok: false, status: 400, error: 'Invalid roomId' }
  }
  if (!token || !expStr || !commitment || !role) {
    return { ok: false, status: 403, error: 'Room authorization required' }
  }
  if (!HEX_64_RE.test(token) || !HEX_64_RE.test(commitment) || !allowedRoles.includes(role)) {
    return { ok: false, status: 403, error: 'Invalid room authorization' }
  }
  if (!EXPIRY_RE.test(expStr)) {
    return { ok: false, status: 403, error: 'Invalid room expiry' }
  }

  const exp = Number(expStr)
  const now = Math.floor(Date.now() / 1000)
  if (!Number.isSafeInteger(exp) || exp <= now || exp > now + NEVER_EXPIRE_HORIZON_SECONDS) {
    return { ok: false, status: 403, error: 'Room token expired or outside its allowed lifetime' }
  }

  const isValid = await verifyHmac(
    env.ROOM_SECRET,
    `${roomId}.${exp}.${commitment.toLowerCase()}.${role}`,
    token
  )
  if (!isValid) {
    return { ok: false, status: 403, error: 'Invalid room token' }
  }

  const dirStatus = await getRoomDirectoryStatus(env, roomId)
  if (dirStatus.revoked) {
    return { ok: false, status: 410, error: 'This sharing session has been revoked by the host' }
  }
  if (dirStatus.expired) {
    return { ok: false, status: 410, error: 'Room token expired' }
  }
  if (dirStatus.hostOffline) {
    return { ok: false, status: 410, error: 'Host went offline' }
  }
  if (!dirStatus.neverExpire && exp > now + MAX_ROOM_TTL_SECONDS) {
    return { ok: false, status: 403, error: 'Room token expired or outside its allowed lifetime' }
  }

  return { ok: true, roomId, exp, commitment: commitment.toLowerCase(), role }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const clientIp = getClientIp(request)

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders(request) })
    }

    // Health check endpoint
    if (url.pathname === '/' || url.pathname === '/health') {
      return new Response(
        JSON.stringify({
          status: 'ok',
          service: 'portable-cloud-relay-signal',
          zeroStorage: true,
          authRequired: true,
          turnConfigured: Boolean(env.TURN_KEY_ID && env.TURN_API_TOKEN),
          shortCodesEnabled: Boolean(env.DIRECTORY)
        }),
        {
          headers: {
            ...corsHeaders(request),
            'Content-Type': 'application/json'
          }
        }
      )
    }

    // Create room endpoint: issues separate role-bound hostToken, viewerToken, and optional shortCode
    if (url.pathname === '/create-room' && request.method === 'POST') {
      if (!checkRateLimit(clientIp, 'create', 20, 60000)) {
        return new Response('Rate limit exceeded', { status: 429, headers: corsHeaders(request) })
      }
      if (!hasConfiguredRoomSecret(env)) {
        return new Response(
          'Room authorization is not configured (ROOM_SECRET missing; set it in worker/.dev.vars for local dev or via wrangler secret put ROOM_SECRET)',
          { status: 503, headers: corsHeaders(request) }
        )
      }

      const contentLength = Number(request.headers.get('Content-Length') || '0')
      if (contentLength > 4096) {
        return new Response('Payload too large', { status: 413, headers: corsHeaders(request) })
      }

      let body
      try {
        const raw = await request.text()
        if (raw.length > 4096) {
          return new Response('Payload too large', { status: 413, headers: corsHeaders(request) })
        }
        body = JSON.parse(raw)
      } catch {
        return new Response('Invalid JSON', { status: 400, headers: corsHeaders(request) })
      }

      if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.keyCommitment !== 'string' || !HEX_64_RE.test(body.keyCommitment)) {
        return new Response('Invalid key commitment', { status: 400, headers: corsHeaders(request) })
      }

      const neverExpire = Boolean(body.neverExpire)
      let ttlSeconds = DEFAULT_ROOM_TTL_SECONDS
      if (neverExpire) {
        ttlSeconds = NEVER_EXPIRE_HORIZON_SECONDS
      } else if (body.ttlSeconds !== undefined) {
        if (!Number.isSafeInteger(body.ttlSeconds) || body.ttlSeconds < MIN_ROOM_TTL_SECONDS || body.ttlSeconds > MAX_ROOM_TTL_SECONDS) {
          return new Response('Invalid ttlSeconds (must be 300..86400)', { status: 400, headers: corsHeaders(request) })
        }
        ttlSeconds = body.ttlSeconds
      }

      let passwordHash = null
      let passwordSalt = null
      if (body.password !== undefined && body.password !== null && body.password !== '') {
        if (typeof body.password !== 'string' || body.password.length > 128) {
          return new Response('Invalid access password', { status: 400, headers: corsHeaders(request) })
        }
        const saltBytes = crypto.getRandomValues(new Uint8Array(16))
        passwordSalt = Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('')
        passwordHash = await hashAccessPassword(body.password, passwordSalt)
      }

      const roomId = randomRoomId()
      const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds
      const commitment = body.keyCommitment.toLowerCase()
      const [hostToken, viewerToken] = await Promise.all([
        signRoomTicket(env.ROOM_SECRET, roomId, expiresAt, commitment, 'host'),
        signRoomTicket(env.ROOM_SECRET, roomId, expiresAt, commitment, 'viewer')
      ])

      let shortCode = null
      const dir = getDirectoryStub(env)
      if (dir) {
        const hostTokenHash = await sha256Hex(hostToken)
        const regRes = await dir.fetch(new Request('https://directory.internal/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomId,
            viewerToken,
            keyCommitment: commitment,
            expiresAt,
            neverExpire,
            hostTokenHash,
            passwordHash,
            passwordSalt
          })
        }))
        if (regRes.ok) {
          const regData = await regRes.json()
          shortCode = regData.shortCode || null
        }
      }

      return new Response(
        JSON.stringify({
          roomId,
          shortCode,
          expiresAt,
          neverExpire,
          hostToken,
          viewerToken,
          passwordProtected: Boolean(passwordHash)
        }),
        {
          headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        }
      )
    }

    // Extend an active room's expiration or toggle neverExpire (host-authenticated)
    if (url.pathname === '/extend-room' && request.method === 'POST') {
      if (!checkRateLimit(clientIp, 'extend', 30, 60000)) {
        return new Response('Rate limit exceeded', { status: 429, headers: corsHeaders(request) })
      }
      if (!hasConfiguredRoomSecret(env)) {
        return new Response('Room authorization is not configured', { status: 503, headers: corsHeaders(request) })
      }
      let body
      try {
        const raw = await request.text()
        if (raw.length > 2048) return new Response('Payload too large', { status: 413, headers: corsHeaders(request) })
        body = JSON.parse(raw)
      } catch {
        return new Response('Invalid JSON', { status: 400, headers: corsHeaders(request) })
      }

      const { roomId, hostToken, expiresAt, keyCommitment } = body || {}
      if (
        typeof roomId !== 'string' ||
        !ROOM_ID_RE.test(roomId) ||
        typeof hostToken !== 'string' ||
        !HEX_64_RE.test(hostToken) ||
        typeof keyCommitment !== 'string' ||
        !HEX_64_RE.test(keyCommitment) ||
        !Number.isSafeInteger(expiresAt)
      ) {
        return new Response('Invalid extend request', { status: 400, headers: corsHeaders(request) })
      }

      const commitment = keyCommitment.toLowerCase()
      const valid = await verifyHmac(
        env.ROOM_SECRET,
        `${roomId}.${expiresAt}.${commitment}.host`,
        hostToken
      )
      if (!valid) {
        return new Response('Unauthorized extension', { status: 403, headers: corsHeaders(request) })
      }

      const now = Math.floor(Date.now() / 1000)
      if (expiresAt <= now) {
        return new Response('Room has already expired', { status: 410, headers: corsHeaders(request) })
      }

      const dir = getDirectoryStub(env)
      if (dir) {
        const statusRes = await dir.fetch(new Request(`https://directory.internal/status?roomId=${encodeURIComponent(roomId)}`))
        if (statusRes.ok) {
          const statusData = await statusRes.json()
          if (statusData.revoked) {
            return new Response('Room has been revoked', { status: 410, headers: corsHeaders(request) })
          }
        }
      }

      const nextNeverExpire = Boolean(body.neverExpire)
      let newExpiresAt
      if (nextNeverExpire) {
        newExpiresAt = now + NEVER_EXPIRE_HORIZON_SECONDS
      } else if (Number.isSafeInteger(body.addSeconds) && body.addSeconds >= 60 && body.addSeconds <= MAX_ROOM_TTL_SECONDS) {
        newExpiresAt = Math.min(now + MAX_ROOM_TTL_SECONDS, Math.max(expiresAt, now) + body.addSeconds)
      } else if (Number.isSafeInteger(body.ttlSeconds) && body.ttlSeconds >= MIN_ROOM_TTL_SECONDS && body.ttlSeconds <= MAX_ROOM_TTL_SECONDS) {
        newExpiresAt = now + body.ttlSeconds
      } else {
        return new Response('Provide valid addSeconds, ttlSeconds, or neverExpire', { status: 400, headers: corsHeaders(request) })
      }

      const [newHostToken, newViewerToken] = await Promise.all([
        signRoomTicket(env.ROOM_SECRET, roomId, newExpiresAt, commitment, 'host'),
        signRoomTicket(env.ROOM_SECRET, roomId, newExpiresAt, commitment, 'viewer')
      ])

      const roomStub = env.ROOM.get(env.ROOM.idFromName(roomId))
      const roomExtRes = await roomStub.fetch(new Request('https://room.internal/extend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expiresAt: newExpiresAt, neverExpire: nextNeverExpire })
      }))
      if (!roomExtRes.ok) {
        return new Response('Room is no longer active', { status: roomExtRes.status, headers: corsHeaders(request) })
      }

      if (dir) {
        const [prevHostTokenHash, newHostTokenHash] = await Promise.all([
          sha256Hex(hostToken),
          sha256Hex(newHostToken)
        ])
        await dir.fetch(new Request('https://directory.internal/extend', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            roomId,
            prevHostTokenHash,
            hostTokenHash: newHostTokenHash,
            viewerToken: newViewerToken,
            expiresAt: newExpiresAt,
            neverExpire: nextNeverExpire
          })
        }))
      }

      return new Response(
        JSON.stringify({
          roomId,
          expiresAt: newExpiresAt,
          neverExpire: nextNeverExpire,
          hostToken: newHostToken,
          viewerToken: newViewerToken
        }),
        { headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
      )
    }

    // Resolve short sharing code (PC-XXXX-XXXX) to viewer ticket (never returns hostToken or key)
    if (url.pathname === '/resolve-code' && request.method === 'POST') {
      if (!checkRateLimit(clientIp, 'resolve', 20, 60000)) {
        return new Response(
          JSON.stringify({ error: 'Too many requests. Wait a minute and try again.', code: 'RATE_LIMITED' }),
          { status: 429, headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }
      if (!hasConfiguredRoomSecret(env)) {
        return new Response(
          JSON.stringify({ error: 'Room authorization is not configured', code: 'NOT_CONFIGURED' }),
          { status: 503, headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }
      const dir = getDirectoryStub(env)
      if (!dir) {
        return new Response(
          JSON.stringify({ error: 'Short-code directory is not configured', code: 'NOT_CONFIGURED' }),
          { status: 503, headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }

      let body
      try {
        const raw = await request.text()
        if (raw.length > 2048) {
          return new Response(JSON.stringify({ error: 'Payload too large', code: 'TOO_LARGE' }), {
            status: 413,
            headers: { ...corsHeaders(request), 'Content-Type': 'application/json' }
          })
        }
        body = JSON.parse(raw)
      } catch {
        return new Response(JSON.stringify({ error: 'Invalid JSON', code: 'BAD_JSON' }), {
          status: 400,
          headers: { ...corsHeaders(request), 'Content-Type': 'application/json' }
        })
      }

      if (!body || typeof body !== 'object' || Array.isArray(body) || !normalizeShortCode(body.code)) {
        return new Response(
          JSON.stringify({ error: 'Invalid sharing code format. Expected PC-XXXX-XXXX.', code: 'INVALID_CODE' }),
          { status: 400, headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }

      const dirRes = await dir.fetch(new Request('https://directory.internal/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: body.code,
          password: typeof body.password === 'string' ? body.password : '',
          clientIp
        })
      }))
      const dirText = await dirRes.text()
      return new Response(dirText, {
        status: dirRes.status,
        headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    // Revoke an active room (host-authenticated)
    if (url.pathname === '/revoke-room' && request.method === 'POST') {
      if (!checkRateLimit(clientIp, 'revoke', 30, 60000)) {
        return new Response('Rate limit exceeded', { status: 429, headers: corsHeaders(request) })
      }
      if (!hasConfiguredRoomSecret(env)) {
        return new Response('Room authorization is not configured', { status: 503, headers: corsHeaders(request) })
      }
      let body
      try {
        const raw = await request.text()
        if (raw.length > 2048) return new Response('Payload too large', { status: 413, headers: corsHeaders(request) })
        body = JSON.parse(raw)
      } catch {
        return new Response('Invalid JSON', { status: 400, headers: corsHeaders(request) })
      }

      const { roomId, hostToken, expiresAt, keyCommitment } = body || {}
      if (
        typeof roomId !== 'string' ||
        !ROOM_ID_RE.test(roomId) ||
        typeof hostToken !== 'string' ||
        !HEX_64_RE.test(hostToken) ||
        typeof keyCommitment !== 'string' ||
        !HEX_64_RE.test(keyCommitment) ||
        !Number.isSafeInteger(expiresAt)
      ) {
        return new Response('Invalid revocation request', { status: 400, headers: corsHeaders(request) })
      }

      const valid = await verifyHmac(
        env.ROOM_SECRET,
        `${roomId}.${expiresAt}.${keyCommitment.toLowerCase()}.host`,
        hostToken
      )
      if (!valid) {
        return new Response('Unauthorized revocation', { status: 403, headers: corsHeaders(request) })
      }

      const dir = getDirectoryStub(env)
      if (dir) {
        const hostTokenHash = await sha256Hex(hostToken)
        await dir.fetch(new Request('https://directory.internal/revoke', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomId, hostTokenHash })
        }))
      }

      const roomStub = env.ROOM.get(env.ROOM.idFromName(roomId))
      await roomStub.fetch(new Request('https://room.internal/close', { method: 'POST' }))

      return new Response(JSON.stringify({ ok: true }), {
        headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    // Authenticated TURN credentials endpoint (Cloudflare Realtime TURN / Calls API)
    if (url.pathname === '/turn-credentials' && request.method === 'GET') {
      if (!checkRateLimit(clientIp, 'turn', 30, 60000)) {
        return new Response('Rate limit exceeded', { status: 429, headers: corsHeaders(request) })
      }
      const auth = await verifyRoomRequestAuth(url, env, ['host', 'viewer'])
      if (!auth.ok) {
        return new Response(auth.error, {
          status: auth.status,
          headers: { ...corsHeaders(request), 'Cache-Control': 'no-store' }
        })
      }

      const defaultStunServers = [
        { urls: 'stun:stun.cloudflare.com:3478' },
        { urls: 'stun:stun.l.google.com:19302' }
      ]
      let turnActive = false
      let turnReason = 'turn_not_configured'

      const requestedTtl = Number(url.searchParams.get('ttl') || '3600')
      const ttl = Number.isFinite(requestedTtl)
        ? Math.min(86400, Math.max(300, Math.floor(requestedTtl)))
        : 3600

      if (env.TURN_KEY_ID && env.TURN_API_TOKEN) {
        try {
          const turnUrl = `https://rtc.live.cloudflare.com/v1/turn/keys/${env.TURN_KEY_ID}/credentials/generate`
          const res = await fetch(turnUrl, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.TURN_API_TOKEN}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ ttl })
          })

          if (res.ok) {
            const data = await res.json()
            const rawServers = Array.isArray(data?.iceServers)
              ? data.iceServers
              : data?.iceServers && typeof data.iceServers === 'object'
              ? [data.iceServers]
              : []
            const validTurnServers = rawServers.filter(
              (s) => s && typeof s === 'object' && (typeof s.urls === 'string' || Array.isArray(s.urls))
            )
            if (validTurnServers.length > 0) {
              turnActive = true
              turnReason = 'turn_active'
              const hasStun = validTurnServers.some((s) => {
                const urls = Array.isArray(s.urls) ? s.urls : [s.urls]
                return urls.some((u) => typeof u === 'string' && u.startsWith('stun:'))
              })
              const combined = hasStun ? validTurnServers : [...defaultStunServers, ...validTurnServers]
              return new Response(
                JSON.stringify({
                  iceServers: combined,
                  turnActive,
                  turnReason,
                  ttl,
                  expiresAt: Math.floor(Date.now() / 1000) + ttl
                }),
                {
                  headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
                }
              )
            }
            turnReason = 'turn_empty_response'
          } else {
            turnReason = 'turn_upstream_error'
          }
        } catch {
          turnReason = 'turn_upstream_error'
        }
      }

      return new Response(
        JSON.stringify({
          iceServers: defaultStunServers,
          turnActive,
          turnReason,
          ttl: 0
        }),
        {
          headers: { ...corsHeaders(request), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
        }
      )
    }

    // Room WebSocket upgrade endpoint (/room?id=...&token=...&exp=...&commit=...&role=host|viewer)
    if (url.pathname === '/room') {
      if (!checkRateLimit(clientIp, 'room', 60, 60000)) {
        return new Response('Rate limit exceeded', { status: 429, headers: corsHeaders(request) })
      }
      const auth = await verifyRoomRequestAuth(url, env, ['host', 'viewer'])
      if (!auth.ok) {
        return new Response(auth.error, {
          status: auth.status,
          headers: { ...corsHeaders(request), 'Cache-Control': 'no-store' }
        })
      }

      const id = env.ROOM.idFromName(auth.roomId)
      const obj = env.ROOM.get(id)
      return obj.fetch(request)
    }

    return new Response('Not found', { status: 404, headers: corsHeaders(request) })
  }
}
