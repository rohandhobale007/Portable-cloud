/**
 * Cloudflare Signaling & P2P Configuration
 *
 * NOTE FOR USERS & DEVELOPERS:
 * This URL is used SOLELY FOR WEBRTC SIGNALING (handshake / peer discovery).
 * NO file data or drive contents are EVER sent to or stored in a database or Cloudflare storage!
 *
 * All files, photos, videos, and directories flow directly Peer-to-Peer (P2P)
 * between the host computer and viewer computers, encrypted with AES-256-GCM.
 *
 * You can configure your Cloudflare Worker URL or Cloudflare Tunnel link here,
 * in an environment variable (VITE_CLOUDFLARE_SIGNALING_URL),
 * or directly inside the app's Settings Page / Online Sharing Panel.
 */

const STORAGE_KEY = 'portable_cloud_cloudflare_signaling_url'
const VIEWER_URL_STORAGE_KEY = 'portable_cloud_public_viewer_url'
const PLACEHOLDER_SIGNALING_URL = 'https://relay-signal.workers.dev'

function isLoopbackHost(urlStr: string): boolean {
  try {
    const parsed = new URL(urlStr)
    return /^(localhost|127\.0\.0\.1|\[::1\])$/i.test(parsed.hostname)
  } catch {
    return false
  }
}

export function isPrivateOrLoopbackUrl(urlStr: string): boolean {
  try {
    const host = new URL(urlStr).hostname
    return /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])$/i.test(
      host
    )
  } catch {
    return false
  }
}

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

// Default fallback Cloudflare Worker URL (uses local Wrangler dev endpoint in dev mode)
export const DEFAULT_CLOUDFLARE_SIGNALING_URL = normalizeSignalingUrl(
  import.meta.env.VITE_CLOUDFLARE_SIGNALING_URL ||
    (import.meta.env.DEV ? 'http://127.0.0.1:8787' : PLACEHOLDER_SIGNALING_URL)
)

/**
 * Returns the currently configured Cloudflare Worker or Tunnel URL.
 */
export function getCloudflareSignalingUrl(): string {
  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved && saved.trim()) {
      const normalized = normalizeSignalingUrl(saved)
      if (
        normalized &&
        (normalized !== PLACEHOLDER_SIGNALING_URL ||
          DEFAULT_CLOUDFLARE_SIGNALING_URL === PLACEHOLDER_SIGNALING_URL)
      ) {
        return normalized
      }
    }
  }
  return DEFAULT_CLOUDFLARE_SIGNALING_URL
}

/**
 * Saves a custom Cloudflare Worker or Tunnel URL entered by the user.
 */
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

/**
 * Converts an HTTP/HTTPS Cloudflare Worker URL into a WebSocket URL (ws:// or wss://).
 */
export function getWebSocketSignalingUrl(
  httpUrl: string,
  roomId: string,
  token: string,
  expiresAt: number,
  keyCommitment: string,
  role: 'host' | 'viewer',
  neverExpire = false
): string {
  const cleanHttp = normalizeSignalingUrl(httpUrl)
  const base = cleanHttp.replace(/^http:\/\//i, 'ws://').replace(/^https:\/\//i, 'wss://')
  const params = new URLSearchParams({ id: roomId, token, exp: String(expiresAt), commit: keyCommitment, role })
  if (neverExpire) {
    params.set('neverExpire', '1')
  }
  return `${base}/room?${params}`
}

/**
 * Fetches ICE servers (STUN/TURN) from the Cloudflare Worker.
 */
export interface RoomTicket {
  roomId: string
  token: string
  expiresAt: number
  keyCommitment: string
  role: 'host' | 'viewer'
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
      warning: 'Signaling server URL is not configured.'
    }
  }
  if (!isDev && url === PLACEHOLDER_SIGNALING_URL) {
    return {
      valid: false,
      url,
      isLocalDev: false,
      warning: 'Production signaling server URL is still using the example placeholder. Configure VITE_CLOUDFLARE_SIGNALING_URL or update Network Settings.'
    }
  }
  if (!isDev && isLocal) {
    return {
      valid: false,
      url,
      isLocalDev: false,
      warning: 'Production desktop build is pointing to localhost signaling, which cannot accept remote viewers over the internet.'
    }
  }
  return { valid: true, url, isLocalDev: isDev || isLocal }
}

