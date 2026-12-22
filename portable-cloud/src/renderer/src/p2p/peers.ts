import { SignalingClient } from './signaling'
import { SignalingSignalMessage } from './types'

export interface ConnectionDiagnostics {
  connectionType: 'direct' | 'relayed' | 'unknown'
  iceState: RTCIceConnectionState | 'unknown'
  iceGatheringState: RTCIceGatheringState | 'unknown'
  connectionState: RTCPeerConnectionState | 'unknown'
  localCandidateType?: string
  remoteCandidateType?: string
  transportProtocol?: string
  rttMs?: number | null
  bytesSent?: number
  bytesReceived?: number
  connectDurationMs?: number | null
  failureCount?: number
}

export interface PeerConnectionCallbacks {
  onDataChannelReady: (peerId: string, channel: RTCDataChannel) => void
  onDataChannelClose: (peerId: string) => void
  onBinaryChunk: (peerId: string, data: Uint8Array) => void
  onControlMessage: (peerId: string, text: string) => void
  onConnectionStateChange?: (peerId: string, state: RTCPeerConnectionState) => void
  onIceConnectionStateChange?: (peerId: string, state: RTCIceConnectionState) => void
  onIceGatheringStateChange?: (peerId: string, state: RTCIceGatheringState) => void
}

export class PeerManager {
  private peers: Map<string, RTCPeerConnection> = new Map()
  private dataChannels: Map<string, RTCDataChannel> = new Map()
  private channelPeers: WeakMap<RTCDataChannel, RTCPeerConnection> = new WeakMap()
  private iceCandidateQueues: Map<string, RTCIceCandidateInit[]> = new Map()
  private seenRemoteCandidates: Map<string, Set<string>> = new Map()
  private disconnectTimers: Map<string, number> = new Map()
  private offererPeers: Set<string> = new Set()
  private iceRestartInFlight: Set<string> = new Set()
  private connectStartedAt: Map<string, number> = new Map()
  private connectDurationMs: Map<string, number> = new Map()
  private failureCounts: Map<string, number> = new Map()

  constructor(
    private signaling: SignalingClient,
    private iceServers: RTCIceServer[],
    private callbacks: PeerConnectionCallbacks,
    private iceTransportPolicy: RTCIceTransportPolicy = 'all'
  ) {}

  public getChannel(peerId: string): RTCDataChannel | undefined {
    return this.dataChannels.get(peerId)
  }

  public getAnyChannel(): RTCDataChannel | undefined {
    for (const ch of this.dataChannels.values()) {
      if (ch.readyState === 'open') return ch
    }
    return undefined
  }

  public getConnectedPeerCount(): number {
    let count = 0
    for (const ch of this.dataChannels.values()) {
      if (ch.readyState === 'open') count++
    }
    return count
  }

  /**
   * Connects to a peer by initiating an offer (typically host to joiner, or parent to child).
   */
  public async initiateConnection(targetPeerId: string): Promise<void> {
    const existing = this.peers.get(targetPeerId)
    if (
      existing &&
      (existing.connectionState === 'connected' || existing.connectionState === 'connecting')
    ) {
      return
    }
    const pc = this.createPeerConnection(targetPeerId)
    this.offererPeers.add(targetPeerId)
    // Create the reliable ordered data channel
    const dc = pc.createDataChannel('browse', {
      ordered: true
    })
    this.setupDataChannel(targetPeerId, dc, pc)

    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)

