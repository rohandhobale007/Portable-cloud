import {
  BrowseControlFrame,
  BrowseFileMetaResponse,
  BrowseVideoProbeResponse,
  BrowseVideoThumbResponse,
  BrowseVideoPreviewResponse,
  BrowsePhotoThumbResponse
} from './types'
import { FileItem } from '../data/FileItem'
import { PeerManager } from './peers'
import {
  decryptChunk,
  DecryptKey,
  encryptAuthProof,
  deriveKeyWrapKey,
  unwrapRoomKeyHex,
  unwrapRoomKeyHexWithBytes,
  importKeyFromHex,
  IncrementalSha256
} from './crypto'
import { generateX25519KeyPair, deriveX25519WrapKeyBytes, hexToBytes, sha256HexSync } from './x25519'
import { getMobileMemoryLimitBytes, getMobileMemoryLimitMb } from './config'
import { MobileDownloadSink } from './disk-sink'

const CHUNK_SIZE = 16384
const TRANSFER_TIMEOUT_MS = 30000
const LS_TIMEOUT_MS = 20000
const MAX_LS_REASSEMBLED_CHARS = 24 * 1024 * 1024
const MAX_LS_PARTS = 4096

interface PendingRequest<T> {
  resolve: (value: T) => void
  reject: (reason?: Error) => void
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
  const payload = { ts: new Date().toISOString(), side: 'mobile', event, ...details }
  if (level === 'error') console.error('[BrowseProtocol]', payload)
  else if (level === 'warn') console.warn('[BrowseProtocol]', payload)
  else console.info('[BrowseProtocol]', payload)
}

