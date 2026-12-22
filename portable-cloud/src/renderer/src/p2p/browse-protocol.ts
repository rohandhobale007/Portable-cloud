import {
  BrowseControlFrame,
  BrowseLsResponse,
  BrowseFileMetaResponse,
  BrowseFileStartResponse,
  BrowseFileEndResponse,
  BrowseVideoProbeResponse,
  BrowseVideoThumbResponse,
  BrowseVideoPreviewResponse,
  BrowsePhotoThumbResponse,
  PublicHostDevice
} from './types'
import { FileItem } from '../data/FileItem'
import { PeerManager } from './peers'
import {
  encryptChunk,
  decryptChunk,
  generateNoncePrefix,
  encryptAuthProof,
  decryptAuthProof,
  generateEcdhKeyPair,
  exportPublicKeyJwk,
  deriveKeyWrapKey,
  wrapRoomKeyHex,
  wrapRoomKeyHexWithBytes,
  unwrapRoomKeyHex,
  importKeyFromHex,
  IncrementalSha256
} from './crypto'
import {
  generateX25519KeyPair,
  deriveX25519WrapKeyBytes,
  hexToBytes,
  sha256HexSync
} from './x25519'

export interface HostActivityEvent {
  type: 'peer-authed' | 'bytes-sent' | 'transfer-start' | 'transfer-end'
  peerId: string
  fileName?: string
  bytes?: number
}

const CHUNK_SIZE = 16384
const TRANSFER_TIMEOUT_MS = 30000
const LS_TIMEOUT_MS = 20000
const MAX_LS_REASSEMBLED_CHARS = 24 * 1024 * 1024
const MAX_LS_PARTS = 4096

interface PendingRequest<T> {
  resolve: (value: T) => void
  reject: (reason?: any) => void
  timeout: number
  peerId: string
  path?: string
  startedAt?: number
}

interface PartialLsResponse {
  peerId: string
  total: number
  parts: string[]
  totalChars: number
}

function logBrowseEvent(
  level: 'info' | 'warn' | 'error',
  event: string,
  details: Record<string, string | number | boolean | undefined>
): void {
  const payload = { ts: new Date().toISOString(), side: 'desktop', event, ...details }
  if (level === 'error') console.error('[BrowseProtocol]', payload)
  else if (level === 'warn') console.warn('[BrowseProtocol]', payload)
  else console.info('[BrowseProtocol]', payload)
}

interface PendingAuthChallenge {
  nonce: string
  expiresAt: number
}

interface ActiveHostTransfer {
  peerId: string
  deviceId: string
  cancelled: boolean
}

interface ActiveIncomingFile {
  reqId: number
  size: number
  totalChunks: number
  chunkSize: number
  noncePrefix: Uint8Array
  receivedChunks: Uint8Array[]
  resolveBlob?: (blob: Blob) => void | Promise<void>
  reject?: (err: any) => void
  onProgress?: (progress0to1: number, receivedBytes: number) => void
  transferId?: string
  sha256?: string
  isSavingToDisk?: boolean
  receivedBytes: number
  nextSeq: number
  started: boolean
  fileEnded: boolean
  settled: boolean
  hasher: IncrementalSha256
  controlChain: Promise<void>
  peerId: string
  timeout: number
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunkLen = 4096
  for (let i = 0; i < bytes.length; i += chunkLen) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkLen))
  }
  return btoa(binary)
}

function toVirtualPath(rootPath: string, fullPath: string): string {
  const normRoot = rootPath.replace(/\\/g, '/').replace(/\/+$/, '')
  const normFull = fullPath.replace(/\\/g, '/')
  let rel = normFull
  if (!normRoot) {
    rel = normFull
  } else if (normFull.toLowerCase() === normRoot.toLowerCase()) {
    rel = '/'
  } else if (normFull.toLowerCase().startsWith(`${normRoot.toLowerCase()}/`)) {
    rel = normFull.slice(normRoot.length)
  }
  if (!rel.startsWith('/')) rel = `/${rel}`
  return rel === '' ? '/' : rel
}

export interface FileRequest {
  peerId: string
  reqId: number
  path: string
}

export class BrowseProtocol {
  private nextReqId = 1
  private pendingLs = new Map<number, PendingRequest<FileItem[]>>()
  private partialLs = new Map<number, PartialLsResponse>()
  private pendingMeta = new Map<number, PendingRequest<BrowseFileMetaResponse>>()
  private pendingVideoProbe = new Map<number, PendingRequest<BrowseVideoProbeResponse>>()
  private pendingVideoThumb = new Map<number, PendingRequest<BrowseVideoThumbResponse>>()
  private pendingVideoPreview = new Map<number, PendingRequest<BrowseVideoPreviewResponse>>()
  private pendingPhotoThumb = new Map<number, PendingRequest<BrowsePhotoThumbResponse>>()
  private activeIncoming = new Map<number, ActiveIncomingFile>()
  private activeHostTransfers = new Map<string, ActiveHostTransfer>()

  private authenticatedPeers = new Set<string>()
  private pendingChallenges = new Map<string, PendingAuthChallenge>()
  private viewerAuthStatus = new Map<string, 'pending' | 'ok' | 'error'>()
  private viewerAuthWaiters = new Map<
    string,
    Array<{ resolve: () => void; reject: (err: Error) => void; timer: number }>
  >()

  private allowedDriveId: string | null = null
  private sharedDriveRoots: Map<string, string>
  private hostDevices: PublicHostDevice[] = []
  private role: 'host' | 'viewer'
  private roomId: string
  private rawKeyHex: string | null = null
  private shortCode: string | null = null
  private scopedFile: { deviceId: string; virtualPath: string } | null = null
  private requestListener?: (requests: FileRequest[]) => void
  private pendingRequests = new Map<string, { request: FileRequest; deviceId: string; finish: (accept: boolean) => void }>()
  private allowDownloads = true
  private onActivity: ((event: HostActivityEvent) => void) | null = null
  private onDriveRemoved: ((deviceId: string, deviceName: string, reason?: string) => void) | null = null
  private keyCommitment?: string
  private pendingViewerKeyExchange = new Map<
    string,
    { x25519PrivateKey: Uint8Array; challenge: { nonce: string; roomId: string; peerId: string } }
  >()

  constructor(
    private peerManager: PeerManager,
    private key: CryptoKey | null,
    allowedDriveId: string | null = null,
    sharedDriveRoots: Map<string, string> = new Map(),
    role: 'host' | 'viewer' = 'viewer',
    roomId = '',
    rawKeyHex: string | null = null,
    shortCode: string | null = null,
    keyCommitment = ''
  ) {
    this.allowedDriveId = allowedDriveId
    this.sharedDriveRoots = sharedDriveRoots
    this.role = role
    this.roomId = roomId
    this.rawKeyHex = rawKeyHex
    this.shortCode = shortCode
    this.keyCommitment = keyCommitment ? keyCommitment.toLowerCase() : undefined
  }

  public updateKey(key: CryptoKey): void {
    this.key = key
  }

  public setShortCodeCredentials(shortCode: string | null, rawKeyHex: string | null): void {
    this.shortCode = shortCode
    this.rawKeyHex = rawKeyHex
  }

  public setScopedFile(scope: { deviceId: string; virtualPath: string } | null): void {
    this.scopedFile = scope
  }

  public onFileRequests(listener: (requests: FileRequest[]) => void): void {
    this.requestListener = listener
  }

  public decideRequest(peerId: string, reqId: number, accept: boolean): void {
    const entry = this.pendingRequests.get(peerId)
    if (entry?.request.reqId === reqId) entry.finish(accept)
  }

  private requestApproval(request: FileRequest, deviceId: string): Promise<boolean> {
    if (this.pendingRequests.has(request.peerId)) return Promise.resolve(false)
    const publish = (): void => this.requestListener?.(Array.from(this.pendingRequests.values(), item => item.request))
    return new Promise(resolve => {
      const finish = (accept: boolean): void => {
        window.clearTimeout(timer)
        this.pendingRequests.delete(request.peerId)
        publish()
        resolve(accept)
      }
      const timer = window.setTimeout(() => finish(false), 24000)
      this.pendingRequests.set(request.peerId, { request, deviceId, finish })
      publish()
    })
  }

  public setAllowDownloads(allow: boolean): void {
    this.allowDownloads = allow
    if (!allow) for (const entry of this.pendingRequests.values()) entry.finish(false)
  }

  public setActivityCallback(cb: ((event: HostActivityEvent) => void) | null): void {
    this.onActivity = cb
  }

  public setOnDriveRemovedCallback(
    cb: ((deviceId: string, deviceName: string, reason?: string) => void) | null
  ): void {
    this.onDriveRemoved = cb
  }

  public setAllowedDriveId(driveId: string | null): void {
    this.allowedDriveId = driveId
  }

  public setHostDevices(devices: PublicHostDevice[]): void {
    this.hostDevices = devices
  }

