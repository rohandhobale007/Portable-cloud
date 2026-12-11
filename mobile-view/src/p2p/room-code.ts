import { DecryptKey, importKeyFromHex } from './crypto'
import { normalizeSignalingUrl } from './config'
import { hexToBytes, sha256HexSync } from './x25519'

const SHORT_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'

export class PasswordRequiredError extends Error {
  public readonly code: string
  constructor(message: string, code = 'PASSWORD_REQUIRED') {
    super(message)
    this.name = 'PasswordRequiredError'
    this.code = code
  }
}

export class RoomLookupError extends Error {
  public readonly code: string
  constructor(message: string, code: string) {
    super(message)
    this.name = 'RoomLookupError'
    this.code = code
  }
}

export function extractRoomCodeInput(rawInput: string): string {
  const trimmed = rawInput.trim()
  if (!trimmed) return ''

  // Support pasting a full URL with #code=... or ?code=...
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

export type ResolvedRoomJoin =
  | {
      mode: 'full'
      roomId: string
      key: DecryptKey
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
): Promise<ResolvedRoomJoin> {
  const shortCode = normalizeShortCodeInput(rawCode)
  if (!shortCode) {
    const parsed = await parseRoomCode(rawCode)
    return { mode: 'full', ...parsed }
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
    // ignore non-JSON body
  }

  if (!res.ok) {
    if (res.status === 401 || data.passwordRequired) {
      throw new PasswordRequiredError(
        data.error || 'This session requires an access password.',
        data.code || 'PASSWORD_REQUIRED'
      )
    }
    if (data.code === 'EXPIRED') {
      throw new RoomLookupError('This sharing code has expired.', 'EXPIRED')
    }
    if (data.code === 'REVOKED') {
      throw new RoomLookupError('This sharing session has been stopped by the owner.', 'REVOKED')
    }
    if (data.code === 'HOST_OFFLINE') {
      throw new RoomLookupError('The owner is currently offline. Ask them to turn on Portable Cloud.', 'HOST_OFFLINE')
    }
    if (res.status === 404 || data.code === 'NOT_FOUND') {
      throw new RoomLookupError(
        'This sharing code was not found or the host restarted. Ask the host for the current code.',
        'NOT_FOUND'
      )
    }
    if (data.code === 'INVALID_CODE') {
      throw new RoomLookupError(data.error || 'Invalid sharing code format. Expected PC-XXXX-XXXX.', 'INVALID_CODE')
    }
    throw new RoomLookupError(data.error || 'Unable to connect. Check your network and try again.', data.code || 'NETWORK_ERROR')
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

export async function parseRoomCode(
  code: string
): Promise<{ roomId: string; key: DecryptKey; keyHex: string; keyCommitment: string; expiresAt: number; token: string; normalizedCode: string }> {
  const normalizedCode = extractRoomCodeInput(code)
  if (!normalizedCode) {
    throw new Error('Please enter a sharing code.')
  }

  let clean = normalizedCode
  if (clean.startsWith('PORT-')) {
    clean = clean.slice(5)
  }

  let b64 = clean.replace(/-/g, '+').replace(/_/g, '/')
  while (b64.length % 4 !== 0) {
    b64 += '='
  }

  let parsed: { r?: string; k?: string; c?: string; e?: number; t?: string }
  try {
    const jsonStr = atob(b64)
    parsed = JSON.parse(jsonStr) as { r?: string; k?: string; c?: string; e?: number; t?: string }
  } catch {
    throw new Error('Invalid sharing code format. Enter a PC-XXXX-XXXX code.')
  }

  if (!/^[A-Za-z0-9_-]{16,64}$/.test(parsed.r || '') || !/^[0-9a-f]{64}$/i.test(parsed.k || '') ||
    !/^[0-9a-f]{64}$/i.test(parsed.c || '') || !Number.isSafeInteger(parsed.e) || !/^[0-9a-f]{64}$/i.test(parsed.t || '')) {
    throw new Error('Invalid sharing code structure.')
  }
  if (parsed.e! * 1000 <= Date.now()) throw new Error('This sharing code has expired.')

  const roomId = parsed.r!
  const keyHex = parsed.k!
  const key = await importKeyFromHex(keyHex)
  const commitment = sha256HexSync(hexToBytes(keyHex))
  if (commitment !== parsed.c!.toLowerCase()) throw new Error('Sharing code key verification failed.')

  return {
    roomId,
    key,
    keyHex,
    keyCommitment: parsed.c!.toLowerCase(),
    expiresAt: parsed.e!,
    token: parsed.t!.toLowerCase(),
    normalizedCode
  }
}
