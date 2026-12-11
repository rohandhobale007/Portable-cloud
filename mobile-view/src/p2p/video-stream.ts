export type RangeFetcher = (offset: number, length: number, signal?: AbortSignal) => Promise<Blob>

export interface ActiveP2PStream {
  url: string
  mode: 'service-worker'
  cleanup: () => void
}

const STREAM_CHUNK_ALIGN = 512 * 1024
const MAX_CACHE_SEGMENTS = 8

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null

export function supportsServiceWorkerStreaming(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    typeof MessageChannel !== 'undefined'
  )
}

async function waitForController(reg: ServiceWorkerRegistration): Promise<ServiceWorker | null> {
  if (navigator.serviceWorker.controller) {
    return navigator.serviceWorker.controller
  }
  const active = reg.active || reg.waiting || reg.installing
  if (!active) return null
  if (active.state !== 'activated') {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 4000)
      const onState = (): void => {
        if (active.state === 'activated' || active.state === 'redundant') {
          window.clearTimeout(timer)
          active.removeEventListener('statechange', onState)
          resolve()
        }
      }
      active.addEventListener('statechange', onState)
    })
  }
  try {
    active.postMessage({ t: 'claim' })
  } catch {
    // ignore
  }
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((resolve) => {
      const timer = window.setTimeout(resolve, 2500)
      const onCtrl = (): void => {
        window.clearTimeout(timer)
        navigator.serviceWorker.removeEventListener('controllerchange', onCtrl)
        resolve()
      }
      navigator.serviceWorker.addEventListener('controllerchange', onCtrl)
    })
  }
  return navigator.serviceWorker.controller || reg.active || null
}

async function verifyStreamInterception(): Promise<boolean> {
  try {
    const res = await fetch('/__p2p_stream__/__ping__', { cache: 'no-store' })
    if (!res.ok) return false
    const ct = res.headers.get('content-type') || ''
    if (!ct.includes('application/json')) return false
    const data = (await res.json()) as { sw?: boolean }
    return Boolean(data?.sw)
  } catch {
    return false
  }
}

export async function ensureStreamWorker(): Promise<ServiceWorker | null> {
  if (!supportsServiceWorkerStreaming()) return null
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/stream-sw.js', { scope: '/' })
      .catch(() => null)
  }
  const reg = await swRegistrationPromise
  if (!reg) return null

  const readyReg = await navigator.serviceWorker.ready.catch(() => reg)
  const worker = await waitForController(readyReg)
  if (!worker) return null
  const intercepts = await verifyStreamInterception()
  return intercepts ? worker : null
}

/**
 * Registers a progressive HTTP 206 virtual URL backed by encrypted P2P byte-range requests.
 * Returns null if the browser lacks a secure-context Service Worker (e.g. plain HTTP LAN IP).
 */
export async function createProgressiveStreamUrl(params: {
  fileName: string
  mimeType: string
  totalSize: number
  fetchRange: RangeFetcher
  onActivity?: (bytes: number) => void
  onError?: (err: Error) => void
}): Promise<ActiveP2PStream | null> {
  if (params.totalSize <= 0) return null
  const worker = await ensureStreamWorker()
  if (!worker) return null

  const streamId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`
  const channel = new MessageChannel()
  const controller = new AbortController()
  const cache = new Map<string, ArrayBuffer>()
  const inflight = new Map<string, Promise<ArrayBuffer>>()

  const readBoundedSlice = async (start: number, end: number): Promise<ArrayBuffer> => {
    const requestedLen = end - start + 1
    // Align forward reads to at least 512 KB (up to 1.5 MB) to minimize tiny probe roundtrips
    const fetchLen = Math.min(
      params.totalSize - start,
      Math.max(requestedLen, Math.min(STREAM_CHUNK_ALIGN, params.totalSize - start))
    )
    const cacheKey = `${start}:${fetchLen}`

    // Serve exact or enclosing cached segment if already fetched
    for (const [key, buf] of cache.entries()) {
      const [cStartStr] = key.split(':')
      const cStart = Number(cStartStr)
      const cEnd = cStart + buf.byteLength - 1
      if (start >= cStart && end <= cEnd) {
        return buf.slice(start - cStart, end - cStart + 1)
      }
    }

    let p = inflight.get(cacheKey)
    if (!p) {
      p = params
        .fetchRange(start, fetchLen, controller.signal)
        .then((blob) => blob.arrayBuffer())
        .then((buf) => {
          params.onActivity?.(buf.byteLength)
          while (cache.size >= MAX_CACHE_SEGMENTS) {
            const oldest = cache.keys().next().value
            if (!oldest) break
            cache.delete(oldest)
          }
          cache.set(cacheKey, buf)
          return buf
        })
        .finally(() => {
          inflight.delete(cacheKey)
        })
      inflight.set(cacheKey, p)
    }

    const full = await p
    return full.slice(0, Math.min(requestedLen, full.byteLength))
  }

  channel.port1.onmessage = (event) => {
    const msg = event.data
    if (!msg || msg.t !== 'range' || typeof msg.reqId !== 'number') return
    void readBoundedSlice(msg.start, msg.end)
      .then((sliceBuf) => {
        channel.port1.postMessage({ reqId: msg.reqId, buffer: sliceBuf }, [sliceBuf])
      })
      .catch((err) => {
        const error = err instanceof Error ? err : new Error('Range fetch failed')
        if (!controller.signal.aborted) {
          params.onError?.(error)
        }
        channel.port1.postMessage({ reqId: msg.reqId, error: error.message })
      })
  }

  await new Promise<void>((resolveAck) => {
    const ackChannel = new MessageChannel()
    const timer = window.setTimeout(() => resolveAck(), 1500)
    ackChannel.port1.onmessage = () => {
      window.clearTimeout(timer)
      resolveAck()
    }
    worker.postMessage(
      {
        t: 'register-stream',
        streamId,
        totalSize: params.totalSize,
        mimeType: params.mimeType,
        port: channel.port2
      },
      [channel.port2, ackChannel.port2]
    )
  })

  const safeName = encodeURIComponent(params.fileName || 'video.mp4')
  return {
    url: `/__p2p_stream__/${streamId}/${safeName}`,
    mode: 'service-worker',
    cleanup: () => {
      controller.abort()
      cache.clear()
      inflight.clear()
      try {
        channel.port1.close()
      } catch {
        // ignore
      }
      worker.postMessage({ t: 'unregister-stream', streamId })
    }
  }
}