  public cancelDriveTransfers(deviceId: string): void {
    for (const entry of this.pendingRequests.values()) if (entry.deviceId === deviceId) entry.finish(false)
    for (const transfer of this.activeHostTransfers.values()) {
      if (transfer.deviceId === deviceId) {
        transfer.cancelled = true
      }
    }
  }

  public async updateSharedDrives(
    roots: Map<string, string>,
    devices: PublicHostDevice[],
    removedDevices: Array<{ id: string; name: string; reason?: string }> = []
  ): Promise<void> {
    this.sharedDriveRoots = new Map(roots)
    this.hostDevices = devices

    for (const removed of removedDevices) {
      this.cancelDriveTransfers(removed.id)
    }

    for (const peerId of this.authenticatedPeers) {
      const channel = this.peerManager.getChannel(peerId)
      if (!channel || channel.readyState !== 'open') continue
      for (const removed of removedDevices) {
        const msg: BrowseControlFrame = {
          t: 'drive-removed',
          deviceId: removed.id,
          deviceName: removed.name,
          reason: removed.reason
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(msg)).catch(() => {})
      }
      const infoMsg: BrowseControlFrame = { t: 'host-info', devices: this.hostDevices }
      await this.peerManager.sendWithBackpressure(channel, JSON.stringify(infoMsg)).catch(() => {})
    }
  }

  public async initiatePeerAuth(peerId: string): Promise<void> {
    if (this.role !== 'host') return
    const channel = this.peerManager.getChannel(peerId)
    if (!channel || channel.readyState !== 'open') return

    const nonceBytes = window.crypto.getRandomValues(new Uint8Array(32))
    const nonce = Array.from(nonceBytes, (b) => b.toString(16).padStart(2, '0')).join('')
    this.pendingChallenges.set(peerId, { nonce, expiresAt: Date.now() + 15000 })
    this.authenticatedPeers.delete(peerId)

    const challenge: BrowseControlFrame = {
      t: 'auth-challenge',
      nonce,
      roomId: this.roomId,
      peerId
    }
    await this.peerManager.sendWithBackpressure(channel, JSON.stringify(challenge))
  }

