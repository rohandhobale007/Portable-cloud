// Ephemeral Short-Code Directory Durable Object (IN-MEMORY ONLY — ZERO STORAGE)
// Maps short human-readable codes (PC-XXXX-XXXX) to room tickets without storing
// encryption keys, host tokens, or file data.

const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'
const MAX_FAILED_PASSWORD_ATTEMPTS = 5
const LOCKOUT_SECONDS = 300
const MAX_IP_RESOLVE_PER_MIN = 20

function generateShortCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  let raw = ''
  for (let i = 0; i < 8; i++) {
    raw += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
  }
  return `PC-${raw.slice(0, 4)}-${raw.slice(4, 8)}`
}

export function normalizeShortCode(rawCode) {
  if (typeof rawCode !== 'string') return null
  const compact = rawCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  const body = compact.startsWith('PC') ? compact.slice(2) : compact
  if (body.length !== 8) return null
  for (const ch of body) {
    if (!CODE_ALPHABET.includes(ch)) return null
  }
  return `PC-${body.slice(0, 4)}-${body.slice(4, 8)}`
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

export async function hashAccessPassword(password, saltHex) {
  const enc = new TextEncoder()
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits'])
  const saltBytes = new Uint8Array(saltHex.match(/../g).map((h) => parseInt(h, 16)))
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations: 10000, hash: 'SHA-256' },
    keyMaterial,
    256
  )
  return Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('')
}

export class Directory {
  constructor(state, env) {
    this.state = state
    this.env = env
    // Map<shortCode, { roomId, viewerToken, keyCommitment, expiresAt, neverExpire, hostTokenHash, passwordHash, passwordSalt, failedAttempts, lockedUntil, revoked, expired, hostOffline }>
    this.byCode = new Map()
    // Map<roomId, shortCode>
    this.codeByRoom = new Map()
    // Room terminal/lifecycle sets
    this.revokedRooms = new Set()
    this.expiredRooms = new Set()
    this.hostOfflineRooms = new Set()
    // Map<ip, { count, resetAt }>
    this.ipResolveLimits = new Map()

    this.ready = this.state?.blockConcurrencyWhile
      ? this.state.blockConcurrencyWhile(() => this.loadFromStorage())
      : this.loadFromStorage()
  }

  async loadFromStorage() {
    const storage = this.state?.storage
    if (!storage) return
    try {
      const saved = await storage.get('directory_state_v1')
      if (!saved || typeof saved !== 'object') return
      if (Array.isArray(saved.entries)) {
        for (const [code, entry] of saved.entries) {
          if (typeof code === 'string' && entry && typeof entry.roomId === 'string') {
            this.byCode.set(code, entry)
            this.codeByRoom.set(entry.roomId, code)
          }
        }
      }
      if (Array.isArray(saved.revoked)) {
        for (const id of saved.revoked) this.revokedRooms.add(id)
      }
      if (Array.isArray(saved.expired)) {
        for (const id of saved.expired) this.expiredRooms.add(id)
      }
      if (Array.isArray(saved.hostOffline)) {
        for (const id of saved.hostOffline) this.hostOfflineRooms.add(id)
      }
    } catch {
      // Fall back to in-memory state if storage read fails
    }
  }

  async persistToStorage() {
    const storage = this.state?.storage
    if (!storage) return
    try {
      await storage.put('directory_state_v1', {
        entries: Array.from(this.byCode.entries()),
        revoked: Array.from(this.revokedRooms).slice(-500),
        expired: Array.from(this.expiredRooms).slice(-500),
        hostOffline: Array.from(this.hostOfflineRooms).slice(-500)
      })
    } catch {
      // Non-fatal in-memory fallback
    }
  }

  pruneExpired() {
    const now = Math.floor(Date.now() / 1000)
    let changed = false
    for (const [code, entry] of this.byCode.entries()) {
      if (!entry.neverExpire && now >= entry.expiresAt) {
        this.byCode.delete(code)
        if (this.codeByRoom.get(entry.roomId) === code) {
          this.codeByRoom.delete(entry.roomId)
        }
        this.expiredRooms.add(entry.roomId)
        changed = true
      }
    }
    return changed
  }

