import test from 'node:test'
import assert from 'node:assert/strict'
import worker, { Directory, Room } from './index.js'

const secret = 'test-only-room-secret'
const commitment = 'a'.repeat(64)

function createFullEnv(overrideSecret = secret) {
  const dirInstance = new Directory({}, {})
  const rooms = new Map()
  return {
    ROOM_SECRET: overrideSecret,
    DIRECTORY: {
      idFromName: () => 'global',
      get: () => dirInstance
    },
    ROOM: {
      idFromName: (id) => id,
      get: (id) => {
        if (!rooms.has(id)) rooms.set(id, new Room({}, {}))
        return {
          fetch: async (req) => {
            const url = new URL(req.url)
            if (url.pathname === '/close') return rooms.get(id).fetch(req)
            return new Response(`room:${id}`)
          }
        }
      }
    }
  }
}

async function createTicket(options = {}, env = createFullEnv()) {
  const response = await worker.fetch(new Request('https://worker.test/create-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.10' },
    body: JSON.stringify({ keyCommitment: commitment, ...options })
  }), env, {})
  assert.equal(response.status, 200)
  return { env, ticket: await response.json() }
}

function roomEnvironment() {
  return createFullEnv()
}

function roomRequest(ticket, changes = {}) {
  const values = {
    id: ticket.roomId,
    token: ticket.viewerToken,
    exp: String(ticket.expiresAt),
    commit: commitment,
    role: 'viewer',
    ...changes
  }
  const query = new URLSearchParams(values)
  return new Request(`https://worker.test/room?${query}`, { headers: { Upgrade: 'websocket' } })
}

test('room ticket creation binds room, expiry, and key commitment', async () => {
  const { ticket } = await createTicket()
  assert.match(ticket.roomId, /^[A-Za-z0-9_-]{16,64}$/)
  assert.match(ticket.shortCode, /^PC-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/)
  assert.equal(ticket.hostToken.length, 64)
  assert.equal(ticket.viewerToken.length, 64)
  assert.notEqual(ticket.hostToken, ticket.viewerToken)
  assert.ok(ticket.expiresAt > Math.floor(Date.now() / 1000))
})

test('room authorization rejects a missing ticket', async () => {
  const response = await worker.fetch(new Request('https://worker.test/room?id=abcdefghijklmnop&role=viewer', {
    headers: { Upgrade: 'websocket' }
  }), roomEnvironment(), {})
  assert.equal(response.status, 403)
})

test('room authorization rejects forged, expired, and wrong-commitment tickets', async () => {
  const { ticket } = await createTicket()
  const env = roomEnvironment()
  assert.equal((await worker.fetch(roomRequest(ticket, { token: '0'.repeat(64) }), env, {})).status, 403)
  assert.equal((await worker.fetch(roomRequest(ticket, { exp: '1000000000' }), env, {})).status, 403)
  assert.equal((await worker.fetch(roomRequest(ticket, { commit: 'b'.repeat(64) }), env, {})).status, 403)
})

test('room authorization rejects malformed room IDs and roles', async () => {
  const { ticket } = await createTicket()
  const env = roomEnvironment()
  assert.equal((await worker.fetch(roomRequest(ticket, { id: '../unsafe' }), env, {})).status, 400)
  assert.equal((await worker.fetch(roomRequest(ticket, { role: 'admin' }), env, {})).status, 403)
})

test('valid signed ticket reaches its ephemeral room', async () => {
  const { ticket } = await createTicket()
  const response = await worker.fetch(roomRequest(ticket), roomEnvironment(), {})
  assert.equal(response.status, 200)
  assert.equal(await response.text(), `room:${ticket.roomId}`)
})

test('room creation fails closed when the signing secret is missing', async () => {
  const response = await worker.fetch(new Request('https://worker.test/create-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ keyCommitment: commitment })
  }), {}, {})
  assert.equal(response.status, 503)
})

test('short code resolution enforces optional password, lockout, and never exposes hostToken', async () => {
  const { env, ticket } = await createTicket({ password: 'my-secret-password', ttlSeconds: 1800 })
  assert.equal(ticket.passwordProtected, true)

  // Missing password -> 401 passwordRequired
  const missingPw = await worker.fetch(new Request('https://worker.test/resolve-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.11' },
    body: JSON.stringify({ code: ticket.shortCode })
  }), env, {})
  assert.equal(missingPw.status, 401)
  assert.equal((await missingPw.json()).passwordRequired, true)

  // 5 wrong password attempts lock the code
  for (let i = 0; i < 5; i++) {
    const badPw = await worker.fetch(new Request('https://worker.test/resolve-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.11' },
      body: JSON.stringify({ code: ticket.shortCode, password: 'wrong' })
    }), env, {})
    assert.equal(badPw.status, 401)
  }
  const locked = await worker.fetch(new Request('https://worker.test/resolve-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.11' },
    body: JSON.stringify({ code: ticket.shortCode, password: 'my-secret-password' })
  }), env, {})
  assert.equal(locked.status, 429)

  // Fresh code without lockout resolves with viewerToken only
  const { env: env2, ticket: t2 } = await createTicket({ password: 'ok-pw' })
  const okRes = await worker.fetch(new Request('https://worker.test/resolve-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.12' },
    body: JSON.stringify({ code: t2.shortCode.replace(/-/g, '').toLowerCase(), password: 'ok-pw' })
  }), env2, {})
  assert.equal(okRes.status, 200)
  const resolved = await okRes.json()
  assert.equal(resolved.roomId, t2.roomId)
  assert.equal(resolved.viewerToken, t2.viewerToken)
  assert.equal(resolved.hostToken, undefined)
})

