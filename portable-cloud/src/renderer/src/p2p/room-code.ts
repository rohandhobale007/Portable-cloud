import { generateCryptoKey, importKeyFromHex } from './crypto'
import { normalizeSignalingUrl } from './config'

const SHORT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

export class PasswordRequiredError extends Error {
  public readonly code: string
  constructor(message: string, code = 'PASSWORD_REQUIRED') {
    super(message)
    this.name = 'PasswordRequiredError'
    this.code = code
  }
}

export function extractRoomCodeInput(rawInput: string): string {
  const trimmed = rawInput.trim()
  if (!trimmed) return ''
  const hashMatch = trimmed.match(/[#?&](?:code|c)=([^&\s]+)/i)
  if (hashMatch && hashMatch[1]) {
    return decodeURIComponent(hashMatch[1]).trim()
  }
  return trimmed
}

export function normalizeShortCodeInput(rawInput: string): string | null {
  const extracted = extractRoomCodeInput(rawInput)
  if (!extracted || extracted.startsWith('PORT-')) return null
  const compact = extracted.toUpperCase().replace(/[^A-Z0-9]/g, '')
  const body = compact.startsWith('PC') ? compact.slice(2) : compact
  if (body.length !== 8) return null
  for (const ch of body) {
    if (!SHORT_CODE_ALPHABET.includes(ch)) return null
  }
  return `PC-${body.slice(0, 4)}-${body.slice(4, 8)}`
}

export type ResolvedDesktopRoomJoin =
  | {
      mode: 'full'
      roomId: string
      key: CryptoKey
      keyHex: string
      keyCommitment: string
      expiresAt: number
      token: string
      normalizedCode: string
    }
  | {
      mode: 'shortcode'
      shortCode: string
      roomId: string
      keyCommitment: string
      expiresAt: number
      neverExpire: boolean
      token: string
      normalizedCode: string
    }

export async function resolveJoinInput(
  signalingUrl: string,
  rawCode: string,
  password?: string
): Promise<ResolvedDesktopRoomJoin> {
  const shortCode = normalizeShortCodeInput(rawCode)
  if (!shortCode) {
    const parsed = await parseRoomCode(rawCode)
    return { mode: 'full', ...parsed, normalizedCode: extractRoomCodeInput(rawCode) }
  }

  const baseUrl = normalizeSignalingUrl(signalingUrl)
  if (!baseUrl) {
    throw new Error('Unable to connect. Check your network configuration in Settings.')
  }

  let res: Response
  try {
    res = await fetch(`${baseUrl}/resolve-code`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: shortCode, password: password || '' }),
      signal: AbortSignal.timeout(10000)
    })
  } catch {
    throw new Error('Unable to connect. Check your network and try again.')
  }

  let data: {
    roomId?: string
    viewerToken?: string
    expiresAt?: number
    neverExpire?: boolean
    keyCommitment?: string
    shortCode?: string
    error?: string
    code?: string
    passwordRequired?: boolean
  } = {}
  try {
    data = (await res.json()) as typeof data
  } catch {
    // ignore
  }

  if (!res.ok) {
    if (res.status === 401 || data.passwordRequired) {
      throw new PasswordRequiredError(
        data.error || 'This session requires an access password.',
        data.code || 'PASSWORD_REQUIRED'
      )
    }
    throw new Error(data.error || `Failed to resolve sharing code (HTTP ${res.status})`)
  }

  if (
    !/^[A-Za-z0-9_-]{16,64}$/.test(data.roomId || '') ||
    !/^[0-9a-f]{64}$/i.test(data.viewerToken || '') ||
    !/^[0-9a-f]{64}$/i.test(data.keyCommitment || '') ||
    !Number.isSafeInteger(data.expiresAt)
  ) {
    throw new Error('Received an invalid session response.')
  }

  return {
    mode: 'shortcode',
    shortCode: data.shortCode || shortCode,
    roomId: data.roomId!,
    token: data.viewerToken!.toLowerCase(),
    expiresAt: data.expiresAt!,
    neverExpire: Boolean(data.neverExpire),
    keyCommitment: data.keyCommitment!.toLowerCase(),
    normalizedCode: data.shortCode || shortCode
  }
}