  checkIpLimit(ip) {
    const now = Date.now()
    let rec = this.ipResolveLimits.get(ip)
    if (!rec || now >= rec.resetAt) {
      rec = { count: 1, resetAt: now + 60000 }
      this.ipResolveLimits.set(ip, rec)
      if (this.ipResolveLimits.size > 2000) {
        for (const [k, v] of this.ipResolveLimits.entries()) {
          if (now >= v.resetAt) this.ipResolveLimits.delete(k)
        }
      }
      return true
    }
    rec.count += 1
    return rec.count <= MAX_IP_RESOLVE_PER_MIN
  }

  async fetch(request) {
    await this.ready
    const url = new URL(request.url)
    const pruned = this.pruneExpired()
    if (pruned) await this.persistToStorage()

    if (url.pathname === '/register' && request.method === 'POST') {
      const body = await request.json()
      let shortCode = ''
      for (let attempt = 0; attempt < 16; attempt++) {
        const candidate = generateShortCode()
        if (!this.byCode.has(candidate)) {
          shortCode = candidate
          break
        }
      }
      if (!shortCode) {
        return new Response(JSON.stringify({ error: 'Unable to allocate short code' }), { status: 503 })
      }

      this.byCode.set(shortCode, {
        roomId: body.roomId,
        viewerToken: body.viewerToken,
        keyCommitment: body.keyCommitment,
        expiresAt: body.expiresAt,
        neverExpire: Boolean(body.neverExpire),
        hostTokenHash: body.hostTokenHash,
        passwordHash: body.passwordHash || null,
        passwordSalt: body.passwordSalt || null,
        failedAttempts: 0,
        lockedUntil: 0,
        revoked: false,
        expired: false,
        hostOffline: false
      })
      this.codeByRoom.set(body.roomId, shortCode)
      await this.persistToStorage()

      return new Response(JSON.stringify({ shortCode }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    if (url.pathname === '/resolve' && request.method === 'POST') {
      const body = await request.json()
      const clientIp = typeof body.clientIp === 'string' ? body.clientIp : 'unknown'
      if (!this.checkIpLimit(clientIp)) {
        return new Response(
          JSON.stringify({ error: 'Too many connection attempts. Please wait a minute and try again.', code: 'RATE_LIMITED' }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }

      const normalized = normalizeShortCode(body.code)
      if (!normalized) {
        return new Response(
          JSON.stringify({ error: 'Invalid sharing code format.', code: 'INVALID_CODE' }),
          { status: 400, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }

      const entry = this.byCode.get(normalized)
      if (!entry) {
        return new Response(
          JSON.stringify({ error: 'This sharing code was not found. Ask the host for a fresh code.', code: 'NOT_FOUND' }),
          { status: 404, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }

      const now = Math.floor(Date.now() / 1000)
      if (entry.revoked || this.revokedRooms.has(entry.roomId)) {
        return new Response(
          JSON.stringify({ error: 'This sharing session has been stopped by the owner.', code: 'REVOKED' }),
          { status: 410, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }
      if (entry.hostOffline || this.hostOfflineRooms.has(entry.roomId)) {
        return new Response(
          JSON.stringify({ error: 'The owner is currently offline. Ask them to turn on Portable Cloud.', code: 'HOST_OFFLINE' }),
          { status: 410, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }
      if (entry.expired || this.expiredRooms.has(entry.roomId) || (!entry.neverExpire && now >= entry.expiresAt)) {
        entry.expired = true
        this.expiredRooms.add(entry.roomId)
        await this.persistToStorage()
        return new Response(
          JSON.stringify({ error: 'This sharing code has expired.', code: 'EXPIRED' }),
          { status: 410, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }
      if (entry.lockedUntil && now < entry.lockedUntil) {
        return new Response(
          JSON.stringify({ error: 'Too many incorrect password attempts. Please try again later.', code: 'LOCKED' }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
        )
      }

      if (entry.passwordHash && entry.passwordSalt) {
        const providedPassword = typeof body.password === 'string' ? body.password : ''
        if (!providedPassword) {
          return new Response(
            JSON.stringify({ error: 'This session requires an access password.', code: 'PASSWORD_REQUIRED', passwordRequired: true }),
            { status: 401, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
          )
        }
        const computed = await hashAccessPassword(providedPassword, entry.passwordSalt)
        if (!timingSafeEqualHex(computed, entry.passwordHash)) {
          entry.failedAttempts += 1
          if (entry.failedAttempts >= MAX_FAILED_PASSWORD_ATTEMPTS) {
            entry.lockedUntil = now + LOCKOUT_SECONDS
          }
          return new Response(
            JSON.stringify({
              error: entry.failedAttempts >= MAX_FAILED_PASSWORD_ATTEMPTS
                ? 'Too many incorrect password attempts. Code temporarily locked.'
                : 'Incorrect access password.',
              code: 'INVALID_PASSWORD',
              passwordRequired: true
            }),
            { status: 401, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
          )
        }
        entry.failedAttempts = 0
      }

      return new Response(
        JSON.stringify({
          roomId: entry.roomId,
          viewerToken: entry.viewerToken,
          expiresAt: entry.expiresAt,
          neverExpire: Boolean(entry.neverExpire),
          keyCommitment: entry.keyCommitment,
          shortCode: normalized
        }),
        { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } }
      )
    }

    if (url.pathname === '/extend' && request.method === 'POST') {
      const body = await request.json()
      const roomId = body.roomId
      const code = typeof roomId === 'string' ? this.codeByRoom.get(roomId) : null
      if (code) {
        const entry = this.byCode.get(code)
        if (entry) {
          if (entry.revoked || this.revokedRooms.has(roomId)) {
            return new Response(JSON.stringify({ error: 'Room is already stopped' }), { status: 410 })
          }
          if (!timingSafeEqualHex(entry.hostTokenHash, body.prevHostTokenHash)) {
            return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 403 })
          }
          entry.expiresAt = body.expiresAt
          entry.neverExpire = Boolean(body.neverExpire)
          entry.viewerToken = body.viewerToken
          entry.hostTokenHash = body.hostTokenHash
          await this.persistToStorage()
        }
      }
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    if (url.pathname === '/host-closed' && request.method === 'POST') {
      const body = await request.json()
      const roomId = body?.roomId
      const reason = typeof body?.reason === 'string' ? body.reason.toLowerCase() : ''
      if (typeof roomId === 'string') {
        const code = this.codeByRoom.get(roomId)
        const entry = code ? this.byCode.get(code) : null
        if (reason.includes('expired')) {
          if (entry) entry.expired = true
          this.expiredRooms.add(roomId)
        } else if (reason.includes('revoked') || reason.includes('host closed')) {
          if (entry) entry.revoked = true
          this.revokedRooms.add(roomId)
        } else {
          if (entry) entry.hostOffline = true
          this.hostOfflineRooms.add(roomId)
        }
        await this.persistToStorage()
      }
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    if (url.pathname === '/host-reconnected' && request.method === 'POST') {
      const body = await request.json()
      const roomId = body?.roomId
      if (typeof roomId === 'string') {
        this.hostOfflineRooms.delete(roomId)
        const code = this.codeByRoom.get(roomId)
        const entry = code ? this.byCode.get(code) : null
        if (entry) entry.hostOffline = false
        await this.persistToStorage()
      }
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    if (url.pathname === '/revoke' && request.method === 'POST') {
      const body = await request.json()
      const roomId = body.roomId
      const hostTokenHash = body.hostTokenHash
      const code = this.codeByRoom.get(roomId)
      if (code) {
        const entry = this.byCode.get(code)
        if (entry && !timingSafeEqualHex(entry.hostTokenHash, hostTokenHash)) {
          return new Response(JSON.stringify({ error: 'Unauthorized revocation' }), { status: 403 })
        }
        if (entry) {
          entry.revoked = true
        }
      }
      if (typeof roomId === 'string') {
        this.revokedRooms.add(roomId)
      }
      await this.persistToStorage()
      return new Response(JSON.stringify({ ok: true }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    if (url.pathname === '/status' && request.method === 'GET') {
      const roomId = url.searchParams.get('roomId') || ''
      const code = this.codeByRoom.get(roomId)
      const entry = code ? this.byCode.get(code) : null
      const revoked = this.revokedRooms.has(roomId) || Boolean(entry?.revoked)
      const expired = this.expiredRooms.has(roomId) || Boolean(entry?.expired)
      const hostOffline = this.hostOfflineRooms.has(roomId) || Boolean(entry?.hostOffline)
      const neverExpire = Boolean(entry?.neverExpire)
      return new Response(JSON.stringify({ revoked, expired, hostOffline, neverExpire }), {
        headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
      })
    }

    return new Response('Not found', { status: 404 })
  }
}
