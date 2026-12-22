import { BrowseProtocol as Host } from '../src/renderer/src/p2p/browse-protocol'
import { PeerManager as HostPeers } from '../src/renderer/src/p2p/peers'
import { generateCryptoKey } from '../src/renderer/src/p2p/crypto'
import { BrowseProtocol as Viewer } from '../../mobile-view/src/p2p/browse-protocol'
import { PeerManager as ViewerPeers } from '../../mobile-view/src/p2p/peers'
import { sha256HexSync, hexToBytes } from '../../mobile-view/src/p2p/x25519'

export async function exercise(root) {
  const check = (ok, why) => { if (!ok) throw new Error(why) }
  const expectedBytes = 100 * 1024 * 1024
  const room = 'local-acceptance'
  const code = 'PC-TEST-ONLY'
  const { key, rawKeyHex } = await generateCryptoKey()
  const commitment = sha256HexSync(hexToBytes(rawKeyHex))
  let host, viewer, viewerPeers
  let resolveReady
  const ready = new Promise(resolve => { resolveReady = resolve })
  // Pass ICE/SDP only in memory. File traffic uses Chromium's real data channel.
  const hostPeers = new HostPeers({ send: msg => viewerPeers.handleSignal({ ...msg, from: 'host' }) }, [], {
    onDataChannelReady: id => host.initiatePeerAuth(id),
    onDataChannelClose: id => host.cancelPeerTransfers(id),
    onBinaryChunk: (id, bytes) => host.handleBinaryChunk(id, bytes),
    onControlMessage: (id, text) => host.handleControlMessage(id, text)
  })
  viewerPeers = new ViewerPeers({ send: msg => hostPeers.handleSignal({ ...msg, from: 'viewer' }) }, [], {
    onDataChannelReady: resolveReady,
    onDataChannelClose: id => viewer.cancelPeerTransfers(id),
    onBinaryChunk: (id, bytes) => viewer.handleBinaryChunk(id, bytes),
    onControlMessage: (id, text) => viewer.handleControlMessage(id, text)
  })
  host = new Host(hostPeers, key, null, new Map([['fixture', root]]), 'host', room, rawKeyHex, code)
  viewer = new Viewer(viewerPeers, null, room, code, undefined, commitment)
  let action = 'reject'
  let requests = 0
  try {
    await hostPeers.initiateConnection('viewer')
    await ready
    const list = await viewer.listDirectory('host', 'fixture', '/Reports')
    check(list.some(item => item.name === 'fixture-notes.txt'), 'Directory listing missing expected file')
    const path = '/payload.bin'
    host.setAllowDownloads(false)
    let denied = false
    try { await viewer.getFileBlob('host', 'fixture', path) } catch (e) { denied = /disabled/i.test(e.message) }
    check(denied, 'Preview Only must deny a full download')
    const ranges = await Promise.all([127, 85000000].map(offset => viewer.getFileRange('host', 'fixture', path, offset, 65536)))
    check(ranges.every(blob => blob.size === 65536), 'Range length mismatch')
    host.setAllowDownloads(true)
    host.onFileRequests(current => {
      for (const request of current) {
        requests++
        queueMicrotask(() => host.decideRequest(request.peerId, request.reqId, action === 'approve'))
      }
    })
    denied = false
    try { await viewer.getFileBlob('host', 'fixture', path) } catch (e) { denied = /declined/i.test(e.message) }
    check(denied && requests === 1, 'Host rejection was lost')
    action = 'approve'
    let bytes = 0, committed = false
    const sink = {
      mode: 'opfs',
      configure: async size => check(size === expectedBytes, 'File metadata size mismatch'),
      write: async chunk => { bytes += chunk.byteLength },
      commit: async () => { committed = true },
      abort: async () => {}
    }
    await viewer.downloadFile('host', 'fixture', path, 'payload.bin', sink)
    check(committed && bytes === expectedBytes && requests === 2, 'Approved transfer did not finish')
    const controller = new AbortController()
    let cancelled = false
    try {
      await viewer.downloadFile('host', 'fixture', path, 'payload.bin', sink, () => controller.abort(), controller.signal)
    } catch (e) { cancelled = /cancel/i.test(e.message) }
    check(cancelled, 'Transfer cancellation was lost')
    return { bytes, requests, connection: (await hostPeers.getConnectionDiagnostics('viewer')).connectionType }
  } finally {
    viewer.cancelAll()
    host.cancelAll()
    viewerPeers.closeAll()
    hostPeers.closeAll()
  }
}
