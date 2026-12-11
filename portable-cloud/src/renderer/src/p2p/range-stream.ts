export type DesktopRangeFetcher = (offset: number, length: number, signal?: AbortSignal) => Promise<Blob>

export interface ActiveDesktopStream {
  streamId: string
  url: string
  cleanup: () => void
}

const STREAM_CHUNK_ALIGN = 512 * 1024
const MAX_CACHE_SEGMENTS = 8

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

/**
 * Opens an authenticated 127.0.0.1 HTTP 206 loopback stream proxy for Electron <video>/<audio>
 * with an aligned 512 KB LRU segment cache so overlapping media probes avoid duplicate P2P fetches.
 */
export async function openLoopbackRangeStream(params: {
  fileName: string
  mimeType: string
  totalSize: number
  fetchRange: DesktopRangeFetcher
}): Promise<ActiveDesktopStream | null> {
  if (
    params.totalSize <= 0 ||
    !window.p2pApi?.openStreamProxyUrl ||
    !window.p2pApi?.onStreamRangeRequest ||
    !window.p2pApi?.sendStreamRangeResponse
  ) {
    return null
  }

  const abortCtrl = new AbortController()
  const cache = new Map<string, ArrayBuffer>()
  const inflight = new Map<string, Promise<ArrayBuffer>>()
  let closed = false

  const readAlignedSlice = async (start: number, end: number): Promise<ArrayBuffer> => {
    const requestedLen = Math.max(1, end - start + 1)
    const fetchLen = Math.min(
      params.totalSize - start,
      Math.max(requestedLen, Math.min(STREAM_CHUNK_ALIGN, params.totalSize - start))
    )
    const cacheKey = `${start}:${fetchLen}`

    for (const [key, buf] of cache.entries()) {
      const cStart = Number(key.split(':')[0])
      const cEnd = cStart + buf.byteLength - 1
      if (start >= cStart && end <= cEnd) {
        return buf.slice(start - cStart, end - cStart + 1)
      }
    }

    let p = inflight.get(cacheKey)
    if (!p) {
      p = params
        .fetchRange(start, fetchLen, abortCtrl.signal)
        .then((blob) => blob.arrayBuffer())
        .then((buf) => {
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

  const { streamId, url } = await window.p2pApi.openStreamProxyUrl(
    params.mimeType,
    params.totalSize,
    params.fileName
  )

  const unsub = window.p2pApi.onStreamRangeRequest((req) => {
    if (closed || req.streamId !== streamId) return
    void readAlignedSlice(req.start, req.end)
      .then((buf) => {
        window.p2pApi.sendStreamRangeResponse?.(req.reqId, {
          dataBase64: uint8ToBase64(new Uint8Array(buf))
        })
      })
      .catch((err) => {
        window.p2pApi.sendStreamRangeResponse?.(req.reqId, {
          error: err instanceof Error ? err.message : 'Stream range failed'
        })
      })
  })

  return {
    streamId,
    url,
    cleanup: () => {
      if (closed) return
      closed = true
      abortCtrl.abort()
      unsub?.()
      cache.clear()
      inflight.clear()
      void window.p2pApi.closeStreamProxy?.(streamId)
    }
  }
}
