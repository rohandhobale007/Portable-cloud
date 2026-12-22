import test from 'node:test'
import assert from 'node:assert/strict'
import { Room } from './room.js'

test('invalid reconnect cannot consume the host reconnect grace period', async () => {
  const room = new Room({}, {})
  room.hostEverConnected = true
  room.hostPendingReconnect = true
  room.keyCommitment = 'a'.repeat(64)
  const timer = setTimeout(() => {}, 10000)
  room.hostReconnectTimer = timer
  try {
    const response = await room.fetch(new Request(
      `https://room.internal/room?role=host&commit=${'b'.repeat(64)}&exp=${Math.floor(Date.now() / 1000) + 60}`,
      { headers: { Upgrade: 'websocket' } }
    ))
    assert.equal(response.status, 403)
    assert.equal(room.hostPendingReconnect, true)
    assert.equal(room.hostReconnectTimer, timer)
  } finally {
    clearTimeout(timer)
  }
})