    this.signaling.send({
      t: 'signal',
      to: targetPeerId,
      type: 'offer',
      data: offer
    })
  }

  public async restartPeerIce(peerId: string): Promise<boolean> {
    const pc = this.peers.get(peerId)
    if (!pc || pc.connectionState === 'closed' || this.iceRestartInFlight.has(peerId)) {
      return false
    }
    this.iceRestartInFlight.add(peerId)
    try {
      if (this.offererPeers.has(peerId)) {
        const offer = await pc.createOffer({ iceRestart: true })
        await pc.setLocalDescription(offer)
        this.signaling.send({
          t: 'signal',
          to: peerId,
          type: 'offer',
          data: offer
        })
        return true
      }
      pc.restartIce?.()
      return false
    } catch {
      this.iceRestartInFlight.delete(peerId)
      return false
    }
  }

  /**
   * Handles incoming signaling messages (offer, answer, ICE).
   */
  public async handleSignal(signalMsg: SignalingSignalMessage): Promise<void> {
    const fromPeerId = signalMsg.from
    if (!fromPeerId) return

    let pc = this.peers.get(fromPeerId)

    if (signalMsg.type === 'offer') {
      if (!pc) {
        pc = this.createPeerConnection(fromPeerId)
      }

      await pc.setRemoteDescription(new RTCSessionDescription(signalMsg.data as RTCSessionDescriptionInit))

      // Flush any queued ICE candidates
      const queued = this.iceCandidateQueues.get(fromPeerId) || []
      for (const candidate of queued) {
        await pc.addIceCandidate(new RTCIceCandidate(candidate))
      }
      this.iceCandidateQueues.delete(fromPeerId)

      const answer = await pc.createAnswer()
      await pc.setLocalDescription(answer)

      this.signaling.send({
        t: 'signal',
        to: fromPeerId,
        type: 'answer',
        data: answer
      })
      return
    }

    if (signalMsg.type === 'answer') {
      if (pc) {
        this.iceRestartInFlight.delete(fromPeerId)
        await pc.setRemoteDescription(new RTCSessionDescription(signalMsg.data as RTCSessionDescriptionInit))
        const queued = this.iceCandidateQueues.get(fromPeerId) || []
        for (const candidate of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(candidate))
        }
        this.iceCandidateQueues.delete(fromPeerId)
      }
      return
    }

    if (signalMsg.type === 'ice') {
      const candidateInit = signalMsg.data as RTCIceCandidateInit
      const dedupKey = `${candidateInit?.usernameFragment || ''}|${candidateInit?.candidate || ''}|${candidateInit?.sdpMid || ''}|${candidateInit?.sdpMLineIndex ?? ''}`
      let seen = this.seenRemoteCandidates.get(fromPeerId)
      if (!seen) {
        seen = new Set<string>()
        this.seenRemoteCandidates.set(fromPeerId, seen)
      }
      if (dedupKey && seen.has(dedupKey)) return
      if (dedupKey) seen.add(dedupKey)

      if (pc && pc.remoteDescription && pc.remoteDescription.type) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(candidateInit))
        } catch {
          // ignore candidate error
        }
      } else {
        if (!this.iceCandidateQueues.has(fromPeerId)) {
          this.iceCandidateQueues.set(fromPeerId, [])
        }
        this.iceCandidateQueues.get(fromPeerId)?.push(candidateInit)
      }
      return
    }
  }

  private createPeerConnection(peerId: string): RTCPeerConnection {
    // If existing pc, close it
    // ICE can arrive before the offer. Do not discard that queue when creating
    // the first connection; replacement connections still clear obsolete ICE.
    if (this.peers.has(peerId)) this.closePeer(peerId)

    const pc = new RTCPeerConnection({
      iceServers: this.iceServers,
      iceTransportPolicy: this.iceTransportPolicy,
      iceCandidatePoolSize: 4
    })

    this.peers.set(peerId, pc)
    this.connectStartedAt.set(peerId, Date.now())

    pc.onicecandidate = (event) => {
      if (event.candidate) {
        this.signaling.send({
          t: 'signal',
          to: peerId,
          type: 'ice',
          data: event.candidate.toJSON()
        })
      }
    }

    pc.ondatachannel = (event) => {
      this.setupDataChannel(peerId, event.channel, pc)
    }

    pc.onicegatheringstatechange = () => {
      this.callbacks.onIceGatheringStateChange?.(peerId, pc.iceGatheringState)
    }

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        this.iceRestartInFlight.delete(peerId)
        const started = this.connectStartedAt.get(peerId)
        if (started !== undefined && !this.connectDurationMs.has(peerId)) {
          this.connectDurationMs.set(peerId, Math.max(0, Date.now() - started))
        }
      } else if (pc.iceConnectionState === 'failed') {
        this.failureCounts.set(peerId, (this.failureCounts.get(peerId) || 0) + 1)
      }
      this.callbacks.onIceConnectionStateChange?.(peerId, pc.iceConnectionState)
    }

    pc.onconnectionstatechange = () => {
      this.callbacks.onConnectionStateChange?.(peerId, pc.connectionState)
      const prevTimer = this.disconnectTimers.get(peerId)
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer)
        this.disconnectTimers.delete(peerId)
      }
      if (pc.connectionState === 'connected') {
        this.iceRestartInFlight.delete(peerId)
        const started = this.connectStartedAt.get(peerId)
        if (started !== undefined && !this.connectDurationMs.has(peerId)) {
          this.connectDurationMs.set(peerId, Math.max(0, Date.now() - started))
        }
      } else if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (pc.connectionState === 'failed') {
          this.failureCounts.set(peerId, (this.failureCounts.get(peerId) || 0) + 1)
        }
        this.closePeer(peerId)
      } else if (pc.connectionState === 'disconnected') {
        void this.restartPeerIce(peerId)
        const timer = window.setTimeout(() => {
          this.disconnectTimers.delete(peerId)
          if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
            this.closePeer(peerId)
          }
        }, 8000)
        this.disconnectTimers.set(peerId, timer)
      }
    }

    return pc
  }

  private setupDataChannel(peerId: string, dc: RTCDataChannel, pc?: RTCPeerConnection): void {
    if (pc) {
      this.channelPeers.set(dc, pc)
    }
    dc.binaryType = 'arraybuffer'
    dc.bufferedAmountLowThreshold = 524288

    dc.onopen = () => {
      this.dataChannels.set(peerId, dc)
      this.callbacks.onDataChannelReady(peerId, dc)
    }

    dc.onclose = () => {
      this.dataChannels.delete(peerId)
      this.callbacks.onDataChannelClose(peerId)
    }

    dc.onerror = () => {
      this.dataChannels.delete(peerId)
      this.callbacks.onDataChannelClose(peerId)
    }

    dc.onmessage = (event) => {
      if (typeof event.data === 'string') {
        this.callbacks.onControlMessage(peerId, event.data)
      } else if (event.data instanceof ArrayBuffer) {
        this.callbacks.onBinaryChunk(peerId, new Uint8Array(event.data))
      }
    }
  }

  public getMaxMessageSize(channel: RTCDataChannel): number {
    const pc = this.channelPeers.get(channel)
    const sctpMax = pc?.sctp?.maxMessageSize
    if (typeof sctpMax === 'number' && Number.isFinite(sctpMax) && sctpMax > 0) {
      return sctpMax
    }
    return 65536
  }

  /**
   * Sends data with backpressure control (waits if buffer > 2 MiB and aborts cleanly if channel closes).
   */
  public async sendWithBackpressure(channel: RTCDataChannel, data: string | ArrayBufferView): Promise<void> {
    if (channel.readyState !== 'open') {
      throw new Error('Data channel is not open')
    }

    const byteSize = typeof data === 'string' ? new TextEncoder().encode(data).byteLength : data.byteLength
    const maxMsg = this.getMaxMessageSize(channel)
    if (byteSize > maxMsg) {
      throw new Error(`Data channel message (${byteSize} bytes) exceeds peer maxMessageSize (${maxMsg} bytes)`)
    }

    while (channel.bufferedAmount > 2097152) {
      if (channel.readyState !== 'open') {
        throw new Error('Data channel closed during transfer')
      }
      await new Promise<void>((resolve, reject) => {
        const cleanup = (): void => {
          window.clearTimeout(timeout)
          channel.removeEventListener('bufferedamountlow', onLow)
          channel.removeEventListener('close', onClose)
          channel.removeEventListener('error', onClose)
        }
        const onLow = (): void => {
          cleanup()
          resolve()
        }
        const onClose = (): void => {
          cleanup()
          reject(new Error('Data channel closed during transfer'))
        }
        const timeout = window.setTimeout(() => {
          cleanup()
          reject(new Error('Data channel backpressure timed out'))
        }, 15000)

        channel.addEventListener('bufferedamountlow', onLow)
        channel.addEventListener('close', onClose)
        channel.addEventListener('error', onClose)
      })
    }

    if (channel.readyState !== 'open') {
      throw new Error('Data channel is not open')
    }

    // @ts-expect-error -- Electron/DOM lib types differ on ArrayBufferView<ArrayBufferLike> vs ArrayBuffer
    channel.send(data)
  }

  public closePeer(peerId: string): void {
    const timer = this.disconnectTimers.get(peerId)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      this.disconnectTimers.delete(peerId)
    }

    const dc = this.dataChannels.get(peerId)
    if (dc) {
      try { dc.close() } catch { /* ignore */ }
      this.dataChannels.delete(peerId)
      this.callbacks.onDataChannelClose(peerId)
    }

    const pc = this.peers.get(peerId)
    if (pc) {
      try { pc.close() } catch { /* ignore */ }
      this.peers.delete(peerId)
    }
    this.iceCandidateQueues.delete(peerId)
    this.seenRemoteCandidates.delete(peerId)
    this.offererPeers.delete(peerId)
    this.iceRestartInFlight.delete(peerId)
    this.connectStartedAt.delete(peerId)
  }

  public closeAll(): void {
    for (const peerId of [...this.peers.keys()]) {
      this.closePeer(peerId)
    }
  }

  public async getConnectionDiagnostics(peerId: string): Promise<ConnectionDiagnostics> {
    const pc = this.peers.get(peerId)
    if (!pc) {
      return {
        connectionType: 'unknown',
        iceState: 'unknown',
        iceGatheringState: 'unknown',
        connectionState: 'unknown',
        rttMs: null,
        connectDurationMs: this.connectDurationMs.get(peerId) ?? null,
        failureCount: this.failureCounts.get(peerId) || 0
      }
    }

    const result: ConnectionDiagnostics = {
      connectionType: 'unknown',
      iceState: pc.iceConnectionState,
      iceGatheringState: pc.iceGatheringState,
      connectionState: pc.connectionState,
      rttMs: null,
      connectDurationMs: this.connectDurationMs.get(peerId) ?? null,
      failureCount: this.failureCounts.get(peerId) || 0
    }

    try {
      const stats = await pc.getStats()
      let selectedPair: Record<string, unknown> | undefined
      const localCandidates = new Map<string, Record<string, unknown>>()
      const remoteCandidates = new Map<string, Record<string, unknown>>()

      stats.forEach((report) => {
        if (report.type === 'local-candidate') {
          localCandidates.set(report.id, report as unknown as Record<string, unknown>)
        } else if (report.type === 'remote-candidate') {
          remoteCandidates.set(report.id, report as unknown as Record<string, unknown>)
        } else if (report.type === 'transport' && typeof report.selectedCandidatePairId === 'string') {
          const pair = stats.get(report.selectedCandidatePairId)
          if (pair) {
            selectedPair = pair as unknown as Record<string, unknown>
          }
        }
      })

      if (!selectedPair) {
        stats.forEach((report) => {
          const rec = report as unknown as Record<string, unknown>
          if (
            report.type === 'candidate-pair' &&
            (rec.nominated === true || rec.selected === true || rec.state === 'succeeded')
          ) {
            if (!selectedPair || rec.nominated === true) {
              selectedPair = rec
            }
          }
        })
      }

      if (selectedPair) {
        const local =
          typeof selectedPair.localCandidateId === 'string'
            ? localCandidates.get(selectedPair.localCandidateId)
            : undefined
        const remote =
          typeof selectedPair.remoteCandidateId === 'string'
            ? remoteCandidates.get(selectedPair.remoteCandidateId)
            : undefined
        const localType = typeof local?.candidateType === 'string' ? local.candidateType : undefined
        const remoteType = typeof remote?.candidateType === 'string' ? remote.candidateType : undefined
        const protocol = typeof local?.protocol === 'string' ? local.protocol : undefined
        result.localCandidateType = localType
        result.remoteCandidateType = remoteType
        result.transportProtocol = protocol
        if (typeof selectedPair.currentRoundTripTime === 'number' && Number.isFinite(selectedPair.currentRoundTripTime)) {
          result.rttMs = Math.round(selectedPair.currentRoundTripTime * 1000)
        }
        if (typeof selectedPair.bytesSent === 'number') {
          result.bytesSent = selectedPair.bytesSent
        }
        if (typeof selectedPair.bytesReceived === 'number') {
          result.bytesReceived = selectedPair.bytesReceived
        }
        if (localType === 'relay' || remoteType === 'relay') {
          result.connectionType = 'relayed'
        } else if (localType || remoteType) {
          result.connectionType = 'direct'
        }
      }
    } catch {
      // getStats may fail while closing
    }

    return result
  }
}