export interface RoomSessionInfo {
  roomId: string
  shortCode: string | null
  key: CryptoKey
  keyHex: string
  keyCommitment: string
  expiresAt: number
  neverExpire: boolean
  hostToken: string
  viewerToken: string
  passwordProtected: boolean
  code: string
}

export interface CreateRoomOptions {
  ttlSeconds?: number
  neverExpire?: boolean
  password?: string
}

/**
 * Generates a random room key, obtains role-bound HMAC tickets and a short discovery code
 * from the signaling Worker, and keeps hostToken/keyHex off the server.
 */
export async function createRoomSession(
  signalingUrl: string,
  options: CreateRoomOptions = {}
): Promise<RoomSessionInfo> {
  const baseUrl = normalizeSignalingUrl(signalingUrl)
  if (!baseUrl) {
    throw new Error('Signaling URL is empty. Configure your Cloudflare Worker URL in Settings.')
  }

  let parsedBase: URL
  try {
    parsedBase = new URL(baseUrl)
  } catch {
    throw new Error(`Invalid signaling URL "${signalingUrl}". Enter a full http:// or https:// URL in Settings.`)
  }

  const endpoint = `${parsedBase.origin}${parsedBase.pathname.replace(/\/+$/, '')}/create-room`
  const { key, rawKeyHex } = await generateCryptoKey()
  const rawKey = new Uint8Array(rawKeyHex.match(/../g)!.map((value) => parseInt(value, 16)))
  const commitmentBytes = new Uint8Array(await window.crypto.subtle.digest('SHA-256', rawKey))
  const keyCommitment = Array.from(commitmentBytes, (value) => value.toString(16).padStart(2, '0')).join('')

  const bodyPayload: Record<string, unknown> = { keyCommitment }
  if (options.neverExpire) {
    bodyPayload.neverExpire = true
  } else if (typeof options.ttlSeconds === 'number') {
    bodyPayload.ttlSeconds = options.ttlSeconds
  }
  if (options.password && options.password.length > 0) {
    bodyPayload.password = options.password
  }

  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyPayload),
      signal: AbortSignal.timeout(10000)
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === 'TimeoutError') {
      throw new Error(`Unable to contact the signaling server (${endpoint} timed out). Check your network connection.`)
    }
    throw new Error(
      `Unable to contact the signaling server at ${endpoint}. Check your network connection or Settings > Advanced Network.`
    )
  }

  if (!response.ok) {
    const serverBody = (await response.text().catch(() => '')).trim().slice(0, 240)
    throw new Error(
      `Room creation failed (HTTP ${response.status} from ${endpoint})${serverBody ? `: ${serverBody}` : ''}`
    )
  }

  const ticket = await response.json() as {
    roomId: string
    shortCode?: string | null
    expiresAt: number
    neverExpire?: boolean
    hostToken: string
    viewerToken: string
    passwordProtected?: boolean
  }
  if (
    !/^[A-Za-z0-9_-]{16,64}$/.test(ticket.roomId) ||
    !Number.isSafeInteger(ticket.expiresAt) ||
    !/^[0-9a-f]{64}$/i.test(ticket.hostToken || '') ||
    !/^[0-9a-f]{64}$/i.test(ticket.viewerToken || '')
  ) {
    throw new Error('Signaling service returned an invalid room ticket')
  }
  const payload = JSON.stringify({
    r: ticket.roomId,
    k: rawKeyHex,
    c: keyCommitment,
    e: ticket.expiresAt,
    t: ticket.viewerToken.toLowerCase()
  })
  const encoded = btoa(payload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  const code = `PORT-${encoded}`
  return {
    roomId: ticket.roomId,
    shortCode: ticket.shortCode || null,
    key,
    keyHex: rawKeyHex,
    keyCommitment,
    expiresAt: ticket.expiresAt,
    neverExpire: Boolean(ticket.neverExpire),
    hostToken: ticket.hostToken.toLowerCase(),
    viewerToken: ticket.viewerToken.toLowerCase(),
    passwordProtected: Boolean(ticket.passwordProtected),
    code
  }
}