test('host session revocation blocks subsequent code resolution and room joins', async () => {
  const { env, ticket } = await createTicket()

  // Unauthorized revocation with viewerToken fails
  const badRevoke = await worker.fetch(new Request('https://worker.test/revoke-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.13' },
    body: JSON.stringify({
      roomId: ticket.roomId,
      hostToken: ticket.viewerToken,
      expiresAt: ticket.expiresAt,
      keyCommitment: commitment
    })
  }), env, {})
  assert.equal(badRevoke.status, 403)

  // Authorized revocation succeeds
  const okRevoke = await worker.fetch(new Request('https://worker.test/revoke-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.13' },
    body: JSON.stringify({
      roomId: ticket.roomId,
      hostToken: ticket.hostToken,
      expiresAt: ticket.expiresAt,
      keyCommitment: commitment
    })
  }), env, {})
  assert.equal(okRevoke.status, 200)

  const resAfter = await worker.fetch(new Request('https://worker.test/resolve-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.13' },
    body: JSON.stringify({ code: ticket.shortCode })
  }), env, {})
  assert.equal(resAfter.status, 410)

  const wsAfter = await worker.fetch(roomRequest(ticket), env, {})
  assert.equal(wsAfter.status, 410)
})

test('neverExpire room stays valid, supports /extend-room, and viewerToken cannot extend', async () => {
  const { env, ticket } = await createTicket({ neverExpire: true })
  assert.equal(ticket.neverExpire, true)
  assert.ok(ticket.expiresAt - Math.floor(Date.now() / 1000) > 86400 * 20)

  const resolveRes = await worker.fetch(new Request('https://worker.test/resolve-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.14' },
    body: JSON.stringify({ code: ticket.shortCode })
  }), env, {})
  assert.equal(resolveRes.status, 200)
  const resolved = await resolveRes.json()
  assert.equal(resolved.neverExpire, true)

  // Viewer token cannot extend session
  const badExtend = await worker.fetch(new Request('https://worker.test/extend-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.14' },
    body: JSON.stringify({
      roomId: ticket.roomId,
      hostToken: ticket.viewerToken,
      expiresAt: ticket.expiresAt,
      keyCommitment: commitment,
      ttlSeconds: 3600
    })
  }), env, {})
  assert.equal(badExtend.status, 403)

  // Host can update duration from neverExpire to timed 3600s
  const okExtend = await worker.fetch(new Request('https://worker.test/extend-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.14' },
    body: JSON.stringify({
      roomId: ticket.roomId,
      hostToken: ticket.hostToken,
      expiresAt: ticket.expiresAt,
      keyCommitment: commitment,
      ttlSeconds: 3600,
      neverExpire: false
    })
  }), env, {})
  assert.equal(okExtend.status, 200)
  const extData = await okExtend.json()
  assert.equal(extData.neverExpire, false)
  assert.ok(extData.expiresAt <= Math.floor(Date.now() / 1000) + 3700)
  assert.notEqual(extData.hostToken, ticket.hostToken)
  assert.notEqual(extData.viewerToken, ticket.viewerToken)
})

