const STORAGE_KEY = 'portable_cloud_cloudflare_signaling_url'
const PLACEHOLDER_SIGNALING_URL = 'https://relay-signal.workers.dev'
const MEMORY_LIMIT_STORAGE_KEY = 'portable_cloud_mobile_memory_limit_mb'

function isLoopbackHost(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr)
    return /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(parsed.hostname)
  } catch {
    return false
  }
}

export const DEFAULT_MOBILE_MEMORY_LIMIT_MB = 64
export const MIN_MOBILE_MEMORY_LIMIT_MB = 16
export const MAX_MOBILE_MEMORY_LIMIT_MB = 512

export function normalizeSignalingUrl(rawUrl: string): string {
  let cleaned = rawUrl.trim()
  if (!cleaned) return ''
  cleaned = cleaned.replace(/^ws:\/\//i, 'http://').replace(/^wss:\/\//i, 'https://')
  if (!/^https?:\/\//i.test(cleaned)) {
    const isLocalHost = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])(?::\d+)?(?:\/|$)/i.test(
      cleaned
    )
    cleaned = `${isLocalHost ? 'http' : 'https'}://${cleaned}`
  }
  try {
    const parsed = new URL(cleaned)
    let path = parsed.pathname.replace(/\/+$/, '')
    path = path.replace(/\/(?:create-room|turn-credentials|room|health)$/i, '')
    return `${parsed.origin}${path}`
  } catch {
    return cleaned.replace(/\/+$/, '')
  }
}

function getDefaultDevSignalingUrl(): string {
  const host = typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : '127.0.0.1'
  return `http://${host}:8787`
}

export const DEFAULT_CLOUDFLARE_SIGNALING_URL = normalizeSignalingUrl(
  import.meta.env.VITE_CLOUDFLARE_SIGNALING_URL ||
    (import.meta.env.DEV ? getDefaultDevSignalingUrl() : PLACEHOLDER_SIGNALING_URL)
)

export function getMobileMemoryLimitMb(): number {
  if (typeof window !== 'undefined') {
    const raw = localStorage.getItem(MEMORY_LIMIT_STORAGE_KEY)
    if (raw) {
      const parsed = Number(raw)
      if (Number.isFinite(parsed) && parsed >= MIN_MOBILE_MEMORY_LIMIT_MB && parsed <= MAX_MOBILE_MEMORY_LIMIT_MB) {
        return Math.round(parsed)
      }
    }
  }
  return DEFAULT_MOBILE_MEMORY_LIMIT_MB
}

export function setMobileMemoryLimitMb(mb: number): number {
  const clamped = Math.min(MAX_MOBILE_MEMORY_LIMIT_MB, Math.max(MIN_MOBILE_MEMORY_LIMIT_MB, Math.round(mb)))
  if (typeof window !== 'undefined') {
    localStorage.setItem(MEMORY_LIMIT_STORAGE_KEY, String(clamped))
  }
  return clamped
}

export function getMobileMemoryLimitBytes(): number {
  return getMobileMemoryLimitMb() * 1024 * 1024
}

export function getCloudflareSignalingUrl(): string {
  const browserHost = typeof window !== 'undefined' && window.location?.hostname ? window.location.hostname : ''
  const onNonLoopbackHost = Boolean(browserHost && !isLoopbackHost(`http://${browserHost}`))

  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && saved.trim()) {
      const normalized = normalizeSignalingUrl(saved)
      const savedIsStaleLoopback = onNonLoopbackHost && isLoopbackHost(normalized)
      if (
        normalized &&
        !savedIsStaleLoopback &&
        (normalized !== PLACEHOLDER_SIGNALING_URL ||
          DEFAULT_CLOUDFLARE_SIGNALING_URL === PLACEHOLDER_SIGNALING_URL)
      ) {
        return normalized
      }
    }
  }
  return DEFAULT_CLOUDFLARE_SIGNALING_URL
}

export function setCloudflareSignalingUrl(url: string): string {
  const normalized = normalizeSignalingUrl(url)
  if (typeof window !== 'undefined') {
    if (normalized) {
      localStorage.setItem(STORAGE_KEY, normalized)
    } else {
      localStorage.removeItem(STORAGE_KEY)
    }
  }
  return normalized || DEFAULT_CLOUDFLARE_SIGNALING_URL
}

export function getWebSocketSignalingUrl(httpUrl: string, roomId: string, token: string, expiresAt: number, keyCommitment: string): string {
  const base = normalizeSignalingUrl(httpUrl)
    .replace(/^http:\/\//i, 'ws://')
    .replace(/^https:\/\//i, 'wss://')
  const params = new URLSearchParams({ id: roomId, token, exp: String(expiresAt), commit: keyCommitment, role: 'viewer' })
  return `${base}/room?${params}`
}

export interface SignalingConfigValidation {
  valid: boolean
  url: string
  isLocalDev: boolean
  warning?: string
}

export function validateSignalingConfig(url = getCloudflareSignalingUrl()): SignalingConfigValidation {
  const isDev = Boolean(import.meta.env.DEV)
  const isLocal = isLoopbackHost(url)
  if (!url) {
    return {
      valid: false,
      url,
      isLocalDev: isDev,
      warning: 'Connection server URL is not configured.'
    }
  }
  if (!isDev && url === PLACEHOLDER_SIGNALING_URL) {
    return {
      valid: false,
      url,
      isLocalDev: false,
      warning: 'This deployment is still using the example signaling URL. Set VITE_CLOUDFLARE_SIGNALING_URL or update Advanced Network Settings.'
    }
  }
  if (!isDev && isLocal) {
    return {
      valid: false,
      url,
      isLocalDev: false,
      warning: 'Production viewer cannot use a localhost signaling server URL.'
    }
  }
  return { valid: true, url, isLocalDev: isDev || isLocal }
}

export async function fetchIceServersWithStatus(
  httpUrl: string,
  ticket: { roomId: string; token: string; expiresAt: number; keyCommitment: string; role: 'host' | 'viewer' }
): Promise<{ iceServers: RTCIceServer[]; turnActive: boolean }> {
  try {
    const cleanUrl = normalizeSignalingUrl(httpUrl)
    const params = new URLSearchParams({
      id: ticket.roomId,
      token: ticket.token,
      exp: String(ticket.expiresAt),
      commit: ticket.keyCommitment,
      role: ticket.role
    })
    const res = await fetch(`${cleanUrl}/turn-credentials?${params}`, {
      signal: AbortSignal.timeout(4000)
    })
    if (res.ok) {
      const data = (await res.json()) as { iceServers?: RTCIceServer[]; turnActive?: boolean }
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        return {
          iceServers: data.iceServers,
          turnActive: Boolean(data.turnActive)
        }
      }
    }
  } catch {
    // Fall back to public STUN servers
  }

  return {
    iceServers: [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' }
    ],
    turnActive: false
  }
}

export async function fetchIceServers(
  httpUrl: string,
  ticket: { roomId: string; token: string; expiresAt: number; keyCommitment: string; role: 'host' | 'viewer' }
): Promise<RTCIceServer[]> {
  const result = await fetchIceServersWithStatus(httpUrl, ticket)
  return result.iceServers
}