export async function extendRoomSession(
  signalingUrl: string,
  session: RoomSessionInfo,
  options: { addSeconds?: number; ttlSeconds?: number; neverExpire?: boolean }
): Promise<RoomSessionInfo> {
  const baseUrl = normalizeSignalingUrl(signalingUrl)
  if (!baseUrl) {
    throw new Error('Signaling URL is not configured.')
  }
  const res = await fetch(`${baseUrl}/extend-room`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      roomId: session.roomId,
      hostToken: session.hostToken,
      expiresAt: session.expiresAt,
      keyCommitment: session.keyCommitment,
      ...options
    }),
    signal: AbortSignal.timeout(8000)
  })
  if (!res.ok) {
    const body = (await res.text().catch(() => '')).trim()
    throw new Error(body || `Failed to extend session (HTTP ${res.status})`)
  }
  const data = (await res.json()) as {
    expiresAt: number
    neverExpire?: boolean
    hostToken: string
    viewerToken: string
  }
  const payload = JSON.stringify({
    r: session.roomId,
    k: session.keyHex,
    c: session.keyCommitment,
    e: data.expiresAt,
    t: data.viewerToken.toLowerCase()
  })
  const encoded = btoa(payload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return {
    ...session,
    expiresAt: data.expiresAt,
    neverExpire: Boolean(data.neverExpire),
    hostToken: data.hostToken.toLowerCase(),
    viewerToken: data.viewerToken.toLowerCase(),
    code: `PORT-${encoded}`
  }
}

export async function revokeRoomSession(
  signalingUrl: string,
  session: Pick<RoomSessionInfo, 'roomId' | 'hostToken' | 'expiresAt' | 'keyCommitment'>
): Promise<void> {
  const baseUrl = normalizeSignalingUrl(signalingUrl)
  if (!baseUrl) return
  try {
    await fetch(`${baseUrl}/revoke-room`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        roomId: session.roomId,
        hostToken: session.hostToken,
        expiresAt: session.expiresAt,
        keyCommitment: session.keyCommitment
      }),
      signal: AbortSignal.timeout(5000)
    })
  } catch {
    // Best-effort revocation if offline
  }
}

/**
 * Parses a shareable room code back into the room ID and encryption key.
 */
export async function parseRoomCode(
  code: string
): Promise<{ roomId: string; key: CryptoKey; keyHex: string; keyCommitment: string; expiresAt: number; token: string }> {
  let clean = extractRoomCodeInput(code)
  if (clean.startsWith('PORT-')) {
    clean = clean.slice(5)
  }

  // Restore base64 padding
  let b64 = clean.replace(/-/g, '+').replace(/_/g, '/')
  while (b64.length % 4 !== 0) {
    b64 += '='
  }

  const jsonStr = atob(b64)
  const parsed = JSON.parse(jsonStr) as { r: string; k: string; c: string; e: number; t: string }

  if (!/^[A-Za-z0-9_-]{16,64}$/.test(parsed.r || '') || !/^[0-9a-f]{64}$/i.test(parsed.k || '') ||
    !/^[0-9a-f]{64}$/i.test(parsed.c || '') || !Number.isSafeInteger(parsed.e) || !/^[0-9a-f]{64}$/i.test(parsed.t || '')) {
    throw new Error('Invalid room code structure')
  }
  if (parsed.e * 1000 <= Date.now()) throw new Error('This room code has expired. Ask the host to create a new one.')

  const rawKey = new Uint8Array(parsed.k.match(/../g)!.map((value) => parseInt(value, 16)))
  const actualCommitment = new Uint8Array(await window.crypto.subtle.digest('SHA-256', rawKey))
  const actualHex = Array.from(actualCommitment, (value) => value.toString(16).padStart(2, '0')).join('')
  if (actualHex !== parsed.c.toLowerCase()) throw new Error('Room code key commitment is invalid')

  const key = await importKeyFromHex(parsed.k)

  return {
    roomId: parsed.r,
    key,
    keyHex: parsed.k,
    keyCommitment: parsed.c.toLowerCase(),
    expiresAt: parsed.e,
    token: parsed.t.toLowerCase()
  }
}