test('Directory Durable Object persists short codes across restart and distinguishes offline vs expired vs revoked', async () => {
  const backing = new Map()
  const mockState = {
    blockConcurrencyWhile: (fn) => Promise.resolve().then(fn),
    storage: {
      get: async (k) => backing.get(k),
      put: async (k, v) => { backing.set(k, structuredClone(v)) },
      delete: async (k) => backing.delete(k)
    }
  }
  const makeEnv = () => {
    const dir = new Directory(mockState, {})
    return {
      ROOM_SECRET: secret,
      DIRECTORY: { idFromName: () => 'global', get: () => dir },
      ROOM: {
        idFromName: (id) => id,
        get: () => ({ fetch: async () => new Response(JSON.stringify({ ok: true })) })
      }
    }
  }

  const env1 = makeEnv()
  const createRes = await worker.fetch(new Request('https://worker.test/create-room', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.44' },
    body: JSON.stringify({ keyCommitment: commitment, ttlSeconds: 3600 })
  }), env1, {})
  assert.equal(createRes.status, 200)
  const created = await createRes.json()

  // Simulate DO hibernation/restart with fresh Directory instance sharing storage
  const env2 = makeEnv()
  const resolveAfterRestart = await worker.fetch(new Request('https://worker.test/resolve-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.44' },
    body: JSON.stringify({ code: created.shortCode.toLowerCase().replace(/-/g, ' ') })
  }), env2, {})
  assert.equal(resolveAfterRestart.status, 200)
  const resolved = await resolveAfterRestart.json()
  assert.equal(resolved.roomId, created.roomId)

  // Host disconnected maps to HOST_OFFLINE, not EXPIRED or REVOKED
  await env2.DIRECTORY.get().fetch(new Request('https://directory.internal/host-closed', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomId: created.roomId, reason: 'Host disconnected' })
  }))
  const offlineRes = await worker.fetch(new Request('https://worker.test/resolve-code', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.44' },
    body: JSON.stringify({ code: created.shortCode })
  }), env2, {})
  assert.equal(offlineRes.status, 410)
  assert.equal((await offlineRes.json()).code, 'HOST_OFFLINE')
})

test('/turn-credentials enforces auth, handles Cloudflare object & array ICE payloads, and falls back to STUN cleanly', async () => {
  const { env, ticket } = await createTicket()

  // Missing or invalid token rejected
  const unauth = await worker.fetch(
    new Request(`https://worker.test/turn-credentials?id=${ticket.roomId}&role=viewer`, {
      headers: { 'CF-Connecting-IP': '203.0.113.70' }
    }),
    env,
    {}
  )
  assert.equal(unauth.status, 403)

  // No TURN keys -> STUN fallback with turnActive=false
  const turnQuery = new URLSearchParams({
    id: ticket.roomId,
    token: ticket.viewerToken,
    exp: String(ticket.expiresAt),
    commit: commitment,
    role: 'viewer',
    ttl: '1800'
  })
  const noTurn = await worker.fetch(
    new Request(`https://worker.test/turn-credentials?${turnQuery}`, {
      headers: { 'CF-Connecting-IP': '203.0.113.71' }
    }),
    env,
    {}
  )
  assert.equal(noTurn.status, 200)
  const noTurnData = await noTurn.json()
  assert.equal(noTurnData.turnActive, false)
  assert.equal(noTurnData.turnReason, 'turn_not_configured')
  assert.ok(noTurnData.iceServers.some((s) => String(s.urls).startsWith('stun:')))

  // Mock Cloudflare Realtime TURN returning single-object iceServers (without stun:)
  const originalFetch = globalThis.fetch
  const envWithTurn = { ...env, TURN_KEY_ID: 'turn-key-123', TURN_API_TOKEN: 'turn-secret-abc' }
  try {
    globalThis.fetch = async (input, init) => {
      assert.match(String(input), /rtc\.live\.cloudflare\.com\/v1\/turn\/keys\/turn-key-123\/credentials\/generate/)
      assert.equal(init?.headers?.Authorization, 'Bearer turn-secret-abc')
      return new Response(
        JSON.stringify({
          iceServers: {
            urls: ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:5349?transport=tcp'],
            username: 'u-temp',
            credential: 'c-temp'
          }
        }),
        { status: 201, headers: { 'Content-Type': 'application/json' } }
      )
    }
    const objRes = await worker.fetch(
      new Request(`https://worker.test/turn-credentials?${turnQuery}`, {
        headers: { 'CF-Connecting-IP': '203.0.113.72' }
      }),
      envWithTurn,
      {}
    )
    assert.equal(objRes.status, 200)
    const objData = await objRes.json()
    assert.equal(objData.turnActive, true)
    assert.equal(objData.turnReason, 'turn_active')
    assert.equal(objData.ttl, 1800)
    assert.ok(objData.expiresAt > Math.floor(Date.now() / 1000))
    assert.ok(objData.iceServers.some((s) => String(s.urls).startsWith('stun:')))
    assert.ok(objData.iceServers.some((s) => Array.isArray(s.urls) && s.username === 'u-temp'))

    // Upstream failure falls back to STUN safely without leaking secrets
    globalThis.fetch = async () => new Response('Upstream error', { status: 502 })
    const errRes = await worker.fetch(
      new Request(`https://worker.test/turn-credentials?${turnQuery}`, {
        headers: { 'CF-Connecting-IP': '203.0.113.73' }
      }),
      envWithTurn,
      {}
    )
    assert.equal(errRes.status, 200)
    const errData = await errRes.json()
    assert.equal(errData.turnActive, false)
    assert.equal(errData.turnReason, 'turn_upstream_error')
    assert.equal(JSON.stringify(errData).includes('turn-secret-abc'), false)
  } finally {
    globalThis.fetch = originalFetch
  }
})