interface ActiveIncomingFile {
  reqId: number
  peerId: string
  size: number
  totalChunks: number
  noncePrefix: Uint8Array
  receivedChunks: Uint8Array[]
  receivedBytes: number
  started: boolean
  fileEnded: boolean
  settled: boolean
  hasher: IncrementalSha256
  sink: MobileDownloadSink | null
  fileName: string
  mimeType: string
  resolveDone: (blob: Blob | null) => void
  reject: (err: Error) => void
  onProgress?: (progress0to1: number, receivedBytes: number) => void
  inactivityTimer: number
  nextSeq: number
  expectedSha256: string
  controlChain: Promise<void>
  cleanupAbort?: () => void
}

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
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

  private authStatus = new Map<string, 'pending' | 'ok' | 'error'>()
  private authWaiters = new Map<
    string,
    Array<{ resolve: () => void; reject: (err: Error) => void; timer: number }>
  >()
  private pendingKeyExchange = new Map<
    string,
    {
      x25519PrivateKey?: Uint8Array
      ecdhPrivateKey?: CryptoKey
      challenge: { nonce: string; roomId: string; peerId: string }
    }
  >()
  private onDriveRemoved?: (deviceId: string, deviceName: string, reason?: string) => void
  private keyCommitment?: string

  constructor(
    private peerManager: PeerManager,
    private key: DecryptKey | null,
    private roomId = '',
    private shortCode = '',
    onDriveRemoved?: (deviceId: string, deviceName: string, reason?: string) => void,
    keyCommitment = ''
  ) {
    this.onDriveRemoved = onDriveRemoved
    this.keyCommitment = keyCommitment ? keyCommitment.toLowerCase() : undefined
  }

  private ensurePeerAuthenticated(peerId: string): Promise<void> {
    const status = this.authStatus.get(peerId)
    if (status === 'ok') return Promise.resolve()
    if (status === 'error') return Promise.reject(new Error('Room key authentication failed'))

    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        const list = this.authWaiters.get(peerId) || []
        this.authWaiters.set(
          peerId,
          list.filter((w) => w.resolve !== resolve)
        )
        reject(new Error('Room key verification timed out'))
      }, 12000)

      const waiters = this.authWaiters.get(peerId) || []
      waiters.push({ resolve, reject, timer })
      this.authWaiters.set(peerId, waiters)
    })
  }

  private resolveAuthWaiters(peerId: string, err?: Error): void {
    const waiters = this.authWaiters.get(peerId)
    if (!waiters) return
    this.authWaiters.delete(peerId)
    for (const waiter of waiters) {
      window.clearTimeout(waiter.timer)
      if (err) waiter.reject(err)
      else waiter.resolve()
    }
  }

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

    if (frame.t === 'auth-challenge') {
      if (!channel) return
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
          this.pendingKeyExchange.set(peerId, {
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
        this.authStatus.set(peerId, 'error')
        this.resolveAuthWaiters(peerId, err instanceof Error ? err : new Error('Auth handshake failed'))
      }
      return
    }

    if (frame.t === 'key-res') {
      if (!channel) return
      const pendingExchange = this.pendingKeyExchange.get(peerId)
      this.pendingKeyExchange.delete(peerId)
      try {
        if (!pendingExchange || !this.shortCode) {
          throw new Error('Unexpected key exchange response')
        }
        if (typeof frame.iv !== 'string' || typeof frame.wrappedKey !== 'string') {
          throw new Error('Malformed key exchange response')
        }
        const contextInfo = `${this.roomId}:${this.shortCode}`
        let rawKeyHex: string
        if (
          typeof frame.x25519Pub === 'string' &&
          /^[0-9a-f]{64}$/i.test(frame.x25519Pub) &&
          pendingExchange.x25519PrivateKey
        ) {
          const wrapKeyBytes = deriveX25519WrapKeyBytes(
            pendingExchange.x25519PrivateKey,
            frame.x25519Pub,
            contextInfo
          )
          rawKeyHex = unwrapRoomKeyHexWithBytes(wrapKeyBytes, frame.iv, frame.wrappedKey, contextInfo)
        } else if (frame.pubJwk && pendingExchange.ecdhPrivateKey) {
          const wrapKey = await deriveKeyWrapKey(
            pendingExchange.ecdhPrivateKey,
            frame.pubJwk,
            contextInfo
          )
          rawKeyHex = await unwrapRoomKeyHex(wrapKey, frame.iv, frame.wrappedKey, contextInfo)
        } else {
          throw new Error('Malformed key exchange response')
        }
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
        this.authStatus.set(peerId, 'error')
        this.resolveAuthWaiters(peerId, err instanceof Error ? err : new Error('Secure key exchange failed'))
      }
      return
    }

    if (frame.t === 'drive-removed') {
      this.onDriveRemoved?.(frame.deviceId, frame.deviceName, frame.reason)
      return
    }

    if (frame.t === 'auth-ok') {
      this.authStatus.set(peerId, 'ok')
      this.resolveAuthWaiters(peerId)
      return
    }

    if (frame.t === 'auth-error') {
      this.authStatus.set(peerId, 'error')
      this.resolveAuthWaiters(peerId, new Error(frame.message || 'Room key verification failed'))
      return
    }

    if (frame.t === 'ls-preparing') {
      const pending = this.pendingLs.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        this.resetLsTimeout(frame.reqId, pending)
        logBrowseEvent('info', 'ls_preparing', {
          reqId: frame.reqId,
          peerId,
          path: pending.path,
          channelState: channel?.readyState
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
          window.clearTimeout(pending.timeout)
          this.pendingLs.delete(frame.reqId)
          const parsed = JSON.parse(state.parts.join('')) as {
            t?: string
            reqId?: number
            items?: FileItem[]
            error?: string
          }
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
        window.clearTimeout(pending.timeout)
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
        window.clearTimeout(pending.timeout)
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
        window.clearTimeout(pending.timeout)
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
        window.clearTimeout(pending.timeout)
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
        window.clearTimeout(pending.timeout)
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
        window.clearTimeout(pending.timeout)
        this.pendingVideoPreview.delete(frame.reqId)
        pending.resolve(frame)
      }
      return
    }

    if (frame.t === 'photo-thumb-res') {
      const pending = this.pendingPhotoThumb.get(frame.reqId)
      if (pending && pending.peerId === peerId) {
        window.clearTimeout(pending.timeout)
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
            const maxMemoryBytes = getMobileMemoryLimitBytes()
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
              throw new Error('Host sent invalid file metadata.')
            }
            if (!incoming.sink && frame.size > maxMemoryBytes) {
              const limitMb = getMobileMemoryLimitMb()
              throw new Error(
                `This file (${formatMb(frame.size)}) exceeds the ${limitMb} MB in-memory browser limit because direct disk streaming is unavailable in this browser or non-HTTPS context. Adjust the limit in Settings or use HTTPS / the desktop app.`
              )
            }
            if (incoming.sink) {
              await incoming.sink.configure(frame.size)
            }
            incoming.size = frame.size
            incoming.totalChunks = frame.totalChunks
            incoming.noncePrefix = new Uint8Array(
              frame.noncePrefix.match(/../g)?.map((h) => parseInt(h, 16)) || []
            )
            incoming.expectedSha256 = frame.sha256.toLowerCase()
            incoming.started = true
          } catch (err) {
            await this.cancelTransfer(
              peerId,
              frame.reqId,
              err instanceof Error ? err : new Error('Host sent invalid file metadata.')
            )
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
            window.clearTimeout(incoming.inactivityTimer)
            if (!incoming.started) {
              throw new Error('Transfer ended before file metadata arrived')
            }
            if (
              typeof frame.sha256 !== 'string' ||
              !/^[0-9a-f]{64}$/i.test(frame.sha256) ||
              frame.sha256.toLowerCase() !== incoming.expectedSha256
            ) {
              throw new Error('Host completion hash does not match transfer metadata')
            }
            incoming.fileEnded = true
            await this.finalizeIncomingFile(incoming)
          } catch (err) {
            await this.failIncoming(
              incoming,
              err instanceof Error ? err : new Error('File integrity check failed')
            )
          }
        })
      }
      return
    }

    if (frame.t === 'error') {
      const incoming = this.activeIncoming.get(frame.reqId)
      if (incoming && incoming.peerId === peerId && !incoming.settled) {
        await this.failIncoming(
          incoming,
          new Error(frame.message || frame.code || 'Remote read error'),
          false
        )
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
        const seq = new DataView(rawFrame.buffer, rawFrame.byteOffset, 8).getUint32(4, false)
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

        incoming.hasher.update(plaintext)
        if (incoming.sink) {
          await incoming.sink.write(plaintext)
        } else {
          incoming.receivedChunks.push(plaintext)
        }
        incoming.receivedBytes += plaintext.length
        incoming.nextSeq++

        if (incoming.onProgress && incoming.size > 0) {
          incoming.onProgress(Math.min(incoming.receivedBytes / incoming.size, 1), incoming.receivedBytes)
        }
      } catch (err) {
        await this.failIncoming(
          incoming,
          err instanceof Error ? err : new Error('Decryption failed')
        )
      }
    })
    await incoming.controlChain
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

  public async listDirectory(peerId: string, deviceId: string, path: string): Promise<FileItem[]> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      throw new Error('P2P connection is not ready yet')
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
      throw new Error('P2P connection is not ready yet')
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
    const blob = await this.startFileTransfer(
      peerId,
      deviceId,
      path,
      'range-slice',
      mimeType,
      null,
      undefined,
      signal,
      {
        offset: Math.max(0, Math.floor(offset)),
        length: Math.min(4 * 1024 * 1024, Math.max(1, Math.floor(length))),
        preview
      }
    )
    if (!blob) {
      throw new Error('Unexpected empty range response')
    }
    return blob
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
    const blob = await this.startFileTransfer(
      peerId,
      deviceId,
      path,
      'download',
      mimeType,
      null,
      onProgress,
      signal,
      preview ? { offset: 0, length: 0, preview: true } : undefined
    )
    if (!blob) {
      throw new Error('Unexpected empty blob result')
    }
    return blob
  }

  public async downloadFile(
    peerId: string,
    deviceId: string,
    path: string,
    fileName: string,
    sink: MobileDownloadSink | null,
    onProgress?: (progress0to1: number, receivedBytes: number) => void,
    signal?: AbortSignal
  ): Promise<Blob | null> {
    return this.startFileTransfer(
      peerId,
      deviceId,
      path,
      fileName,
      'application/octet-stream',
      sink,
      onProgress,
      signal
    )
  }

  private async startFileTransfer(
    peerId: string,
    deviceId: string,
    path: string,
    fileName: string,
    mimeType: string,
    sink: MobileDownloadSink | null,
    onProgress?: (progress0to1: number, receivedBytes: number) => void,
    signal?: AbortSignal,
    rangeOpts?: { offset: number; length: number; preview?: boolean }
  ): Promise<Blob | null> {
    const channel = this.peerManager.getChannel(peerId) || this.peerManager.getAnyChannel()
    if (!channel || channel.readyState !== 'open') {
      await sink?.abort()
      throw new Error('P2P connection is not ready')
    }

    try {
      await this.ensurePeerAuthenticated(peerId)
    } catch (err) {
      await sink?.abort()
      throw err
    }

    const reqId = this.nextReqId++

    return new Promise<Blob | null>((resolve, reject) => {
      if (signal?.aborted) {
        if (sink) {
          void sink.abort().finally(() => reject(new Error('Transfer cancelled')))
        } else {
          reject(new Error('Transfer cancelled'))
        }
        return
      }

      const onAbort = (): void => {
        void this.cancelTransfer(peerId, reqId)
      }

      const cleanupAbort = (): void => {
        signal?.removeEventListener('abort', onAbort)
      }

      signal?.addEventListener('abort', onAbort, { once: true })

      const incoming: ActiveIncomingFile = {
        reqId,
        peerId,
        size: 0,
        totalChunks: 0,
        noncePrefix: new Uint8Array(0),
        receivedChunks: [],
        receivedBytes: 0,
        started: false,
        fileEnded: false,
        settled: false,
        hasher: new IncrementalSha256(),
        sink,
        fileName,
        mimeType,
        resolveDone: (blob) => {
          cleanupAbort()
          resolve(blob)
        },
        reject: (err) => {
          cleanupAbort()
          reject(err)
        },
        onProgress,
        inactivityTimer: 0,
        nextSeq: 0,
        expectedSha256: '',
        controlChain: Promise.resolve(),
        cleanupAbort
      }

      this.activeIncoming.set(reqId, incoming)
      this.resetInactivityTimer(incoming)

      const frame: BrowseControlFrame =
        rangeOpts && rangeOpts.length > 0
          ? {
              t: 'file-get',
              reqId,
              deviceId,
              path,
              offset: rangeOpts.offset,
              length: rangeOpts.length,
              ...(rangeOpts.preview ? { preview: true } : {})
            }
          : {
              t: 'file-get',
              reqId,
              deviceId,
              path,
              ...(rangeOpts?.preview ? { preview: true } : {})
            }
      this.peerManager.sendWithBackpressure(channel, JSON.stringify(frame)).catch((err) => {
        void this.failIncoming(
          incoming,
          err instanceof Error ? err : new Error('Failed to request file'),
          false
        )
      })
    })
  }

  public cancelPeerTransfers(peerId: string, reason = 'Peer disconnected'): void {
    this.authStatus.delete(peerId)
    this.pendingKeyExchange.delete(peerId)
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
        void this.failIncoming(incoming, new Error(reason), false)
      }
    }
  }

  public cancelAll(): void {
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
      void this.failIncoming(incoming, new Error('Connection closed'), false)
    }
    for (const peerId of this.authWaiters.keys()) {
      this.resolveAuthWaiters(peerId, new Error('Connection closed'))
    }
    this.authStatus.clear()
    this.pendingKeyExchange.clear()
  }

  private async cancelTransfer(
    peerId: string,
    reqId: number,
    error = new Error('Transfer cancelled')
  ): Promise<void> {
    const incoming = this.activeIncoming.get(reqId)
    if (!incoming || incoming.settled) return
    await this.failIncoming(incoming, error, true)
    void peerId
  }

  private resetInactivityTimer(incoming: ActiveIncomingFile): void {
    if (incoming.settled) return
    if (incoming.inactivityTimer) {
      window.clearTimeout(incoming.inactivityTimer)
    }
    incoming.inactivityTimer = window.setTimeout(() => {
      void this.failIncoming(incoming, new Error('File transfer timed out'))
    }, TRANSFER_TIMEOUT_MS)
  }

  private async finalizeIncomingFile(incoming: ActiveIncomingFile): Promise<void> {
    if (incoming.settled) return
    if (
      !incoming.started ||
      !incoming.fileEnded ||
      incoming.nextSeq !== incoming.totalChunks ||
      incoming.receivedBytes !== incoming.size
    ) {
      throw new Error('Incomplete transfer: chunk count or byte count does not match metadata')
    }

    const actualSha = incoming.hasher.digestHex()
    if (actualSha !== incoming.expectedSha256) {
      throw new Error('File integrity check failed (SHA-256 mismatch)')
    }

    if (incoming.sink) {
      await incoming.sink.commit(incoming.fileName)
      incoming.settled = true
      window.clearTimeout(incoming.inactivityTimer)
      this.activeIncoming.delete(incoming.reqId)
      incoming.receivedChunks = []
      incoming.onProgress?.(1, incoming.receivedBytes)
      incoming.resolveDone(null)
    } else {
      const blob = new Blob(incoming.receivedChunks as unknown as BlobPart[], {
        type: incoming.mimeType
      })
      incoming.settled = true
      window.clearTimeout(incoming.inactivityTimer)
      this.activeIncoming.delete(incoming.reqId)
      incoming.receivedChunks = []
      incoming.onProgress?.(1, incoming.receivedBytes)
      incoming.resolveDone(blob)
    }
  }

  private async failIncoming(
    incoming: ActiveIncomingFile,
    error: Error,
    notifyHost = true
  ): Promise<void> {
    if (incoming.settled) return
    incoming.settled = true
    window.clearTimeout(incoming.inactivityTimer)
    this.activeIncoming.delete(incoming.reqId)
    incoming.receivedChunks = []

    if (notifyHost) {
      const channel = this.peerManager.getChannel(incoming.peerId) || this.peerManager.getAnyChannel()
      if (channel && channel.readyState === 'open') {
        const cancelFrame: BrowseControlFrame = { t: 'file-cancel', reqId: incoming.reqId }
        void this.peerManager.sendWithBackpressure(channel, JSON.stringify(cancelFrame)).catch(() => {})
      }
    }

    if (incoming.sink) {
      await incoming.sink.abort().catch(() => {})
    }

    incoming.reject(error)
  }
}