  private ensurePeerAuthenticated(peerId: string): Promise<void> {
    if (this.role === 'host') return Promise.resolve()
    const status = this.viewerAuthStatus.get(peerId)
    if (status === 'ok') return Promise.resolve()
    if (status === 'error') return Promise.reject(new Error('Room key authentication failed'))

    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        const list = this.viewerAuthWaiters.get(peerId) || []
        this.viewerAuthWaiters.set(
          peerId,
          list.filter((w) => w.resolve !== resolve)
        )
        reject(new Error('Room key verification timed out'))
      }, 12000)

      const waiters = this.viewerAuthWaiters.get(peerId) || []
      waiters.push({ resolve, reject, timer })
      this.viewerAuthWaiters.set(peerId, waiters)
    })
  }

  private resolveAuthWaiters(peerId: string, err?: Error): void {
    const waiters = this.viewerAuthWaiters.get(peerId)
    if (!waiters) return
    this.viewerAuthWaiters.delete(peerId)
    for (const waiter of waiters) {
      window.clearTimeout(waiter.timer)
      if (err) waiter.reject(err)
      else waiter.resolve()
    }
  }

  /**
   * Handle incoming control frame (JSON string from data channel).
   */
  public async handleControlMessage(peerId: string, jsonString: string): Promise<void> {
    if (typeof jsonString !== 'string' || jsonString.length > 8 * 1024 * 1024) return
    let frame: BrowseControlFrame
    try {
      frame = JSON.parse(jsonString) as BrowseControlFrame
    } catch {
      return
    }
    if (!frame || typeof frame !== 'object' || typeof frame.t !== 'string') return

    const channel = this.peerManager.getChannel(peerId)
    if (!channel) return

    // --- AUTH HANDSHAKE ---
    if (frame.t === 'auth-challenge' && this.role === 'viewer') {
      try {
        if (
          typeof frame.nonce !== 'string' ||
          !/^[0-9a-f]{64}$/i.test(frame.nonce) ||
          typeof frame.roomId !== 'string' ||
          typeof frame.peerId !== 'string'
        ) {
          throw new Error('Invalid auth challenge')
        }
        if (this.roomId && frame.roomId !== this.roomId) {
          throw new Error('Room mismatch in authentication challenge')
        }
        if (!this.key) {
          if (!this.shortCode) {
            throw new Error('Missing encryption key or sharing code for key exchange')
          }
          const pair = generateX25519KeyPair()
          this.pendingViewerKeyExchange.set(peerId, {
            x25519PrivateKey: pair.privateKey,
            challenge: { nonce: frame.nonce, roomId: this.roomId || frame.roomId, peerId: frame.peerId }
          })
          const keyReq: BrowseControlFrame = {
            t: 'key-req',
            x25519Pub: pair.publicKeyHex
          }
          await this.peerManager.sendWithBackpressure(channel, JSON.stringify(keyReq))
          return
        }
        const proofPayload = JSON.stringify({
          nonce: frame.nonce,
          roomId: this.roomId || frame.roomId,
          peerId: frame.peerId
        })
        const proof = await encryptAuthProof(this.key, proofPayload)
        const response: BrowseControlFrame = {
          t: 'auth-response',
          iv: proof.iv,
          ciphertext: proof.ciphertext
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(response))
      } catch (err) {
        this.viewerAuthStatus.set(peerId, 'error')
        this.resolveAuthWaiters(peerId, err instanceof Error ? err : new Error('Auth handshake failed'))
      }
      return
    }

    if (frame.t === 'key-res' && this.role === 'viewer') {
      const pendingExchange = this.pendingViewerKeyExchange.get(peerId)
      this.pendingViewerKeyExchange.delete(peerId)
      try {
        if (!pendingExchange || !this.shortCode) {
          throw new Error('Unexpected key exchange response')
        }
        if (
          typeof frame.x25519Pub !== 'string' ||
          !/^[0-9a-f]{64}$/i.test(frame.x25519Pub) ||
          typeof frame.iv !== 'string' ||
          typeof frame.wrappedKey !== 'string'
        ) {
          throw new Error('Malformed key exchange response')
        }
        const contextInfo = `${this.roomId}:${this.shortCode}`
        const wrapKeyBytes = deriveX25519WrapKeyBytes(
          pendingExchange.x25519PrivateKey,
          frame.x25519Pub,
          contextInfo
        )
        const wrapCryptoKey = await window.crypto.subtle.importKey(
          'raw',
          wrapKeyBytes as any,
          { name: 'AES-GCM', length: 256 },
          false,
          ['decrypt']
        )
        const rawKeyHex = await unwrapRoomKeyHex(wrapCryptoKey, frame.iv, frame.wrappedKey, contextInfo)
        if (this.keyCommitment) {
          const actualCommitment = sha256HexSync(hexToBytes(rawKeyHex))
          if (actualCommitment !== this.keyCommitment) {
            throw new Error('Room key commitment verification failed')
          }
        }
        this.key = await importKeyFromHex(rawKeyHex)

        const proofPayload = JSON.stringify(pendingExchange.challenge)
        const proof = await encryptAuthProof(this.key, proofPayload)
        const response: BrowseControlFrame = {
          t: 'auth-response',
          iv: proof.iv,
          ciphertext: proof.ciphertext
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(response))
      } catch (err) {
        this.viewerAuthStatus.set(peerId, 'error')
        this.resolveAuthWaiters(peerId, err instanceof Error ? err : new Error('Secure key exchange failed'))
      }
      return
    }

    if (frame.t === 'key-req' && this.role === 'host') {
      try {
        if (!this.shortCode || !this.rawKeyHex) {
          throw new Error('Short-code key exchange is not enabled for this session')
        }
        const contextInfo = `${this.roomId}:${this.shortCode}`
        if (typeof frame.x25519Pub === 'string' && /^[0-9a-f]{64}$/i.test(frame.x25519Pub)) {
          const pair = generateX25519KeyPair()
          const wrapKeyBytes = deriveX25519WrapKeyBytes(pair.privateKey, frame.x25519Pub, contextInfo)
          const wrapped = await wrapRoomKeyHexWithBytes(wrapKeyBytes, this.rawKeyHex, contextInfo)
          const keyRes: BrowseControlFrame = {
            t: 'key-res',
            x25519Pub: pair.publicKeyHex,
            iv: wrapped.iv,
            wrappedKey: wrapped.wrappedKey
          }
          await this.peerManager.sendWithBackpressure(channel, JSON.stringify(keyRes))
        } else if (frame.pubJwk && typeof frame.pubJwk === 'object') {
          const pair = await generateEcdhKeyPair()
          const wrapKey = await deriveKeyWrapKey(pair.privateKey, frame.pubJwk, contextInfo)
          const wrapped = await wrapRoomKeyHex(wrapKey, this.rawKeyHex, contextInfo)
          const keyRes: BrowseControlFrame = {
            t: 'key-res',
            pubJwk: await exportPublicKeyJwk(pair.publicKey),
            iv: wrapped.iv,
            wrappedKey: wrapped.wrappedKey
          }
          await this.peerManager.sendWithBackpressure(channel, JSON.stringify(keyRes))
        } else {
          throw new Error('Invalid key exchange request')
        }
      } catch (err) {
        const errFrame: BrowseControlFrame = {
          t: 'auth-error',
          message: err instanceof Error ? err.message : 'Key exchange failed'
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(errFrame)).catch(() => {})
        this.peerManager.closePeer(peerId)
      }
      return
    }

    if (frame.t === 'auth-response' && this.role === 'host') {
      const challenge = this.pendingChallenges.get(peerId)
      this.pendingChallenges.delete(peerId)
      try {
        if (!challenge || Date.now() > challenge.expiresAt) {
          throw new Error('Authentication challenge expired')
        }
        if (typeof frame.iv !== 'string' || typeof frame.ciphertext !== 'string') {
          throw new Error('Malformed auth response')
        }
        if (!this.key) {
          throw new Error('Host encryption key unavailable')
        }
        const decrypted = await decryptAuthProof(this.key, frame.iv, frame.ciphertext)
        const parsed = JSON.parse(decrypted) as { nonce?: string; roomId?: string; peerId?: string }
        if (
          parsed.nonce !== challenge.nonce ||
          parsed.roomId !== this.roomId ||
          parsed.peerId !== peerId
        ) {
          throw new Error('Invalid room key proof')
        }
        this.authenticatedPeers.add(peerId)
        this.onActivity?.({ type: 'peer-authed', peerId })
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify({ t: 'auth-ok' }))
        if (this.hostDevices.length > 0) {
          await this.peerManager.sendWithBackpressure(
            channel,
            JSON.stringify({ t: 'host-info', devices: this.hostDevices })
          )
        }
      } catch (err) {
        this.authenticatedPeers.delete(peerId)
        const errFrame: BrowseControlFrame = {
          t: 'auth-error',
          message: err instanceof Error ? err.message : 'Room key verification failed'
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(errFrame)).catch(() => {})
        this.peerManager.closePeer(peerId)
      }
      return
    }

    if (frame.t === 'auth-ok' && this.role === 'viewer') {
      this.viewerAuthStatus.set(peerId, 'ok')
      this.resolveAuthWaiters(peerId)
      return
    }

    if (frame.t === 'auth-error' && this.role === 'viewer') {
      this.viewerAuthStatus.set(peerId, 'error')
      this.resolveAuthWaiters(peerId, new Error(frame.message || 'Room key verification failed'))
      return
    }

    // --- HOST HANDLING ---
    if (
      frame.t === 'ls' ||
      frame.t === 'file-meta' ||
      frame.t === 'file-get' ||
      frame.t === 'video-probe' ||
      frame.t === 'video-thumb' ||
      frame.t === 'video-preview' ||
      frame.t === 'photo-thumb'
    ) {
      if (this.role !== 'host' || !this.authenticatedPeers.has(peerId)) {
        const reqId = Number.isSafeInteger((frame as any).reqId) ? (frame as any).reqId : 0
        const errMsg: BrowseControlFrame = {
          t: 'error',
          reqId,
          code: 'UNAUTHORIZED',
          message: 'Peer is not authorized to access host files'
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(errMsg)).catch(() => {})
        return
      }
    }

    if (frame.t === 'ls') {
      if (!Number.isSafeInteger(frame.reqId) || typeof frame.deviceId !== 'string' || typeof frame.path !== 'string' || frame.path.length > 4096) {
        return
      }
      const startedAt = Date.now()
      logBrowseEvent('info', 'ls_request_received', {
        reqId: frame.reqId,
        peerId,
        path: frame.path,
        channelState: channel.readyState
      })
      let keepaliveTimer: number | null = null
      try {
        const rootPath = this.sharedDriveRoots.get(frame.deviceId)
        if (!rootPath || (this.allowedDriveId && rootPath !== this.allowedDriveId)) {
          throw new Error('Access denied: this drive is not shared online')
        }
        if (this.scopedFile && this.scopedFile.deviceId !== frame.deviceId) {
          throw new Error('Access denied: session is scoped to a single shared file')
        }
        keepaliveTimer = window.setInterval(() => {
          if (channel.readyState !== 'open') return
          const prep: BrowseControlFrame = { t: 'ls-preparing', reqId: frame.reqId }
          void this.peerManager.sendWithBackpressure(channel, JSON.stringify(prep)).catch(() => {})
        }, 4000)

        let items: FileItem[] = []
        if (this.scopedFile) {
          if (frame.path && frame.path !== '/' && frame.path !== frame.deviceId && frame.path !== this.scopedFile.virtualPath) {
            throw new Error('Access denied: session is scoped to a single shared file')
          }
          const meta = await window.p2pApi.hostFileMeta(this.scopedFile.virtualPath, rootPath)
          items = [
            {
              id: this.scopedFile.virtualPath,
              name: meta.name,
              path: this.scopedFile.virtualPath,
              size: String(meta.size),
              modified: meta.modified,
              type: 'document'
            }
          ]
        } else if (!frame.path || frame.path === '/' || frame.path === frame.deviceId) {
          items = (await window.deviceApi.scanFiles(rootPath)) as FileItem[]
        } else {
          items = (await window.p2pApi.hostListDirectory(frame.path, rootPath)) as FileItem[]
        }

        window.clearInterval(keepaliveTimer)
        keepaliveTimer = null

        const tagItems = (nodes: FileItem[]): FileItem[] => {
          return nodes.map((node) => {
            const vPath = toVirtualPath(rootPath, node.path)
            return {
              ...node,
              id: vPath,
              path: vPath,
              url: node.type === 'folder' ? undefined : `webrtc://${peerId}/${encodeURIComponent(vPath)}`,
              children: node.children ? tagItems(node.children) : undefined
            }
          })
        }

        const tagged = tagItems(items)
        const res: BrowseLsResponse = { t: 'ls-res', reqId: frame.reqId, items: tagged }
        const resJson = JSON.stringify(res)
        const payloadBytes = new TextEncoder().encode(resJson).byteLength
        const maxMsg = (this.peerManager as { getMaxMessageSize?: (c: RTCDataChannel) => number }).getMaxMessageSize?.(channel) ?? 65536
        const safeLimit = Math.max(8192, Math.min(48 * 1024, maxMsg - 1024))

        if (payloadBytes <= safeLimit) {
          await this.peerManager.sendWithBackpressure(channel, resJson)
          logBrowseEvent('info', 'ls_response_sent', {
            reqId: frame.reqId,
            peerId,
            path: frame.path,
            channelState: channel.readyState,
            durationMs: Date.now() - startedAt,
            itemCount: tagged.length,
            payloadBytes
          })
        } else {
          const partCharLen = Math.min(16384, Math.max(2048, Math.floor(safeLimit / 3)))
          const total = Math.ceil(resJson.length / partCharLen)
          logBrowseEvent('info', 'ls_response_chunked', {
            reqId: frame.reqId,
            peerId,
            path: frame.path,
            channelState: channel.readyState,
            itemCount: tagged.length,
            payloadBytes,
            partCount: total
          })
          for (let index = 0; index < total; index++) {
            if (channel.readyState !== 'open') {
              throw new Error('Data channel closed while sending directory listing')
            }
            const part: BrowseControlFrame = {
              t: 'ls-res-part',
              reqId: frame.reqId,
              index,
              total,
              data: resJson.slice(index * partCharLen, (index + 1) * partCharLen)
            }
            await this.peerManager.sendWithBackpressure(channel, JSON.stringify(part))
          }
          logBrowseEvent('info', 'ls_response_sent', {
            reqId: frame.reqId,
            peerId,
            path: frame.path,
            channelState: channel.readyState,
            durationMs: Date.now() - startedAt,
            itemCount: tagged.length,
            payloadBytes,
            partCount: total
          })
        }
      } catch (err: any) {
        const message = 'Failed to list directory'
        logBrowseEvent('error', 'ls_request_error', {
          reqId: frame.reqId,
          peerId,
          path: frame.path,
          channelState: channel.readyState,
          durationMs: Date.now() - startedAt,
          error: message
        })
        if (channel.readyState === 'open') {
          const res: BrowseLsResponse = {
            t: 'ls-res',
            reqId: frame.reqId,
            items: [],
            error: message
          }
          await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res)).catch(() => {})
        }
      } finally {
        if (keepaliveTimer !== null) window.clearInterval(keepaliveTimer)
      }
      return
    }

    if (frame.t === 'file-meta') {
      if (!Number.isSafeInteger(frame.reqId) || typeof frame.deviceId !== 'string' || typeof frame.path !== 'string' || frame.path.length > 4096) {
        return
      }
      try {
        const rootPath = this.sharedDriveRoots.get(frame.deviceId)
        if (!rootPath || (this.allowedDriveId && rootPath !== this.allowedDriveId)) {
          throw new Error('Access denied: this drive is not shared online')
        }
        if (
          this.scopedFile &&
          (this.scopedFile.deviceId !== frame.deviceId || frame.path !== this.scopedFile.virtualPath)
        ) {
          throw new Error('Access denied: session is scoped to a single shared file')
        }
        const meta = await window.p2pApi.hostFileMeta(frame.path, rootPath)
        const res: BrowseFileMetaResponse = {
          t: 'file-meta-res',
          reqId: frame.reqId,
          name: meta.name,
          size: meta.size,
          modified: meta.modified,
          sha256: meta.sha256
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res))
      } catch (err: any) {
        const res: BrowseFileMetaResponse = {
          t: 'file-meta-res',
          reqId: frame.reqId,
          name: '',
          size: 0,
          modified: '',
          error: 'Failed to get file metadata'
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res)).catch(() => {})
      }
      return
    }

    if (frame.t === 'file-get') {
      if (!Number.isSafeInteger(frame.reqId) || frame.reqId < 0 || typeof frame.deviceId !== 'string' || typeof frame.path !== 'string') {
        return
      }
      const rootPath = this.sharedDriveRoots.get(frame.deviceId)
      if (!rootPath || (this.allowedDriveId && rootPath !== this.allowedDriveId)) {
        const errMsg: BrowseControlFrame = { t: 'error', reqId: frame.reqId, code: 'ACCESS_DENIED', message: 'Drive not shared' }
        void this.peerManager.sendWithBackpressure(channel, JSON.stringify(errMsg)).catch(() => {})
        return
      }
      if (
        this.scopedFile &&
        (this.scopedFile.deviceId !== frame.deviceId || frame.path !== this.scopedFile.virtualPath)
      ) {
        const errMsg: BrowseControlFrame = { t: 'error', reqId: frame.reqId, code: 'ACCESS_DENIED', message: 'Session is scoped to a single shared file' }
        void this.peerManager.sendWithBackpressure(channel, JSON.stringify(errMsg)).catch(() => {})
        return
      }
      const rangeOpts =
        Number.isSafeInteger(frame.offset) &&
        Number.isSafeInteger(frame.length) &&
        (frame.offset as number) >= 0 &&
        (frame.length as number) > 0
          ? { offset: frame.offset as number, length: frame.length as number }
          : undefined
      if (!this.allowDownloads && !rangeOpts && !frame.preview) {
        const errMsg: BrowseControlFrame = {
          t: 'error',
          reqId: frame.reqId,
          code: 'DOWNLOAD_DISABLED',
          message: 'Downloads are disabled by the host for this preview-only session.'
        }
        void this.peerManager.sendWithBackpressure(channel, JSON.stringify(errMsg)).catch(() => {})
        return
      }
      if (this.requestListener && !rangeOpts && !frame.preview) {
        if (frame.path.length > 4096) return
        const accepted = await this.requestApproval({ peerId, reqId: frame.reqId, path: frame.path }, frame.deviceId)
        if (channel.readyState !== 'open' || !this.authenticatedPeers.has(peerId)) return
        if (!accepted || !this.allowDownloads || this.sharedDriveRoots.get(frame.deviceId) !== rootPath) {
          const denied: BrowseControlFrame = { t: 'error', reqId: frame.reqId, code: 'ACCESS_DENIED', message: 'File request declined or expired.' }
          await this.peerManager.sendWithBackpressure(channel, JSON.stringify(denied)).catch(() => {})
          return
        }
      }
      void this.handleHostFileGet(peerId, channel, frame.reqId, frame.deviceId, frame.path, rootPath, rangeOpts, Boolean(frame.preview))
      return
    }

    if (frame.t === 'file-cancel') {
      if (Number.isSafeInteger(frame.reqId)) {
        this.decideRequest(peerId, frame.reqId, false)
        const transfer = this.activeHostTransfers.get(`${peerId}:${frame.reqId}`)
        if (transfer && transfer.peerId === peerId) {
          transfer.cancelled = true
        }
      }
      return
    }

    if (frame.t === 'video-probe') {
      if (!Number.isSafeInteger(frame.reqId) || typeof frame.deviceId !== 'string' || typeof frame.path !== 'string' || frame.path.length > 4096) {
        return
      }
      try {
        const rootPath = this.sharedDriveRoots.get(frame.deviceId)
        if (!rootPath || (this.allowedDriveId && rootPath !== this.allowedDriveId)) {
          throw new Error('Access denied: this drive is not shared online')
        }
        if (this.scopedFile && (this.scopedFile.deviceId !== frame.deviceId || frame.path !== this.scopedFile.virtualPath)) {
          throw new Error('Access denied: session is scoped to a single shared file')
        }
        const probe = await window.p2pApi.hostVideoProbe?.(frame.path, rootPath)
        const res: BrowseVideoProbeResponse = {
          t: 'video-probe-res',
          reqId: frame.reqId,
          ...(probe || { ffprobeAvailable: false })
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res))
      } catch (err: any) {
        const res: BrowseVideoProbeResponse = {
          t: 'video-probe-res',
          reqId: frame.reqId,
          error: 'Failed to probe video metadata'
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res)).catch(() => {})
      }
      return
    }

    if (frame.t === 'video-thumb') {
      if (!Number.isSafeInteger(frame.reqId) || typeof frame.deviceId !== 'string' || typeof frame.path !== 'string' || frame.path.length > 4096) {
        return
      }
      try {
        const rootPath = this.sharedDriveRoots.get(frame.deviceId)
        if (!rootPath || (this.allowedDriveId && rootPath !== this.allowedDriveId)) {
          throw new Error('Access denied: this drive is not shared online')
        }
        if (this.scopedFile && (this.scopedFile.deviceId !== frame.deviceId || frame.path !== this.scopedFile.virtualPath)) {
          throw new Error('Access denied: session is scoped to a single shared file')
        }
        const thumb = await window.p2pApi.hostVideoThumbnail?.(frame.path, rootPath)
        const res: BrowseVideoThumbResponse = thumb
          ? { t: 'video-thumb-res', reqId: frame.reqId, mimeType: thumb.mimeType, dataBase64: thumb.dataBase64 }
          : { t: 'video-thumb-res', reqId: frame.reqId, error: 'Thumbnail unavailable' }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res))
      } catch (err: any) {
        const res: BrowseVideoThumbResponse = {
          t: 'video-thumb-res',
          reqId: frame.reqId,
          error: 'Thumbnail unavailable'
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res)).catch(() => {})
      }
      return
    }

    if (frame.t === 'video-preview') {
      if (!Number.isSafeInteger(frame.reqId) || typeof frame.deviceId !== 'string' || typeof frame.path !== 'string' || frame.path.length > 4096) {
        return
      }
      try {
        const rootPath = this.sharedDriveRoots.get(frame.deviceId)
        if (!rootPath || (this.allowedDriveId && rootPath !== this.allowedDriveId)) {
          throw new Error('Access denied: this drive is not shared online')
        }
        if (this.scopedFile && (this.scopedFile.deviceId !== frame.deviceId || frame.path !== this.scopedFile.virtualPath)) {
          throw new Error('Access denied: session is scoped to a single shared file')
        }
        const preview = await window.p2pApi.hostVideoPreview?.(frame.path, rootPath)
        const res: BrowseVideoPreviewResponse = preview
          ? {
              t: 'video-preview-res',
              reqId: frame.reqId,
              ffmpegAvailable: preview.ffmpegAvailable,
              ready: preview.ready,
              previewSize: preview.previewSize,
              mimeType: preview.mimeType,
              error: preview.error
            }
          : { t: 'video-preview-res', reqId: frame.reqId, ffmpegAvailable: false, ready: false, error: 'Preview unavailable' }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res))
      } catch {
        const res: BrowseVideoPreviewResponse = {
          t: 'video-preview-res',
          reqId: frame.reqId,
          ready: false,
          error: 'Failed to prepare video preview'
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res)).catch(() => {})
      }
      return
    }

    if (frame.t === 'photo-thumb') {
      if (!Number.isSafeInteger(frame.reqId) || typeof frame.deviceId !== 'string' || typeof frame.path !== 'string' || frame.path.length > 4096) {
        return
      }
      try {
        const rootPath = this.sharedDriveRoots.get(frame.deviceId)
        if (!rootPath || (this.allowedDriveId && rootPath !== this.allowedDriveId)) {
          throw new Error('Access denied: this drive is not shared online')
        }
        if (this.scopedFile && (this.scopedFile.deviceId !== frame.deviceId || frame.path !== this.scopedFile.virtualPath)) {
          throw new Error('Access denied: session is scoped to a single shared file')
        }
        const thumb = await window.p2pApi.hostPhotoThumbnail?.(frame.path, rootPath, frame.size === 'md' ? 'md' : 'sm')
        const res: BrowsePhotoThumbResponse = thumb
          ? { t: 'photo-thumb-res', reqId: frame.reqId, mimeType: thumb.mimeType, dataBase64: thumb.dataBase64 }
          : { t: 'photo-thumb-res', reqId: frame.reqId, error: 'Thumbnail unavailable' }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res))
      } catch {
        const res: BrowsePhotoThumbResponse = {
          t: 'photo-thumb-res',
          reqId: frame.reqId,
          error: 'Thumbnail unavailable'
        }
        await this.peerManager.sendWithBackpressure(channel, JSON.stringify(res)).catch(() => {})
      }
      return
    }

    // --- VIEWER HANDLING ---
    if (frame.t === 'ls-preparing') {
      const pending = this.pendingLs.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        this.resetLsTimeout(frame.reqId, pending)
        logBrowseEvent('info', 'ls_preparing', {
          reqId: frame.reqId,
          peerId,
          path: pending.path,
          channelState: channel.readyState
        })
      }
      return
    }

    if (frame.t === 'ls-res-part') {
      const pending = this.pendingLs.get(frame.reqId)
      if (!pending || pending.peerId !== peerId) return
      try {
        if (
          !Number.isInteger(frame.index) ||
          !Number.isInteger(frame.total) ||
          frame.total < 1 ||
          frame.total > MAX_LS_PARTS ||
          frame.index < 0 ||
          frame.index >= frame.total ||
          typeof frame.data !== 'string'
        ) {
          throw new Error('Host sent malformed directory chunk')
        }
        let state = this.partialLs.get(frame.reqId)
        if (!state) {
          if (frame.index !== 0) throw new Error('Out-of-order directory listing chunk')
          state = { peerId, total: frame.total, parts: [], totalChars: 0 }
          this.partialLs.set(frame.reqId, state)
        }
        if (
          state.peerId !== peerId ||
          state.total !== frame.total ||
          frame.index !== state.parts.length ||
          state.totalChars + frame.data.length > MAX_LS_REASSEMBLED_CHARS
        ) {
          throw new Error('Corrupted or oversized directory listing response')
        }
        state.parts.push(frame.data)
        state.totalChars += frame.data.length
        this.resetLsTimeout(frame.reqId, pending)

        if (frame.index === frame.total - 1) {
          this.partialLs.delete(frame.reqId)
          clearTimeout(pending.timeout)
          this.pendingLs.delete(frame.reqId)
          const parsed = JSON.parse(state.parts.join('')) as BrowseLsResponse
          if (!parsed || parsed.t !== 'ls-res' || parsed.reqId !== frame.reqId) {
            throw new Error('Reassembled directory payload mismatch')
          }
          if (parsed.error) {
            logBrowseEvent('error', 'ls_request_error', {
              reqId: frame.reqId,
              peerId,
              path: pending.path,
              durationMs: pending.startedAt ? Date.now() - pending.startedAt : undefined,
              error: parsed.error
            })
            pending.reject(new Error(parsed.error))
          } else {
            const items = parsed.items || []
            logBrowseEvent('info', 'ls_response_received', {
              reqId: frame.reqId,
              peerId,
              path: pending.path,
              durationMs: pending.startedAt ? Date.now() - pending.startedAt : undefined,
              itemCount: items.length,
              partCount: frame.total
            })
            pending.resolve(items)
          }
        }
      } catch (err) {
        this.partialLs.delete(frame.reqId)
        clearTimeout(pending.timeout)
        this.pendingLs.delete(frame.reqId)
        const error = err instanceof Error ? err : new Error('Failed to parse directory listing')
        logBrowseEvent('error', 'ls_request_error', {
          reqId: frame.reqId,
          peerId,
          path: pending.path,
          error: error.message
        })
        pending.reject(error)
      }
      return
    }

    if (frame.t === 'ls-res') {
      this.partialLs.delete(frame.reqId)
      const pending = this.pendingLs.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        clearTimeout(pending.timeout)
        this.pendingLs.delete(frame.reqId)
        if (frame.error) {
          logBrowseEvent('error', 'ls_request_error', {
            reqId: frame.reqId,
            peerId,
            path: pending.path,
            durationMs: pending.startedAt ? Date.now() - pending.startedAt : undefined,
            error: frame.error
          })
          pending.reject(new Error(frame.error))
        } else {
          const items = frame.items || []
          logBrowseEvent('info', 'ls_response_received', {
            reqId: frame.reqId,
            peerId,
            path: pending.path,
            durationMs: pending.startedAt ? Date.now() - pending.startedAt : undefined,
            itemCount: items.length
          })
          pending.resolve(items)
        }
      }
      return
    }

    if (frame.t === 'file-meta-res') {
      const pending = this.pendingMeta.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        clearTimeout(pending.timeout)
        this.pendingMeta.delete(frame.reqId)
        if (frame.error) {
          pending.reject(new Error(frame.error))
        } else {
          pending.resolve(frame)
        }
      }
      return
    }

    if (frame.t === 'video-probe-res') {
      const pending = this.pendingVideoProbe.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        clearTimeout(pending.timeout)
        this.pendingVideoProbe.delete(frame.reqId)
        if (frame.error && !frame.videoCodec && !frame.container) {
          pending.reject(new Error(frame.error))
        } else {
          pending.resolve(frame)
        }
      }
      return
    }

    if (frame.t === 'video-thumb-res') {
      const pending = this.pendingVideoThumb.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        clearTimeout(pending.timeout)
        this.pendingVideoThumb.delete(frame.reqId)
        if (frame.error || !frame.dataBase64) {
          pending.reject(new Error(frame.error || 'Thumbnail unavailable'))
        } else {
          pending.resolve(frame)
        }
      }
      return
    }

    if (frame.t === 'video-preview-res') {
      const pending = this.pendingVideoPreview.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        clearTimeout(pending.timeout)
        this.pendingVideoPreview.delete(frame.reqId)
        pending.resolve(frame)
      }
      return
    }

    if (frame.t === 'photo-thumb-res') {
      const pending = this.pendingPhotoThumb.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        clearTimeout(pending.timeout)
        this.pendingPhotoThumb.delete(frame.reqId)
        if (frame.error || !frame.dataBase64) {
          pending.reject(new Error(frame.error || 'Thumbnail unavailable'))
        } else {
          pending.resolve(frame)
        }
      }
      return
    }

    if (frame.t === 'file-preparing') {
      const incoming = this.activeIncoming.get(frame.reqId)
      if (incoming && incoming.peerId === peerId && !incoming.settled) {
        this.resetInactivityTimer(incoming)
      }
      return
    }

    if (frame.t === 'file-start') {
      const incoming = this.activeIncoming.get(frame.reqId)
      if (incoming && incoming.peerId === peerId && !incoming.settled) {
        incoming.controlChain = incoming.controlChain.then(async () => {
          if (incoming.settled) return
          try {
            this.resetInactivityTimer(incoming)
            if (
              incoming.started ||
              !Number.isSafeInteger(frame.size) ||
              frame.size < 0 ||
              !Number.isSafeInteger(frame.totalChunks) ||
              frame.chunkSize !== CHUNK_SIZE ||
              frame.totalChunks !== Math.ceil(frame.size / frame.chunkSize) ||
              !/^[0-9a-f]{8}$/i.test(frame.noncePrefix) ||
              !/^[0-9a-f]{64}$/i.test(frame.sha256)
            ) {
              throw new Error('Invalid file metadata')
            }
            incoming.size = frame.size
            incoming.totalChunks = frame.totalChunks
            incoming.chunkSize = frame.chunkSize
            incoming.noncePrefix = new Uint8Array(
              frame.noncePrefix.match(/../g)?.map((h) => parseInt(h, 16)) || []
            )
            incoming.sha256 = frame.sha256.toLowerCase()
            incoming.started = true
            if (incoming.isSavingToDisk && incoming.transferId) {
              await window.p2pApi.viewerConfigureSave(incoming.transferId, incoming.size, incoming.sha256)
            }
          } catch (err) {
            this.failIncoming(incoming, err instanceof Error ? err : new Error('Invalid file metadata'))
          }
        })
      }
      return
    }

    if (frame.t === 'file-end') {
      const incoming = this.activeIncoming.get(frame.reqId)
      if (incoming && incoming.peerId === peerId && !incoming.settled) {
        incoming.controlChain = incoming.controlChain.then(async () => {
          if (incoming.settled) return
          try {
            window.clearTimeout(incoming.timeout)
            if (!incoming.started) {
              throw new Error('Transfer ended before file metadata arrived')
            }
            if (typeof frame.sha256 !== 'string' || !/^[0-9a-f]{64}$/i.test(frame.sha256) || frame.sha256.toLowerCase() !== incoming.sha256) {
              throw new Error('Host completion hash does not match transfer metadata')
            }
            incoming.fileEnded = true
            await this.finalizeIncomingFile(incoming)
          } catch (err) {
            this.failIncoming(incoming, err instanceof Error ? err : new Error('File integrity verification failed'))
          }
        })
      }
      return
    }

    if (frame.t === 'drive-removed' && this.role === 'viewer') {
      this.onDriveRemoved?.(frame.deviceId, frame.deviceName, frame.reason)
      return
    }

    if (frame.t === 'error') {
      const incoming = this.activeIncoming.get(frame.reqId)
      if (incoming && incoming.peerId === peerId && !incoming.settled) {
        this.failIncoming(incoming, new Error(frame.message || frame.code || 'Remote read error'), false)
      }
      const pending = this.pendingLs.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        window.clearTimeout(pending.timeout)
        this.pendingLs.delete(frame.reqId)
        this.partialLs.delete(frame.reqId)
        const errMsg = frame.message || frame.code || 'Remote directory error'
        logBrowseEvent('error', 'ls_request_error', {
          reqId: frame.reqId,
          peerId,
          path: pending.path,
          durationMs: pending.startedAt ? Date.now() - pending.startedAt : undefined,
          error: errMsg
        })
        pending.reject(new Error(errMsg))
      }
      const pendingM = this.pendingMeta.get(frame.reqId)
      if (pendingM && pendingM.peerId === peerId) {
        window.clearTimeout(pendingM.timeout)
        this.pendingMeta.delete(frame.reqId)
        pendingM.reject(new Error(frame.message || frame.code || 'Remote metadata error'))
      }
      const pendingProbe = this.pendingVideoProbe.get(frame.reqId)
      if (pendingProbe && pendingProbe.peerId === peerId) {
        window.clearTimeout(pendingProbe.timeout)
        this.pendingVideoProbe.delete(frame.reqId)
        pendingProbe.reject(new Error(frame.message || frame.code || 'Remote probe error'))
      }
      const pendingThumb = this.pendingVideoThumb.get(frame.reqId)
      if (pendingThumb && pendingThumb.peerId === peerId) {
        window.clearTimeout(pendingThumb.timeout)
        this.pendingVideoThumb.delete(frame.reqId)
        pendingThumb.reject(new Error(frame.message || frame.code || 'Thumbnail unavailable'))
      }
    }
  }

  /**
   * Handle incoming binary encrypted chunk from data channel.
   */
  public async handleBinaryChunk(peerId: string, rawFrame: Uint8Array): Promise<void> {
    if (rawFrame.byteLength < 8) return
    const view = new DataView(rawFrame.buffer, rawFrame.byteOffset, 8)
    const reqId = view.getUint32(0, false)

    const incoming = this.activeIncoming.get(reqId)
    if (!incoming || incoming.peerId !== peerId || incoming.settled) return

    incoming.controlChain = incoming.controlChain.then(async () => {
      if (incoming.settled) return
      try {
        if (!incoming.started || incoming.noncePrefix.length < 4) {
          throw new Error('Received file chunk before file metadata')
        }
        this.resetInactivityTimer(incoming)
        const frameView = new DataView(rawFrame.buffer, rawFrame.byteOffset, 8)
        const seq = frameView.getUint32(4, false)
        if (incoming.fileEnded || seq !== incoming.nextSeq || seq >= incoming.totalChunks) {
          throw new Error('Duplicate, missing, or out-of-order file chunk')
        }
        if (!this.key) {
          throw new Error('Encryption key not established')
        }
        const { plaintext } = await decryptChunk(this.key, incoming.noncePrefix, rawFrame)
        if (incoming.receivedBytes + plaintext.length > incoming.size) {
          throw new Error('Received bytes exceed expected file size')
        }
        incoming.nextSeq++
        incoming.receivedBytes += plaintext.length
        incoming.hasher.update(plaintext)
        if (!incoming.isSavingToDisk) {
          incoming.receivedChunks.push(plaintext)
        }

        if (incoming.onProgress && incoming.size > 0) {
          incoming.onProgress(Math.min(incoming.receivedBytes / incoming.size, 1), incoming.receivedBytes)
        }

        if (incoming.isSavingToDisk && incoming.transferId) {
          const base64 = uint8ToBase64(plaintext)
          await window.p2pApi.viewerWriteChunk(incoming.transferId, base64)
        }
      } catch (err) {
        this.failIncoming(incoming, err instanceof Error ? err : new Error('Failed to decrypt file chunk'))
      }
    })
    await incoming.controlChain
  }

  /**
   * Host sends a file to the viewer in encrypted 16KB chunks.
   */
  private async handleHostFileGet(
    peerId: string,
    channel: RTCDataChannel,
    reqId: number,
    deviceId: string,
    filePath: string,
    allowedRoot: string,
    rangeOpts?: { offset: number; length: number },
    usePreview = false
  ): Promise<void> {
    if (!Number.isSafeInteger(reqId) || reqId < 0 || typeof filePath !== 'string' || filePath.length > 4096) return
    const transferState: ActiveHostTransfer = { peerId, deviceId, cancelled: false }
    const transferKey = `${peerId}:${reqId}`
    if (this.activeHostTransfers.has(transferKey)) return
    this.activeHostTransfers.set(transferKey, transferState)
    let keepaliveTimer: number | null = null

    try {
      keepaliveTimer = window.setInterval(() => {
        if (transferState.cancelled || channel.readyState !== 'open') return
        const prep: BrowseControlFrame = { t: 'file-preparing', reqId }
        void this.peerManager.sendWithBackpressure(channel, JSON.stringify(prep)).catch(() => {})
      }, 4000)

      const meta = await window.p2pApi.hostFileMeta(filePath, allowedRoot, rangeOpts?.offset, rangeOpts?.length, usePreview)
      window.clearInterval(keepaliveTimer)
      keepaliveTimer = null

      if (transferState.cancelled || channel.readyState !== 'open') return

      if (!rangeOpts) {
        this.onActivity?.({ type: 'transfer-start', peerId, fileName: meta.name, bytes: meta.size })
      }

      const chunkSize = CHUNK_SIZE
      const totalChunks = Math.ceil(meta.size / chunkSize)
      const noncePrefix = generateNoncePrefix()
      const noncePrefixHex = Array.from(noncePrefix).map((b) => b.toString(16).padStart(2, '0')).join('')

      const startMsg: BrowseFileStartResponse = {
        t: 'file-start',
        reqId,
        size: meta.size,
        totalSize: meta.totalSize ?? meta.size,
        offset: meta.offset ?? 0,
        totalChunks,
        chunkSize,
        noncePrefix: noncePrefixHex,
        sha256: meta.sha256
      }
      await this.peerManager.sendWithBackpressure(channel, JSON.stringify(startMsg))

      const baseOffset = meta.offset ?? 0
      let sentBytes = 0
      let seq = 0

      while (sentBytes < meta.size) {
        if (transferState.cancelled || channel.readyState !== 'open' || !this.sharedDriveRoots.has(deviceId)) {
          return
        }

        const readLen = Math.min(chunkSize, meta.size - sentBytes)
        const { dataBase64, bytesRead } = await window.p2pApi.hostReadChunk(filePath, baseOffset + sentBytes, readLen, allowedRoot, usePreview)
        if (bytesRead <= 0) break

        const binaryString = atob(dataBase64)
        const plaintext = new Uint8Array(binaryString.length)
        for (let i = 0; i < binaryString.length; i++) {
          plaintext[i] = binaryString.charCodeAt(i)
        }

        if (!this.key) {
          throw new Error('Encryption key unavailable')
        }
        const framed = await encryptChunk(this.key, noncePrefix, reqId, seq, plaintext)
        await this.peerManager.sendWithBackpressure(channel, framed)

        sentBytes += bytesRead
        seq++
        this.onActivity?.({ type: 'bytes-sent', peerId, fileName: meta.name, bytes: bytesRead })
      }

      if (transferState.cancelled) return
      if (sentBytes !== meta.size || seq !== totalChunks) {
        throw new Error('File changed or ended before all expected bytes were read')
      }
      const endMsg: BrowseFileEndResponse = { t: 'file-end', reqId, sha256: meta.sha256 }
      await this.peerManager.sendWithBackpressure(channel, JSON.stringify(endMsg))
      if (!rangeOpts) {
        this.onActivity?.({ type: 'transfer-end', peerId, fileName: meta.name, bytes: meta.size })
      }
    } catch (err: any) {
      if (transferState.cancelled) return
      const errMsg: BrowseControlFrame = { t: 'error', reqId, code: 'READ_FAILED', message: 'Read error' }
      try {
        if (channel.readyState === 'open') {
          await this.peerManager.sendWithBackpressure(channel, JSON.stringify(errMsg))
        }
      } catch {
        // ignore
      }
    } finally {
      if (keepaliveTimer !== null) window.clearInterval(keepaliveTimer)
      this.activeHostTransfers.delete(transferKey)
    }
  }

  private resetLsTimeout(reqId: number, pending: PendingRequest<FileItem[]>): void {
    window.clearTimeout(pending.timeout)
    pending.timeout = window.setTimeout(() => {
      this.pendingLs.delete(reqId)
      this.partialLs.delete(reqId)
      logBrowseEvent('warn', 'ls_request_timeout', {
        reqId,
        peerId: pending.peerId,
        path: pending.path,
        durationMs: pending.startedAt ? Date.now() - pending.startedAt : undefined
      })
      pending.reject(new Error('Directory listing timed out'))
    }, LS_TIMEOUT_MS)
  }

  /**
   * Viewer requests directory listing from the host.
   */
  public async listDirectory(peerId: string, deviceId: string, path: string): Promise<FileItem[]> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      throw new Error('P2P connection is not ready')
    }
    await this.ensurePeerAuthenticated(peerId)
    if (channel.readyState !== 'open') {
      throw new Error('P2P connection closed before sending directory request')
    }

    const reqId = this.nextReqId++
    const startedAt = Date.now()
    logBrowseEvent('info', 'ls_request_send', {
      reqId,
      peerId,
      path,
      channelState: channel.readyState
    })

    return new Promise<FileItem[]>((resolve, reject) => {
      const pending: PendingRequest<FileItem[]> = {
        resolve,
        reject,
        timeout: 0,
        peerId,
        path,
        startedAt
      }
      this.pendingLs.set(reqId, pending)
      this.resetLsTimeout(reqId, pending)

      const frame: BrowseControlFrame = { t: 'ls', reqId, deviceId, path }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch((err) => {
        window.clearTimeout(pending.timeout)
        this.pendingLs.delete(reqId)
        this.partialLs.delete(reqId)
        const error = err instanceof Error ? err : new Error('Failed to send directory request')
        logBrowseEvent('error', 'ls_request_error', {
          reqId,
          peerId,
          path,
          channelState: channel.readyState,
          error: error.message
        })
        reject(error)
      })
    })
  }

  public async getFileMeta(peerId: string, deviceId: string, path: string): Promise<BrowseFileMetaResponse> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      throw new Error('P2P connection is not ready')
    }
    await this.ensurePeerAuthenticated(peerId)

    const reqId = this.nextReqId++
    return new Promise<BrowseFileMetaResponse>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.pendingMeta.delete(reqId)
        reject(new Error('File metadata request timed out'))
      }, 20000)

      this.pendingMeta.set(reqId, { resolve, reject, timeout, peerId })

      const frame: BrowseControlFrame = { t: 'file-meta', reqId, deviceId, path }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch((err) => {
        window.clearTimeout(timeout)
        this.pendingMeta.delete(reqId)
        reject(err instanceof Error ? err : new Error('Failed to request file metadata'))
      })
    })
  }

  public async probeRemoteVideo(peerId: string, deviceId: string, path: string): Promise<BrowseVideoProbeResponse> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      throw new Error('P2P connection is not ready')
    }
    await this.ensurePeerAuthenticated(peerId)

    const reqId = this.nextReqId++
    return new Promise<BrowseVideoProbeResponse>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.pendingVideoProbe.delete(reqId)
        reject(new Error('Video probe timed out'))
      }, 10000)

      this.pendingVideoProbe.set(reqId, { resolve, reject, timeout, peerId })

      const frame: BrowseControlFrame = { t: 'video-probe', reqId, deviceId, path }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch((err) => {
        window.clearTimeout(timeout)
        this.pendingVideoProbe.delete(reqId)
        reject(err instanceof Error ? err : new Error('Failed to probe remote video'))
      })
    })
  }

  public async getRemoteVideoThumbnail(
    peerId: string,
    deviceId: string,
    path: string,
    signal?: AbortSignal
  ): Promise<string | null> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') return null
    await this.ensurePeerAuthenticated(peerId)
    if (signal?.aborted) return null

    const reqId = this.nextReqId++
    return new Promise<string | null>((resolve) => {
      const onAbort = (): void => {
        window.clearTimeout(timeout)
        this.pendingVideoThumb.delete(reqId)
        resolve(null)
      }
      const timeout = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        this.pendingVideoThumb.delete(reqId)
        resolve(null)
      }, 12000)

      signal?.addEventListener('abort', onAbort, { once: true })
      this.pendingVideoThumb.set(reqId, {
        resolve: (res) => {
          signal?.removeEventListener('abort', onAbort)
          if (res.dataBase64) {
            resolve(`data:${res.mimeType || 'image/jpeg'};base64,${res.dataBase64}`)
          } else {
            resolve(null)
          }
        },
        reject: () => {
          signal?.removeEventListener('abort', onAbort)
          resolve(null)
        },
        timeout,
        peerId
      })

      const frame: BrowseControlFrame = { t: 'video-thumb', reqId, deviceId, path }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch(() => {
        window.clearTimeout(timeout)
        signal?.removeEventListener('abort', onAbort)
        this.pendingVideoThumb.delete(reqId)
        resolve(null)
      })
    })
  }

  public async prepareRemoteVideoPreview(
    peerId: string,
    deviceId: string,
    path: string
  ): Promise<BrowseVideoPreviewResponse> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      throw new Error('P2P connection is not ready')
    }
    await this.ensurePeerAuthenticated(peerId)

    const reqId = this.nextReqId++
    return new Promise<BrowseVideoPreviewResponse>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        this.pendingVideoPreview.delete(reqId)
        reject(new Error('Preview preparation timed out'))
      }, 180000)

      this.pendingVideoPreview.set(reqId, { resolve, reject, timeout, peerId })
      const frame: BrowseControlFrame = { t: 'video-preview', reqId, deviceId, path }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch((err) => {
        window.clearTimeout(timeout)
        this.pendingVideoPreview.delete(reqId)
        reject(err instanceof Error ? err : new Error('Failed to request video preview'))
      })
    })
  }

  public async getRemotePhotoThumbnail(
    peerId: string,
    deviceId: string,
    path: string,
    size: 'sm' | 'md' = 'sm',
    signal?: AbortSignal
  ): Promise<string | null> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') return null
    await this.ensurePeerAuthenticated(peerId)
    if (signal?.aborted) return null

    const reqId = this.nextReqId++
    return new Promise<string | null>((resolve) => {
      const onAbort = (): void => {
        window.clearTimeout(timeout)
        this.pendingPhotoThumb.delete(reqId)
        resolve(null)
      }
      const timeout = window.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort)
        this.pendingPhotoThumb.delete(reqId)
        resolve(null)
      }, 12000)

      signal?.addEventListener('abort', onAbort, { once: true })
      this.pendingPhotoThumb.set(reqId, {
        resolve: (res) => {
          signal?.removeEventListener('abort', onAbort)
          if (res.dataBase64) {
            resolve(`data:${res.mimeType || 'image/jpeg'};base64,${res.dataBase64}`)
          } else {
            resolve(null)
          }
        },
        reject: () => {
          signal?.removeEventListener('abort', onAbort)
          resolve(null)
        },
        timeout,
        peerId
      })

      const frame: BrowseControlFrame = { t: 'photo-thumb', reqId, deviceId, path, size }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch(() => {
        window.clearTimeout(timeout)
        signal?.removeEventListener('abort', onAbort)
        this.pendingPhotoThumb.delete(reqId)
        resolve(null)
      })
    })
  }

  /**
   * Viewer requests a file and assembles it in-memory as a Blob (for previewing image/video/pdf).
   */
  public async getFileRange(
    peerId: string,
    deviceId: string,
    path: string,
    offset: number,
    length: number,
    mimeType = 'application/octet-stream',
    signal?: AbortSignal,
    preview = false
  ): Promise<Blob> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      throw new Error('P2P connection is not ready')
    }
    await this.ensurePeerAuthenticated(peerId)

    const reqId = this.nextReqId++

    return new Promise<Blob>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Transfer cancelled'))
        return
      }
      const incoming: ActiveIncomingFile = {
        reqId,
        size: 0,
        totalChunks: 0,
        chunkSize: CHUNK_SIZE,
        noncePrefix: new Uint8Array(0),
        receivedChunks: [],
        receivedBytes: 0,
        nextSeq: 0,
        started: false,
        fileEnded: false,
        settled: false,
        hasher: new IncrementalSha256(),
        controlChain: Promise.resolve(),
        peerId,
        timeout: 0,
        resolveBlob: (blob) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(blob.slice(0, blob.size, mimeType))
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort)
          reject(err)
        },
        isSavingToDisk: false
      }
      const onAbort = (): void => {
        if (!incoming.settled && channel.readyState === 'open') {
          void this.peerManager.sendWithBackpressure(channel, JSON.stringify({ t: 'file-cancel', reqId })).catch(() => {})
        }
        this.failIncoming(incoming, new Error('Transfer cancelled'), false)
      }
      signal?.addEventListener('abort', onAbort, { once: true })

      this.activeIncoming.set(reqId, incoming)
      this.resetInactivityTimer(incoming)

      const frame: BrowseControlFrame = {
        t: 'file-get',
        reqId,
        deviceId,
        path,
        offset: Math.max(0, Math.floor(offset)),
        length: Math.min(4 * 1024 * 1024, Math.max(1, Math.floor(length))),
        ...(preview ? { preview: true } : {})
      }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch((err) => {
        this.failIncoming(incoming, err instanceof Error ? err : new Error('Failed to request range'), false)
      })
    })
  }

  public async getFileBlob(
    peerId: string,
    deviceId: string,
    path: string,
    mimeType = 'application/octet-stream',
    onProgress?: (progress0to1: number, receivedBytes: number) => void,
    signal?: AbortSignal,
    preview = false
  ): Promise<Blob> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      throw new Error('P2P connection is not ready')
    }
    await this.ensurePeerAuthenticated(peerId)

    const reqId = this.nextReqId++

    return new Promise<Blob>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Transfer cancelled'))
        return
      }
      const incoming: ActiveIncomingFile = {
        reqId,
        size: 0,
        totalChunks: 0,
        chunkSize: CHUNK_SIZE,
        noncePrefix: new Uint8Array(0),
        receivedChunks: [],
        receivedBytes: 0,
        nextSeq: 0,
        started: false,
        fileEnded: false,
        settled: false,
        hasher: new IncrementalSha256(),
        controlChain: Promise.resolve(),
        peerId,
        timeout: 0,
        resolveBlob: (blob) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(blob.slice(0, blob.size, mimeType))
        },
        reject: (err) => {
          signal?.removeEventListener('abort', onAbort)
          reject(err)
        },
        onProgress,
        isSavingToDisk: false
      }
      const onAbort = (): void => {
        this.failIncoming(incoming, new Error('Transfer cancelled'), true)
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.activeIncoming.set(reqId, incoming)
      this.resetInactivityTimer(incoming)

      const frame: BrowseControlFrame = { t: 'file-get', reqId, deviceId, path, ...(preview ? { preview: true } : {}) }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch((err) => {
        this.failIncoming(incoming, err instanceof Error ? err : new Error('Failed to request file'), false)
      })
    })
  }

  /**
   * Viewer requests a file and saves it directly to the Downloads folder via native streams.
   */
  public async downloadFileToDisk(
    peerId: string,
    deviceId: string,
    path: string,
    fileName: string,
    onProgress?: (progress0to1: number, receivedBytes: number) => void
  ): Promise<string> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      throw new Error('P2P connection is not ready')
    }
    await this.ensurePeerAuthenticated(peerId)

    const reqId = this.nextReqId++
    const transferId = `dl_${Date.now()}_${reqId}`

    await window.p2pApi.viewerInitSave(transferId, fileName, 0)

    return new Promise<string>((resolve, reject) => {
      const incoming: ActiveIncomingFile = {
        reqId,
        size: 0,
        totalChunks: 0,
        chunkSize: CHUNK_SIZE,
        noncePrefix: new Uint8Array(0),
        receivedChunks: [],
        receivedBytes: 0,
        nextSeq: 0,
        started: false,
        fileEnded: false,
        settled: false,
        hasher: new IncrementalSha256(),
        controlChain: Promise.resolve(),
        peerId,
        timeout: 0,
        transferId,
        isSavingToDisk: true,
        onProgress,
        resolveBlob: async () => {
          const { finalPath } = await window.p2pApi.viewerFinalizeSave(transferId)
          resolve(finalPath)
        },
        reject: (err) => {
          void window.p2pApi.viewerCancelSave(transferId)
          reject(err)
        }
      }
      this.activeIncoming.set(reqId, incoming)
      this.resetInactivityTimer(incoming)

      const frame: BrowseControlFrame = { t: 'file-get', reqId, deviceId, path }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch((err) => {
        this.failIncoming(incoming, err instanceof Error ? err : new Error('Failed to request file'), false)
      })
    })
  }

  private async finalizeIncomingFile(incoming: ActiveIncomingFile): Promise<void> {
    if (incoming.settled) return
    if (
      !incoming.started ||
      incoming.nextSeq !== incoming.totalChunks ||
      incoming.receivedBytes !== incoming.size ||
      !incoming.sha256
    ) {
      throw new Error('Incomplete transfer: chunk count or byte count does not match metadata')
    }

    const actualSha = incoming.hasher.digestHex()
    if (actualSha !== incoming.sha256) {
      throw new Error('File integrity check failed (SHA-256 mismatch)')
    }

    if (incoming.resolveBlob) {
      if (incoming.isSavingToDisk) {
        await incoming.resolveBlob(new Blob([]))
      } else {
        const blob = new Blob(incoming.receivedChunks as unknown as BlobPart[])
        incoming.receivedChunks = []
        await incoming.resolveBlob(blob)
      }
    }

    incoming.settled = true
    window.clearTimeout(incoming.timeout)
    this.activeIncoming.delete(incoming.reqId)
    incoming.onProgress?.(1, incoming.receivedBytes)
  }

  private failIncoming(incoming: ActiveIncomingFile, error: Error, notifyHost = true): void {
    if (incoming.settled) return
    incoming.settled = true
    window.clearTimeout(incoming.timeout)
    this.activeIncoming.delete(incoming.reqId)
    incoming.receivedChunks = []
    if (notifyHost) {
      const channel = this.peerManager.getChannel(incoming.peerId)
      if (channel?.readyState === 'open') {
        const frame: BrowseControlFrame = { t: 'file-cancel', reqId: incoming.reqId }
        void this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch(() => {})
      }
    }
    if (incoming.transferId) void window.p2pApi.viewerCancelSave(incoming.transferId)
    incoming.reject?.(error)
  }

  public cancelPeerTransfers(peerId: string, reason = 'Peer disconnected'): void {
    this.pendingRequests.get(peerId)?.finish(false)
    this.authenticatedPeers.delete(peerId)
    this.pendingChallenges.delete(peerId)
    this.viewerAuthStatus.delete(peerId)
    this.resolveAuthWaiters(peerId, new Error(reason))

    for (const [reqId, pending] of this.pendingLs.entries()) {
      if (pending.peerId === peerId) {
        window.clearTimeout(pending.timeout)
        this.pendingLs.delete(reqId)
        this.partialLs.delete(reqId)
        pending.reject(new Error(reason))
      }
    }
    for (const [reqId, pending] of this.pendingMeta.entries()) {
      if (pending.peerId === peerId) {
        window.clearTimeout(pending.timeout)
        this.pendingMeta.delete(reqId)
        pending.reject(new Error(reason))
      }
    }
    for (const [reqId, pending] of this.pendingVideoProbe.entries()) {
      if (pending.peerId === peerId) {
        window.clearTimeout(pending.timeout)
        this.pendingVideoProbe.delete(reqId)
        pending.reject(new Error(reason))
      }
    }
    for (const [reqId, pending] of this.pendingVideoThumb.entries()) {
      if (pending.peerId === peerId) {
        window.clearTimeout(pending.timeout)
        this.pendingVideoThumb.delete(reqId)
        pending.reject(new Error(reason))
      }
    }
    for (const incoming of [...this.activeIncoming.values()]) {
      if (incoming.peerId === peerId) {
        this.failIncoming(incoming, new Error(reason), false)
      }
    }
    for (const transfer of this.activeHostTransfers.values()) {
      if (transfer.peerId === peerId) {
        transfer.cancelled = true
      }
    }
  }

  public cancelAll(): void {
    for (const entry of this.pendingRequests.values()) entry.finish(false)
    for (const [reqId, pending] of this.pendingLs.entries()) {
      window.clearTimeout(pending.timeout)
      pending.reject(new Error('Connection closed'))
      this.pendingLs.delete(reqId)
      this.partialLs.delete(reqId)
    }
    for (const [reqId, pending] of this.pendingMeta.entries()) {
      window.clearTimeout(pending.timeout)
      pending.reject(new Error('Connection closed'))
      this.pendingMeta.delete(reqId)
    }
    for (const [reqId, pending] of this.pendingVideoProbe.entries()) {
      window.clearTimeout(pending.timeout)
      pending.reject(new Error('Connection closed'))
      this.pendingVideoProbe.delete(reqId)
    }
    for (const [reqId, pending] of this.pendingVideoThumb.entries()) {
      window.clearTimeout(pending.timeout)
      pending.reject(new Error('Connection closed'))
      this.pendingVideoThumb.delete(reqId)
    }
    for (const incoming of [...this.activeIncoming.values()]) {
      this.failIncoming(incoming, new Error('Connection closed'), false)
    }
    for (const transfer of this.activeHostTransfers.values()) {
      transfer.cancelled = true
    }
    for (const peerId of this.viewerAuthWaiters.keys()) {
      this.resolveAuthWaiters(peerId, new Error('Connection closed'))
    }
    this.authenticatedPeers.clear()
    this.pendingChallenges.clear()
    this.viewerAuthStatus.clear()
  }

  private resetInactivityTimer(incoming: ActiveIncomingFile): void {
    if (incoming.settled) return
    window.clearTimeout(incoming.timeout)
    incoming.timeout = window.setTimeout(
      () => this.failIncoming(incoming, new Error('File transfer timed out')),
      TRANSFER_TIMEOUT_MS
    )
  }
}