export function getDefaultPublicViewerUrl(lanIp?: string, signalingUrl?: string): string {
  const configured = import.meta.env.VITE_PUBLIC_VIEWER_URL
  if (configured && String(configured).trim()) {
    const cleaned = String(configured).trim().replace(/\/+$/, '')
    if (!import.meta.env.DEV || !isLoopbackHost(cleaned)) {
      return cleaned
    }
  }
  const hasPublicSignaling = Boolean(
    signalingUrl &&
      !isPrivateOrLoopbackUrl(signalingUrl) &&
      normalizeSignalingUrl(signalingUrl) !== PLACEHOLDER_SIGNALING_URL
  )
  if (hasPublicSignaling) {
    return 'https://portable-cloud.pages.dev'
  }
  const usingLocalSignaling = Boolean(signalingUrl && isLoopbackHost(signalingUrl))
  if (import.meta.env.DEV || usingLocalSignaling) {
    if (lanIp && !isLoopbackHost(`http://${lanIp}`)) {
      return `http://${lanIp}:5174`
    }
    return 'http://localhost:5174'
  }
  return 'https://portable-cloud.pages.dev'
}

export function validateCrossNetworkReadiness(
  signalingUrl: string,
  viewerUrl: string,
  turnActive: boolean
): { ready: boolean; warnings: string[] } {
  const warnings: string[] = []
  const sigCheck = validateSignalingConfig(signalingUrl)
  if (!sigCheck.valid && sigCheck.warning) {
    warnings.push(sigCheck.warning)
  } else if (isPrivateOrLoopbackUrl(signalingUrl)) {
    warnings.push('Signaling server uses a local/LAN address; viewers on 4G/5G or remote Wi-Fi cannot reach it.')
  }
  if (isPrivateOrLoopbackUrl(viewerUrl)) {
    warnings.push('Public viewer URL uses a local/LAN address; QR links will only work on the same Wi-Fi.')
  }
  if (!turnActive) {
    warnings.push('TURN relay is optional and not configured; direct P2P via free STUN is active, though strict symmetric NATs or 5G carriers may block direct connections.')
  }
  return { ready: warnings.length === 0, warnings }
}

export function getPublicViewerUrl(lanIp?: string, signalingUrl?: string): string {
  if (typeof window !== 'undefined') {
    const saved = localStorage.getItem(VIEWER_URL_STORAGE_KEY)
    if (saved && saved.trim()) {
      const cleaned = saved.trim().replace(/\/+$/, '')
      const usingLocalSignaling = Boolean(signalingUrl && isLoopbackHost(signalingUrl))
      // Upgrade stale saved localhost/5173 URLs automatically when using local signaling + LAN IP
      if ((import.meta.env.DEV || usingLocalSignaling) && isLoopbackHost(cleaned) && lanIp) {
        return `http://${lanIp}:5174`
      }
      return cleaned
    }
  }
  return getDefaultPublicViewerUrl(lanIp, signalingUrl)
}

export function setPublicViewerUrl(url: string, lanIp?: string): string {
  const cleaned = url.trim().replace(/\/+$/, '')
  if (typeof window !== 'undefined') {
    if (cleaned) {
      localStorage.setItem(VIEWER_URL_STORAGE_KEY, cleaned)
    } else {
      localStorage.removeItem(VIEWER_URL_STORAGE_KEY)
    }
  }
  return cleaned || getDefaultPublicViewerUrl(lanIp)
}

export function buildSharingUrl(params: {
  shortCode?: string | null
  roomCode?: string | null
  viewerBaseUrl?: string
  lanIp?: string
}): { url: string | null; isLoopbackWarning: boolean } {
  const credential = (params.shortCode || params.roomCode || '').trim()
  if (!credential) {
    return { url: null, isLoopbackWarning: false }
  }
  const base = (params.viewerBaseUrl || getPublicViewerUrl(params.lanIp)).replace(/\/+$/, '')
  return {
    url: `${base}/#code=${encodeURIComponent(credential)}`,
    isLoopbackWarning: isLoopbackHost(base)
  }
}

export function buildShortCodeShareUrl(shortCode: string, viewerBaseUrl = getPublicViewerUrl()): string {
  return buildSharingUrl({ shortCode, viewerBaseUrl }).url || `${viewerBaseUrl.replace(/\/+$/, '')}/#code=${encodeURIComponent(shortCode)}`
}

export async function fetchIceServersWithStatus(
  httpUrl: string,
  ticket: RoomTicket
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
    const res = await fetch(`${cleanUrl}/turn-credentials?${params}`, { signal: AbortSignal.timeout(4000) })
    if (res.ok) {
      const data = await res.json()
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        return {
          iceServers: data.iceServers,
          turnActive: Boolean(data.turnActive)
        }
      }
    }
  } catch {
    // Fall back to public STUN
  }

  return {
    iceServers: [
      { urls: 'stun:stun.cloudflare.com:3478' },
      { urls: 'stun:stun.l.google.com:19302' }
    ],
    turnActive: false
  }
}

export async function fetchIceServers(httpUrl: string, ticket: RoomTicket): Promise<RTCIceServer[]> {
  const result = await fetchIceServersWithStatus(httpUrl, ticket)
  return result.iceServers
}

