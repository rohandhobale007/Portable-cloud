// Service Worker HTTP 206 byte-range proxy for Portable Cloud P2P media streaming.
// Keeps encrypted media off Cloudflare — bytes are requested directly from the active page's WebRTC DataChannel.

const streams = new Map()
const pendingRanges = new Map()
let nextReqId = 1

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener('message', (event) => {
  const data = event.data
  if (!data || typeof data.t !== 'string') return

  if (data.t === 'claim') {
    event.waitUntil(self.clients.claim())
    return
  }

  if (data.t === 'register-stream' && data.streamId && data.port) {
    const port = data.port
    const entry = {
      port,
      totalSize: Number(data.totalSize) || 0,
      mimeType: data.mimeType || 'video/mp4'
    }
    port.onmessage = (portEvent) => {
      const msg = portEvent.data
      if (!msg || typeof msg.reqId !== 'number') return
      const pending = pendingRanges.get(msg.reqId)
      if (!pending) return
      clearTimeout(pending.timer)
      pendingRanges.delete(msg.reqId)
      if (msg.error || !msg.buffer) {
        pending.reject(new Error(msg.error || 'Stream range failed'))
      } else {
        pending.resolve(msg.buffer)
      }
    }
    streams.set(data.streamId, entry)
    if (event.ports && event.ports[0]) {
      event.ports[0].postMessage({ ok: true })
    }
  } else if (data.t === 'unregister-stream' && data.streamId) {
    const existing = streams.get(data.streamId)
    if (existing) {
      try {
        existing.port.close()
      } catch {
        // ignore
      }
      streams.delete(data.streamId)
    }
  }
})

function requestRangeFromPage(entry, start, end) {
  return new Promise((resolve, reject) => {
    const reqId = nextReqId++
    const timer = setTimeout(() => {
      pendingRanges.delete(reqId)
      reject(new Error('P2P media range request timed out'))
    }, 25000)
    pendingRanges.set(reqId, { resolve, reject, timer })
    try {
      entry.port.postMessage({ t: 'range', reqId, start, end })
    } catch (err) {
      clearTimeout(timer)
      pendingRanges.delete(reqId)
      reject(err instanceof Error ? err : new Error('Stream channel closed'))
    }
  })
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (!url.pathname.startsWith('/__p2p_stream__/')) return

  if (url.pathname === '/__p2p_stream__/__ping__') {
    event.respondWith(
      new Response(JSON.stringify({ ok: true, sw: true }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store'
        }
      })
    )
    return
  }

  const parts = url.pathname.split('/').filter(Boolean)
  const streamId = parts[1]
  const entry = streamId ? streams.get(streamId) : null

  if (!entry || entry.totalSize <= 0) {
    event.respondWith(new Response('Stream unavailable', { status: 404 }))
    return
  }

  const total = entry.totalSize
  const rangeHeader = event.request.headers.get('Range')
  let start = 0
  let end = Math.min(total - 1, 2 * 1024 * 1024 - 1)

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim())
    if (!match) {
      event.respondWith(new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } }))
      return
    }
    if (match[1]) {
      start = Math.min(total - 1, Number(match[1]))
      const reqEnd = match[2] ? Math.min(total - 1, Number(match[2])) : Math.min(total - 1, start + 1024 * 1024 - 1)
      end = Math.min(reqEnd, Math.min(total - 1, start + 2 * 1024 * 1024 - 1))
    } else if (match[2]) {
      const suffix = Math.min(total, Number(match[2]))
      start = Math.max(0, total - suffix)
      end = total - 1
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start < 0) {
      event.respondWith(new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } }))
      return
    }
  }

  if (event.request.method === 'HEAD') {
    const len = rangeHeader ? end - start + 1 : total
    event.respondWith(
      new Response(null, {
        status: rangeHeader ? 206 : 200,
        headers: {
          'Content-Type': entry.mimeType,
          'Accept-Ranges': 'bytes',
          ...(rangeHeader ? { 'Content-Range': `bytes ${start}-${end}/${total}` } : {}),
          'Content-Length': String(len),
          'Cache-Control': 'no-store'
        }
      })
    )
    return
  }

  if (!rangeHeader) {
    let cursor = 0
    let aborted = false
    const stream = new ReadableStream({
      async pull(controller) {
        if (aborted || cursor >= total) {
          controller.close()
          return
        }
        try {
          const sliceEnd = Math.min(total - 1, cursor + 512 * 1024 - 1)
          const buf = await requestRangeFromPage(entry, cursor, sliceEnd)
          if (aborted || !buf || buf.byteLength === 0) {
            controller.close()
            return
          }
          controller.enqueue(new Uint8Array(buf))
          cursor += buf.byteLength
          if (cursor >= total) controller.close()
        } catch (err) {
          controller.error(err)
        }
      },
      cancel() {
        aborted = true
      }
    })
    event.respondWith(
      new Response(stream, {
        status: 200,
        headers: {
          'Content-Type': entry.mimeType,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(total),
          'Cache-Control': 'no-store'
        }
      })
    )
    return
  }

  event.respondWith(
    requestRangeFromPage(entry, start, end)
      .then((buffer) => {
        const len = buffer.byteLength
        const actualEnd = start + len - 1
        return new Response(buffer, {
          status: 206,
          headers: {
            'Content-Type': entry.mimeType,
            'Accept-Ranges': 'bytes',
            'Content-Range': `bytes ${start}-${actualEnd}/${total}`,
            'Content-Length': String(len),
            'Cache-Control': 'no-store'
          }
        })
      })
      .catch(() => new Response('Failed to stream range over P2P', { status: 502 }))
  )
})
