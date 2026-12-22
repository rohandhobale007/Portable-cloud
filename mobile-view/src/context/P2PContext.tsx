import {
  createContext,
  useContext,
  useState,
  useRef,
  useCallback,
  useEffect,
  ReactNode,
  type ReactElement
} from 'react'
import { RemoteDevice } from '../data/Device'
import { FileItem } from '../data/FileItem'
import { SignalingClient } from '../p2p/signaling'
import { PeerManager } from '../p2p/peers'
import { BrowseProtocol } from '../p2p/browse-protocol'
import { resolveJoinInput, PasswordRequiredError, RoomLookupError } from '../p2p/room-code'
import {
  getCloudflareSignalingUrl,
  setCloudflareSignalingUrl as saveSignalingUrl,
  fetchIceServersWithStatus,
  validateSignalingConfig,
  SignalingConfigValidation
} from '../p2p/config'
import {
  cleanupStaleOpfsTempFiles,
  tryCreateOpfsSink,
  tryCreatePickerSink,
  MobileDownloadSink
} from '../p2p/disk-sink'

export type ConnectionStage =
  | 'idle'
  | 'validating'
  | 'finding_host'
  | 'connecting'
  | 'securing'
  | 'authenticating'
  | 'loading_files'
  | 'connected'
  | 'interrupted'
  | 'reconnecting'
  | 'reconnection_failed'
  | 'host_offline'
  | 'storage_disconnected'
  | 'expired'
  | 'revoked'
  | 'error'

export type DownloadState =
  | 'waiting'
  | 'connecting'
  | 'downloading'
  | 'verifying'
  | 'completed'
  | 'failed'
  | 'cancelled'

export interface ActiveDownload {
  id: string
  fileKey: string
  name: string
  state: DownloadState
  progress: number
  receivedBytes: number
  totalBytes: number
  speedBps: number
  etaSeconds: number | null
}

export interface TransferHistoryEntry {
  id: string
  name: string
  size: number
  status: 'completed' | 'failed' | 'cancelled'
  ts: number
  error?: string
}

export interface P2PContextType {
  isConnected: boolean
  isConnecting: boolean
  dataChannelReady: boolean
  connectionStage: ConnectionStage
  connectionType: 'direct' | 'relayed' | 'unknown'
  iceState: string
  iceGatheringState: string
  localCandidateType: string | null
  remoteCandidateType: string | null
  transportProtocol: string | null
  rttMs: number | null
  connectDurationMs: number | null
  failureCount: number
  dataChannelState: string
  recoveryAttempt: number
  turnActive: boolean
  passwordRequired: boolean
  roomCode: string | null
  remoteDevices: RemoteDevice[]
  signalingUrl: string
  setSignalingUrl: (url: string) => void
  configValidation: SignalingConfigValidation
  statusText: string
  errorText: string | null
  lastTransferSpeedBps: number
  lastActivityAt: number | null
  activeDownloads: ActiveDownload[]
  transferHistory: TransferHistoryEntry[]
  clearTransferHistory: () => void
  recentFiles: FileItem[]
  recordRecentFile: (file: FileItem) => void
  favoriteKeys: string[]
  isFavorite: (deviceId: string, path: string) => boolean
  toggleFavorite: (deviceId: string, path: string) => void
  cancelDownload: (downloadId: string) => void
  exportSanitizedDiagnostics: () => string
  joinRoom: (code: string, password?: string) => Promise<void>
  reconnectNow: () => Promise<void>
  leaveRoom: () => void
  browseRemoteDirectory: (device: RemoteDevice, dirPath: string) => Promise<FileItem[]>
  probeRemoteVideo: (
    device: RemoteDevice,
    filePath: string
  ) => Promise<import('../p2p/types').BrowseVideoProbeResponse>
  prepareRemoteVideoPreview: (
    device: RemoteDevice,
    filePath: string
  ) => Promise<import('../p2p/types').BrowseVideoPreviewResponse>
  getRemoteVideoThumbnail: (device: RemoteDevice, filePath: string, signal?: AbortSignal) => Promise<string | null>
  getRemotePhotoThumbnail: (
    device: RemoteDevice,
    filePath: string,
    size?: 'sm' | 'md',
    signal?: AbortSignal
  ) => Promise<string | null>
  getRemoteFileRange: (
    device: RemoteDevice,
    filePath: string,
    offset: number,
    length: number,
    mimeType?: string,
    signal?: AbortSignal,
    preview?: boolean
  ) => Promise<Blob>
  getRemoteFileBlob: (
    device: RemoteDevice,
    filePath: string,
    mimeType?: string,
    onProgress?: (p: number) => void,
    signal?: AbortSignal,
    preview?: boolean
  ) => Promise<Blob>
  downloadRemoteFile: (
    device: RemoteDevice,
    file: FileItem,
    onProgress?: (p: number) => void,
    options?: { allowDuplicate?: boolean }
  ) => Promise<void>
}

const P2PContext = createContext<P2PContextType | undefined>(undefined)

const MAX_CONCURRENT_TRANSFERS = 3
const MAX_CACHED_BLOBS = 80
const MAX_CACHED_BLOB_BYTES = 64 * 1024 * 1024
const RECONNECT_BACKOFF_MS = [1500, 3000, 6000, 12000]

function classifyFriendlyError(err: unknown): { stage: ConnectionStage; message: string; fatal: boolean } {
  const errCode = err instanceof RoomLookupError ? err.code : ''
  const raw = err instanceof Error ? err.message : String(err || '')
  const lower = raw.toLowerCase()

  if (err instanceof PasswordRequiredError || lower.includes('password')) {
    return { stage: 'error', message: raw || 'Access password required.', fatal: true }
  }
  if (errCode === 'NOT_FOUND' || errCode === 'INVALID_CODE') {
    return { stage: 'error', message: raw, fatal: true }
  }
  if (errCode === 'HOST_OFFLINE') {
    return {
      stage: 'host_offline',
      message: 'The owner is currently offline. Ask them to turn on Portable Cloud.',
      fatal: true
    }
  }
  if (errCode === 'REVOKED' || lower.includes('stopped by the owner') || lower.includes('revoked') || lower.includes('disconnected by host')) {
    return { stage: 'revoked', message: 'This sharing session has been stopped by the owner.', fatal: true }
  }
  if (errCode === 'EXPIRED' || lower.includes('expired')) {
    return { stage: 'expired', message: 'This sharing code has expired.', fatal: true }
  }
  if (
    lower.includes('no host') ||
    lower.includes('currently offline') ||
    lower.includes('host closed') ||
    lower.includes('host went offline')
  ) {
    return {
      stage: 'host_offline',
      message: 'The owner is currently offline. Ask them to turn on Portable Cloud.',
      fatal: true
    }
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('unable to contact')) {
    return {
      stage: 'error',
      message: 'Unable to contact the signaling server. Check your internet connection and try again.',
      fatal: false
    }
  }
  if (lower.includes('decrypt') || lower.includes('operationerror') || lower.includes('key exchange')) {
    return {
      stage: 'error',
      message: 'Secure connection could not be established. Please verify the code and reconnect.',
      fatal: true
    }
  }
  return {
    stage: 'error',
    message: raw || 'Unable to connect. Check your network and try again.',
    fatal: false
  }
}

export function P2PProvider({ children }: { children: ReactNode }): ReactElement {
  const [isConnected, setIsConnected] = useState(false)
  const [isConnecting, setIsConnecting] = useState(false)
  const [dataChannelReady, setDataChannelReady] = useState(false)
  const [connectionStage, setConnectionStage] = useState<ConnectionStage>('idle')
  const [connectionType, setConnectionType] = useState<'direct' | 'relayed' | 'unknown'>('unknown')
  const [iceState, setIceState] = useState('new')
  const [iceGatheringState, setIceGatheringState] = useState('new')
  const [localCandidateType, setLocalCandidateType] = useState<string | null>(null)
  const [remoteCandidateType, setRemoteCandidateType] = useState<string | null>(null)
  const [transportProtocol, setTransportProtocol] = useState<string | null>(null)
  const [rttMs, setRttMs] = useState<number | null>(null)
  const [connectDurationMs, setConnectDurationMs] = useState<number | null>(null)
  const [failureCount, setFailureCount] = useState(0)
  const [dataChannelState, setDataChannelState] = useState('closed')
  const [recoveryAttempt, setRecoveryAttempt] = useState(0)
  const [turnActive, setTurnActive] = useState(false)
  const [passwordRequired, setPasswordRequired] = useState(false)
  const [roomCode, setRoomCode] = useState<string | null>(null)
  const [remoteDevices, setRemoteDevices] = useState<RemoteDevice[]>([])
  const [signalingUrl, setSignalingUrlState] = useState<string>(getCloudflareSignalingUrl())
  const [statusText, setStatusText] = useState('Disconnected')
  const [errorText, setErrorText] = useState<string | null>(null)
  const [lastTransferSpeedBps, setLastTransferSpeedBps] = useState(0)
  const [lastActivityAt, setLastActivityAt] = useState<number | null>(null)
  const [activeDownloads, setActiveDownloads] = useState<ActiveDownload[]>([])
  const [transferHistory, setTransferHistory] = useState<TransferHistoryEntry[]>([])
  const [recentFiles, setRecentFiles] = useState<FileItem[]>([])
  const [favoriteKeys, setFavoriteKeys] = useState<string[]>([])

  const signalingRef = useRef<SignalingClient | null>(null)
  const peerManagerRef = useRef<PeerManager | null>(null)
  const browseProtocolRef = useRef<BrowseProtocol | null>(null)
  const handshakeTimerRef = useRef<number | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const downloadControllersRef = useRef<Map<string, AbortController>>(new Map())

  const lastCredentialsRef = useRef<{ code: string; password?: string } | null>(null)
  const manualLeaveRef = useRef(false)
  const reconnectingRef = useRef(false)
  const recoveryCountRef = useRef(0)
  const connectGenRef = useRef(0)
  const fatalStopRef = useRef(false)

  const blobCacheRef = useRef<Map<string, Blob>>(new Map())
  const blobCacheBytesRef = useRef(0)
  const thumbCacheRef = useRef<Map<string, string | null>>(new Map())
  const thumbInflightRef = useRef<Map<string, Promise<string | null>>>(new Map())
  const activeTransfersRef = useRef(0)
  const transferQueueRef = useRef<Array<() => void>>([])
  const activeDownloadsRef = useRef<ActiveDownload[]>([])
  const pendingDownloadKeysRef = useRef<Set<string>>(new Set())
  const recentDownloadClicksRef = useRef<Map<string, number>>(new Map())
  const inflightDownloadPromisesRef = useRef<Map<string, Promise<void>>>(new Map())

  useEffect(() => {
    activeDownloadsRef.current = activeDownloads
  }, [activeDownloads])

  const configValidation = validateSignalingConfig(signalingUrl)

  const runQueuedTransfer = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
      const execute = (): void => {
        activeTransfersRef.current += 1
        task()
          .then(resolve, reject)
          .finally(() => {
            activeTransfersRef.current -= 1
            const next = transferQueueRef.current.shift()
            if (next) next()
          })
      }

      if (activeTransfersRef.current < MAX_CONCURRENT_TRANSFERS) {
        execute()
      } else {
        transferQueueRef.current.push(execute)
      }
    })
  }, [])

  const setSignalingUrl = useCallback((url: string) => {
    const normalized = saveSignalingUrl(url)
    setSignalingUrlState(normalized)
  }, [])

  const clearTimers = useCallback(() => {
    if (handshakeTimerRef.current !== null) {
      window.clearTimeout(handshakeTimerRef.current)
      handshakeTimerRef.current = null
    }
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current)
      reconnectTimerRef.current = null
    }
  }, [])

  const teardownSocketsOnly = useCallback(() => {
    clearTimers()
    for (const ctrl of downloadControllersRef.current.values()) {
      ctrl.abort()
    }
    downloadControllersRef.current.clear()
    activeDownloadsRef.current = []
    pendingDownloadKeysRef.current.clear()
    recentDownloadClicksRef.current.clear()
    inflightDownloadPromisesRef.current.clear()
    setActiveDownloads([])
    transferQueueRef.current = []
    activeTransfersRef.current = 0

    if (browseProtocolRef.current) {
      browseProtocolRef.current.cancelAll()
      browseProtocolRef.current = null
    }
    if (peerManagerRef.current) {
      peerManagerRef.current.closeAll()
      peerManagerRef.current = null
    }
    if (signalingRef.current) {
      signalingRef.current.close()
      signalingRef.current = null
    }
  }, [clearTimers])

  const cleanupConnections = useCallback(() => {
    teardownSocketsOnly()
    blobCacheRef.current.clear()
    blobCacheBytesRef.current = 0
    thumbCacheRef.current.clear()
    thumbInflightRef.current.clear()
    setIsConnected(false)
    setIsConnecting(false)
    setDataChannelReady(false)
    setConnectionStage('idle')
    setConnectionType('unknown')
    setIceState('new')
    setDataChannelState('closed')
    setRecoveryAttempt(0)
    setTurnActive(false)
    setRoomCode(null)
    setRemoteDevices([])
    setRecentFiles([])
    setFavoriteKeys([])
    setStatusText('Disconnected')
  }, [teardownSocketsOnly])

  const recordRecentFile = useCallback((file: FileItem) => {
    if (file.type === 'folder') return
    setRecentFiles((prev) => [file, ...prev.filter((f) => f.path !== file.path)].slice(0, 20))
  }, [])

  const isFavorite = useCallback(
    (deviceId: string, path: string) => favoriteKeys.includes(`${deviceId}:${path}`),
    [favoriteKeys]
  )

  const toggleFavorite = useCallback((deviceId: string, path: string) => {
    const key = `${deviceId}:${path}`
    setFavoriteKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    )
  }, [])

  const clearTransferHistory = useCallback(() => {
    setTransferHistory([])
  }, [])

  const cancelDownload = useCallback((downloadId: string) => {
    const ctrl = downloadControllersRef.current.get(downloadId)
    if (ctrl) {
      ctrl.abort()
      downloadControllersRef.current.delete(downloadId)
    }
  }, [])

  const joinRoomInternalRef = useRef<
    ((code: string, password?: string, isReconnect?: boolean, forceRelay?: boolean) => Promise<void>) | null
  >(null)

  const scheduleAutoReconnect = useCallback(
    (reason: string) => {
      if (manualLeaveRef.current || fatalStopRef.current || reconnectingRef.current) return
      const creds = lastCredentialsRef.current
      if (!creds) return
      if (recoveryCountRef.current >= RECONNECT_BACKOFF_MS.length) {
        setIsConnecting(false)
        setConnectionStage('reconnection_failed')
        setErrorText(`Reconnection failed (${reason}). Check your network and tap Retry.`)
        setStatusText('Reconnection failed')
        return
      }
      reconnectingRef.current = true
      const attemptIdx = recoveryCountRef.current
      recoveryCountRef.current += 1
      const delayMs = RECONNECT_BACKOFF_MS[attemptIdx]
      setRecoveryAttempt(recoveryCountRef.current)
      setConnectionStage('reconnecting')
      setStatusText(`Reconnecting… (${recoveryCountRef.current}/${RECONNECT_BACKOFF_MS.length})`)
      setDataChannelReady(false)
      setDataChannelState('closed')

      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null
        reconnectingRef.current = false
        if (manualLeaveRef.current || fatalStopRef.current) return
        void joinRoomInternalRef.current?.(creds.code, creds.password, true).catch(() => {
          // joinRoomInternal already handles further backoff or final error state
        })
      }, delayMs)
    },
    []
  )

  const joinRoomInternal = useCallback(
    async (code: string, password?: string, isReconnect = false, forceRelay = false): Promise<void> => {
      const gen = ++connectGenRef.current
      teardownSocketsOnly()
      manualLeaveRef.current = false
      fatalStopRef.current = false
      lastCredentialsRef.current = { code, password }

      if (!isReconnect && !forceRelay) {
        recoveryCountRef.current = 0
        setRecoveryAttempt(0)
        blobCacheRef.current.clear()
        blobCacheBytesRef.current = 0
        setRemoteDevices([])
        setLocalCandidateType(null)
        setRemoteCandidateType(null)
        setTransportProtocol(null)
        setRttMs(null)
        setConnectDurationMs(null)
      }

      setErrorText(null)
      setPasswordRequired(false)
      setIsConnecting(true)
      setIceGatheringState('new')
      setConnectionStage(isReconnect ? 'reconnecting' : 'validating')
      setStatusText(
        forceRelay
          ? 'Establishing secure connection...'
          : isReconnect
          ? `Reconnecting... (${recoveryCountRef.current}/${RECONNECT_BACKOFF_MS.length})`
          : 'Connecting...'
      )

      try {
        const resolved = await resolveJoinInput(signalingUrl, code, password)
        if (gen !== connectGenRef.current) return

        setConnectionStage('finding_host')
        setStatusText('Finding host…')
        const iceResult = await fetchIceServersWithStatus(signalingUrl, {
          roomId: resolved.roomId,
          token: resolved.token,
          expiresAt: resolved.expiresAt,
          keyCommitment: resolved.keyCommitment,
          role: 'viewer'
        })
        if (gen !== connectGenRef.current) return
        setTurnActive(iceResult.turnActive)

        setConnectionStage('connecting')
        setStatusText('Connecting…')
        const signaling = new SignalingClient(
          signalingUrl,
          resolved.roomId,
          resolved.token,
          resolved.expiresAt,
          resolved.keyCommitment
        )
        signalingRef.current = signaling

        let sawHost = false
        let sawOffer = false
        let dcOpened = false
        let sawHostInfo = false

        const applyDiagnostics = (diag: import('../p2p/peers').ConnectionDiagnostics): void => {
          setConnectionType(diag.connectionType)
          setIceState(diag.iceState)
          setIceGatheringState(diag.iceGatheringState)
          setLocalCandidateType(diag.localCandidateType ?? null)
          setRemoteCandidateType(diag.remoteCandidateType ?? null)
          setTransportProtocol(diag.transportProtocol ?? null)
          setRttMs(diag.rttMs ?? null)
          setConnectDurationMs(diag.connectDurationMs ?? null)
          if (typeof diag.failureCount === 'number' && diag.failureCount > 0) {
            setFailureCount((prev) => Math.max(prev, diag.failureCount || 0))
          }
        }

        const peerManager = new PeerManager(
          signaling,
          iceResult.iceServers,
          {
            onDataChannelReady: (peerId) => {
              if (gen !== connectGenRef.current) return
              dcOpened = true
              clearTimers()
              recoveryCountRef.current = 0
              setRecoveryAttempt(0)
              setDataChannelReady(true)
              setDataChannelState('open')
              setIsConnecting(false)
              setLastActivityAt(Date.now())
              setConnectionStage('authenticating')
              setStatusText('Establishing secure connection...')
              void peerManager.getConnectionDiagnostics(peerId).then(applyDiagnostics)
              handshakeTimerRef.current = window.setTimeout(() => {
                if (sawHostInfo || gen !== connectGenRef.current) return
                teardownSocketsOnly()
                setConnectionStage('error')
                setErrorText('Authentication with host timed out. Verify your code and try again.')
                setStatusText('Connection failed.')
              }, 15000)
            },
            onDataChannelClose: (peerId) => {
              if (gen !== connectGenRef.current) return
              browseProtocolRef.current?.cancelPeerTransfers(peerId)
              setDataChannelReady(false)
              setDataChannelState('closed')
              if (!manualLeaveRef.current && !fatalStopRef.current && sawHostInfo) {
                setConnectionStage('interrupted')
                setStatusText('Reconnecting...')
                scheduleAutoReconnect('Data channel closed')
              }
            },
            onBinaryChunk: (peerId, chunk) => {
              setLastActivityAt(Date.now())
              browseProtocolRef.current?.handleBinaryChunk(peerId, chunk)
            },
            onControlMessage: (peerId, text) => {
              setLastActivityAt(Date.now())
              try {
                const frame = JSON.parse(text) as {
                  t?: string
                  devices?: Array<{
                    id: string
                    name: string
                    type: RemoteDevice['type']
                    capacity: string
                    used: string
                    usedPercent: number
                  }>
                }
                if (frame.t === 'host-info' && Array.isArray(frame.devices)) {
                  sawHostInfo = true
                  clearTimers()
                  setIsConnecting(false)
                  if (frame.devices.length === 0) {
                    setRemoteDevices([])
                    setConnectionStage('storage_disconnected')
                    setStatusText('Storage disconnected')
                    setErrorText('Storage device disconnected. File access has been paused.')
                  } else {
                    const devices: RemoteDevice[] = frame.devices.map((drive) => ({
                      ...drive,
                      id: `remote_${peerId}_${drive.id}`,
                      remoteDeviceId: drive.id,
                      status: 'online',
                      rootPath: '/',
                      source: 'remote',
                      peerId
                    }))
                    setErrorText(null)
                    setRemoteDevices(devices)
                    setConnectionStage('loading_files')
                    setStatusText('Loading files…')
                  }
                  void peerManager.getConnectionDiagnostics(peerId).then(applyDiagnostics)
                  return
                }
              } catch {
                // ignore malformed control frame
              }
              void browseProtocolRef.current?.handleControlMessage(peerId, text)
            },
            onIceGatheringStateChange: (_peerId, state) => {
              if (gen !== connectGenRef.current) return
              setIceGatheringState(state)
            },
            onIceConnectionStateChange: (peerId, state) => {
              if (gen !== connectGenRef.current) return
              setIceState(state)
              if (!dcOpened && state === 'checking') {
                setConnectionStage('securing')
                setStatusText('Establishing secure connection...')
              } else if (state === 'connected' || state === 'completed') {
                void peerManager.getConnectionDiagnostics(peerId).then(applyDiagnostics)
              }
            },
            onConnectionStateChange: (peerId, state) => {
              if (gen !== connectGenRef.current) return
              if (state === 'connected') {
                void peerManager.getConnectionDiagnostics(peerId).then((diag) => {
                  applyDiagnostics(diag)
                  if (diag.connectionType === 'relayed') {
                    setStatusText('Connected through secure relay.')
                  } else if (diag.connectionType === 'direct') {
                    setStatusText('Connected directly.')
                  }
                })
              } else if (state === 'disconnected') {
                setConnectionStage('interrupted')
                setStatusText('Reconnecting...')
              } else if (state === 'failed') {
                setFailureCount((c) => c + 1)
                if (!dcOpened && !forceRelay && iceResult.turnActive && !manualLeaveRef.current && !fatalStopRef.current) {
                  teardownSocketsOnly()
                  void joinRoomInternalRef.current?.(code, password, isReconnect, true).catch(() => {})
                  return
                }
                if (!manualLeaveRef.current && !fatalStopRef.current && sawHost) {
                  teardownSocketsOnly()
                  scheduleAutoReconnect('WebRTC connection lost')
                } else {
                  teardownSocketsOnly()
                  setConnectionStage('error')
                  setErrorText(
                    iceResult.turnActive
                      ? 'Network is blocking the connection. Even the secure relay could not reach the host.'
                      : 'Network is blocking the connection. Direct peer-to-peer failed and TURN relay is not configured on the signaling server.'
                  )
                  setStatusText('Connection failed.')
                }
              }
            }
          },
          forceRelay ? 'relay' : 'all'
        )
        peerManagerRef.current = peerManager

        const browseProtocol = new BrowseProtocol(
          peerManager,
          resolved.mode === 'full' ? resolved.key : null,
          resolved.roomId,
          resolved.mode === 'shortcode' ? resolved.shortCode : '',
          (removedDeviceId, removedName, reason) => {
            setRemoteDevices((prev) => {
              const remaining = prev.filter((d) => d.remoteDeviceId !== removedDeviceId)
              if (remaining.length === 0) {
                setConnectionStage('storage_disconnected')
                setStatusText('Storage disconnected')
              }
              return remaining
            })
            setErrorText(reason || `${removedName}: Storage device disconnected. File access has been paused.`)
          },
          resolved.keyCommitment
        )
        browseProtocolRef.current = browseProtocol

        signaling.onMessage(async (msg) => {
          if (gen !== connectGenRef.current) return
          if (msg.t === 'welcome') {
            sawHost = msg.peers.includes('host')
            return
          }
          if (msg.t === 'peer-joined' && msg.id === 'host') {
            sawHost = true
            setConnectionStage('connecting')
            setStatusText('Connecting to host…')
            return
          }
          if (msg.t === 'signal') {
            if (msg.type === 'offer') {
              sawOffer = true
              setConnectionStage('securing')
              setStatusText('Establishing secure connection…')
            }
            try {
              await peerManager.handleSignal(msg)
            } catch (err) {
              const classified = classifyFriendlyError(err)
              fatalStopRef.current = classified.fatal
              teardownSocketsOnly()
              setConnectionStage(classified.stage)
              setErrorText(classified.message)
              setStatusText('Connection failed')
            }
          } else if (msg.t === 'peer-left' && msg.id === 'host') {
            clearTimers()
            if (msg.temporary) {
              setConnectionStage('interrupted')
              setStatusText('Host connection interrupted — waiting…')
              scheduleAutoReconnect('Host signal briefly interrupted')
              return
            }
            fatalStopRef.current = true
            browseProtocolRef.current?.cancelPeerTransfers(
              'host',
              'The owner is currently offline. Ask them to turn on Portable Cloud.'
            )
            setConnectionStage('host_offline')
            setErrorText('The owner is currently offline. Ask them to turn on Portable Cloud.')
            setRemoteDevices([])
            setDataChannelReady(false)
            setStatusText('Host offline')
          } else if (msg.t === 'close') {
            clearTimers()
            const rLower = (msg.reason || '').toLowerCase()
            if (rLower.includes('disconnected by host') || rLower.includes('revoked')) {
              fatalStopRef.current = true
              teardownSocketsOnly()
              setConnectionStage('revoked')
              setErrorText('This sharing session has been stopped by the owner.')
              setStatusText('Session stopped')
            } else if (rLower.includes('expired')) {
              fatalStopRef.current = true
              teardownSocketsOnly()
              setConnectionStage('expired')
              setErrorText('This sharing code has expired.')
              setStatusText('Session expired')
            } else if (!manualLeaveRef.current && !fatalStopRef.current && sawHost) {
              scheduleAutoReconnect('Signaling interrupted')
            } else {
              setStatusText('Disconnected')
            }
          }
        })

        await signaling.connect()
        if (gen !== connectGenRef.current) return

        setIsConnected(true)
        setRoomCode(resolved.normalizedCode)
        setConnectionStage(sawOffer ? 'securing' : sawHost ? 'connecting' : 'finding_host')
        setStatusText(
          sawOffer
            ? 'Establishing secure connection...'
            : sawHost
            ? 'Connecting...'
            : 'Waiting for host to resume...'
        )

        if (!dcOpened) {
          handshakeTimerRef.current = window.setTimeout(() => {
            if (sawHostInfo || gen !== connectGenRef.current) return
            teardownSocketsOnly()
            if (!sawHost) {
              setConnectionStage('host_offline')
              setErrorText('The owner is currently offline. Ask them to turn on Portable Cloud.')
              setStatusText('Host offline')
              return
            }
            if (!forceRelay && iceResult.turnActive && !manualLeaveRef.current && !fatalStopRef.current) {
              void joinRoomInternalRef.current?.(code, password, isReconnect, true).catch(() => {})
              return
            }
            setFailureCount((c) => c + 1)
            if (isReconnect) {
              scheduleAutoReconnect('Handshake timeout')
            } else {
              setConnectionStage('error')
              setErrorText(
                iceResult.turnActive
                  ? 'Network is blocking the connection. Unable to reach host even through relay.'
                  : 'Network is blocking the connection. Direct P2P timed out and TURN relay is not configured.'
              )
              setStatusText('Connection failed.')
            }
          }, 22000)
        }
      } catch (err) {
        if (gen !== connectGenRef.current) return
        teardownSocketsOnly()
        if (err instanceof PasswordRequiredError) {
          setPasswordRequired(true)
        }
        const classified = classifyFriendlyError(err)
        fatalStopRef.current = classified.fatal
        setConnectionStage(classified.stage)
        setErrorText(classified.message)
        setStatusText(
          classified.stage === 'host_offline'
            ? 'Host offline'
            : classified.stage === 'expired'
            ? 'Session expired'
            : 'Connection failed'
        )
        if (isReconnect && !classified.fatal) {
          scheduleAutoReconnect(classified.message)
        } else {
          setIsConnected(false)
          setIsConnecting(false)
        }
        throw new Error(classified.message)
      }
    },
    [clearTimers, scheduleAutoReconnect, signalingUrl, teardownSocketsOnly]
  )

  joinRoomInternalRef.current = joinRoomInternal

  const joinRoom = useCallback(
    async (code: string, password?: string): Promise<void> => {
      await joinRoomInternal(code, password, false)
    },
    [joinRoomInternal]
  )

  const reconnectNow = useCallback(async (): Promise<void> => {
    const creds = lastCredentialsRef.current
    if (!creds) return
    recoveryCountRef.current = 0
    await joinRoomInternal(creds.code, creds.password, false)
  }, [joinRoomInternal])

  const leaveRoom = useCallback(() => {
    manualLeaveRef.current = true
    lastCredentialsRef.current = null
    setErrorText(null)
    setPasswordRequired(false)
    cleanupConnections()
  }, [cleanupConnections])

  useEffect(() => {
    const onOnlineOrVisible = (): void => {
      if (document.visibilityState === 'hidden') return
      if (
        !manualLeaveRef.current &&
        !fatalStopRef.current &&
        lastCredentialsRef.current &&
        isConnected &&
        !dataChannelReady &&
        !isConnecting
      ) {
        scheduleAutoReconnect('Network or tab resumed')
      }
    }
    window.addEventListener('online', onOnlineOrVisible)
    document.addEventListener('visibilitychange', onOnlineOrVisible)
    return () => {
      window.removeEventListener('online', onOnlineOrVisible)
      document.removeEventListener('visibilitychange', onOnlineOrVisible)
    }
  }, [dataChannelReady, isConnected, isConnecting, scheduleAutoReconnect])

  const browseRemoteDirectory = useCallback(
    async (device: RemoteDevice, dirPath: string): Promise<FileItem[]> => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }
      const targetPath = dirPath || device.rootPath || '/'
      const items = await browseProtocolRef.current.listDirectory(
        device.peerId || 'host',
        device.remoteDeviceId,
        targetPath
      )
      setLastActivityAt(Date.now())
      setConnectionStage('connected')
      setStatusText(
        connectionType === 'relayed'
          ? 'Connected through relay'
          : connectionType === 'direct'
          ? 'Connected directly'
          : 'Connected'
      )
      return items
    },
    [connectionType]
  )

  const probeRemoteVideo = useCallback(
    async (device: RemoteDevice, filePath: string) => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }
      return browseProtocolRef.current.probeRemoteVideo(device.peerId || 'host', device.remoteDeviceId, filePath)
    },
    []
  )

  const prepareRemoteVideoPreview = useCallback(
    async (device: RemoteDevice, filePath: string) => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }
      return browseProtocolRef.current.prepareRemoteVideoPreview(device.peerId || 'host', device.remoteDeviceId, filePath)
    },
    []
  )

  const getRemotePhotoThumbnail = useCallback(
    async (
      device: RemoteDevice,
      filePath: string,
      size: 'sm' | 'md' = 'sm',
      signal?: AbortSignal
    ): Promise<string | null> => {
      const cacheKey = `photo:${size}:${device.id}:${filePath}`
      if (thumbCacheRef.current.has(cacheKey)) {
        return thumbCacheRef.current.get(cacheKey) ?? null
      }
      if (!browseProtocolRef.current) return null
      let inflight = thumbInflightRef.current.get(cacheKey)
      if (!inflight) {
        inflight = browseProtocolRef.current
          .getRemotePhotoThumbnail(device.peerId || 'host', device.remoteDeviceId, filePath, size, signal)
          .then((dataUrl) => {
            while (thumbCacheRef.current.size >= 250) {
              const oldest = thumbCacheRef.current.keys().next().value
              if (!oldest) break
              thumbCacheRef.current.delete(oldest)
            }
            thumbCacheRef.current.set(cacheKey, dataUrl)
            return dataUrl
          })
          .finally(() => {
            thumbInflightRef.current.delete(cacheKey)
          })
        thumbInflightRef.current.set(cacheKey, inflight)
      }
      return inflight
    },
    []
  )

  const getRemoteVideoThumbnail = useCallback(
    async (device: RemoteDevice, filePath: string, signal?: AbortSignal): Promise<string | null> => {
      const cacheKey = `${device.id}:${filePath}`
      if (thumbCacheRef.current.has(cacheKey)) {
        return thumbCacheRef.current.get(cacheKey) ?? null
      }
      if (!browseProtocolRef.current) return null
      let inflight = thumbInflightRef.current.get(cacheKey)
      if (!inflight) {
        inflight = browseProtocolRef.current
          .getRemoteVideoThumbnail(device.peerId || 'host', device.remoteDeviceId, filePath, signal)
          .then((dataUrl) => {
            while (thumbCacheRef.current.size >= 200) {
              const oldest = thumbCacheRef.current.keys().next().value
              if (!oldest) break
              thumbCacheRef.current.delete(oldest)
            }
            thumbCacheRef.current.set(cacheKey, dataUrl)
            return dataUrl
          })
          .finally(() => {
            thumbInflightRef.current.delete(cacheKey)
          })
        thumbInflightRef.current.set(cacheKey, inflight)
      }
      return inflight
    },
    []
  )

  const getRemoteFileRange = useCallback(
    async (
      device: RemoteDevice,
      filePath: string,
      offset: number,
      length: number,
      mimeType = 'application/octet-stream',
      signal?: AbortSignal,
      preview = false
    ): Promise<Blob> => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }
      const blob = await browseProtocolRef.current.getFileRange(
        device.peerId || 'host',
        device.remoteDeviceId,
        filePath,
        offset,
        length,
        mimeType,
        signal,
        preview
      )
      setLastActivityAt(Date.now())
      return blob
    },
    []
  )

  const getRemoteFileBlob = useCallback(
    async (
      device: RemoteDevice,
      filePath: string,
      mimeType = 'application/octet-stream',
      onProgress?: (p: number) => void,
      signal?: AbortSignal,
      preview = false
    ): Promise<Blob> => {
      const cacheKey = `${device.id}:${filePath}:${mimeType}:${preview ? 'preview' : 'raw'}`
      const cached = blobCacheRef.current.get(cacheKey)
      if (cached) {
        onProgress?.(1)
        return cached
      }

      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }

      return runQueuedTransfer(async () => {
        const again = blobCacheRef.current.get(cacheKey)
        if (again) {
          onProgress?.(1)
          return again
        }
        if (!browseProtocolRef.current) {
          throw new Error('Not connected to remote drive')
        }

        const blob = await browseProtocolRef.current.getFileBlob(
          device.peerId || 'host',
          device.remoteDeviceId,
          filePath,
          mimeType,
          (p) => onProgress?.(p),
          signal,
          preview
        )
        setLastActivityAt(Date.now())

        if (blob.size <= 15 * 1024 * 1024) {
          while (
            blobCacheRef.current.size >= MAX_CACHED_BLOBS ||
            blobCacheBytesRef.current + blob.size > MAX_CACHED_BLOB_BYTES
          ) {
            const oldestKey = blobCacheRef.current.keys().next().value
            if (!oldestKey) break
            blobCacheBytesRef.current -= blobCacheRef.current.get(oldestKey)?.size || 0
            blobCacheRef.current.delete(oldestKey)
          }
          blobCacheRef.current.set(cacheKey, blob)
          blobCacheBytesRef.current += blob.size
        }

        return blob
      })
    },
    [runQueuedTransfer]
  )

  const downloadRemoteFile = useCallback(
    async (
      device: RemoteDevice,
      file: FileItem,
      onProgress?: (p: number) => void,
      options?: { allowDuplicate?: boolean }
    ): Promise<void> => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }

      const fileKey = `${device.remoteDeviceId || device.id}:${file.path}`
      const nowMs = Date.now()
      const lastClickAt = recentDownloadClicksRef.current.get(fileKey) || 0
      const hasWaitingEntry = activeDownloadsRef.current.some(
        (d) => d.fileKey === fileKey && (d.state === 'waiting' || d.state === 'connecting')
      )

      if (!options?.allowDuplicate) {
        if (pendingDownloadKeysRef.current.has(fileKey) || hasWaitingEntry || nowMs - lastClickAt < 1500) {
          const existingPromise = inflightDownloadPromisesRef.current.get(fileKey)
          if (existingPromise) return existingPromise
          return
        }
      }

      recentDownloadClicksRef.current.set(fileKey, nowMs)
      pendingDownloadKeysRef.current.add(fileKey)

      const runDownload = (async (): Promise<void> => {
        let sink: MobileDownloadSink | null = null
        try {
          const pickerResult = await tryCreatePickerSink(file.name)
          if (pickerResult === 'cancelled') {
            return
          }
          if (pickerResult) {
            sink = pickerResult
          } else {
            sink = await tryCreateOpfsSink()
          }
        } finally {
          pendingDownloadKeysRef.current.delete(fileKey)
        }

        const downloadId = `${fileKey}::${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
        const controller = new AbortController()
        downloadControllersRef.current.set(downloadId, controller)
        const totalBytesHint = Number(file.size || 0) || 0
        const startedAt = Date.now()
        let lastUpdateAt = startedAt

        setActiveDownloads((prev) => [
          ...prev,
          {
            id: downloadId,
            fileKey,
            name: file.name,
            state: 'waiting',
            progress: 0,
            receivedBytes: 0,
            totalBytes: totalBytesHint,
            speedBps: 0,
            etaSeconds: null
          }
        ])

        try {
          await runQueuedTransfer(async () => {
            setActiveDownloads((prev) =>
              prev.map((d) => (d.id === downloadId ? { ...d, state: 'downloading' } : d))
            )
            if (!browseProtocolRef.current) {
              await sink?.abort()
              throw new Error('Not connected to remote drive')
            }
            const blob = await browseProtocolRef.current.downloadFile(
              device.peerId || 'host',
              device.remoteDeviceId,
              file.path,
              file.name,
              sink,
              (p, receivedBytes) => {
                onProgress?.(p)
                setLastActivityAt(Date.now())
                const now = Date.now()
                if (now - lastUpdateAt >= 200 || p >= 1) {
                  lastUpdateAt = now
                  const elapsedSec = Math.max(0.25, (now - startedAt) / 1000)
                  const speedBps = receivedBytes / elapsedSec
                  setLastTransferSpeedBps(speedBps)
                  const totalBytes =
                    p > 0 ? Math.max(totalBytesHint, Math.round(receivedBytes / p)) : totalBytesHint
                  const remaining = Math.max(0, totalBytes - receivedBytes)
                  const etaSeconds =
                    speedBps > 0 && remaining > 0 ? Math.ceil(remaining / speedBps) : null
                  const dlState: DownloadState = p >= 1 ? 'verifying' : 'downloading'
                  setActiveDownloads((prev) =>
                    prev.map((d) =>
                      d.id === downloadId
                        ? {
                            ...d,
                            state: dlState,
                            progress: p,
                            receivedBytes,
                            totalBytes,
                            speedBps,
                            etaSeconds
                          }
                        : d
                    )
                  )
                }
              },
              controller.signal
            )
            if (blob) {
              const url = URL.createObjectURL(blob)
              const anchor = document.createElement('a')
              anchor.href = url
              anchor.download = file.name
              anchor.style.display = 'none'
              document.body.appendChild(anchor)
              anchor.click()
              document.body.removeChild(anchor)
              window.setTimeout(() => URL.revokeObjectURL(url), 4000)
            }
          })

          setTransferHistory((prev) => [
            { id: downloadId, name: file.name, size: totalBytesHint, status: 'completed', ts: Date.now() },
            ...prev.slice(0, 29)
          ])
        } catch (err) {
          const rawMsg = err instanceof Error ? err.message : 'Download failed'
          const friendlyMsg =
            err instanceof DOMException && err.name === 'QuotaExceededError'
              ? 'Insufficient browser storage space for this file.'
              : rawMsg
          const cancelled =
            controller.signal.aborted || rawMsg.toLowerCase().includes('cancelled')
          setTransferHistory((prev) => [
            {
              id: downloadId,
              name: file.name,
              size: totalBytesHint,
              status: cancelled ? 'cancelled' : 'failed',
              ts: Date.now(),
              error: cancelled ? undefined : friendlyMsg
            },
            ...prev.slice(0, 29)
          ])
          if (!cancelled) {
            throw new Error(friendlyMsg)
          }
        } finally {
          downloadControllersRef.current.delete(downloadId)
          setActiveDownloads((prev) => prev.filter((d) => d.id !== downloadId))
        }
      })()

      inflightDownloadPromisesRef.current.set(fileKey, runDownload)
      try {
        await runDownload
      } finally {
        if (inflightDownloadPromisesRef.current.get(fileKey) === runDownload) {
          inflightDownloadPromisesRef.current.delete(fileKey)
        }
      }
    },
    [runQueuedTransfer]
  )

  const exportSanitizedDiagnostics = useCallback((): string => {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        app: 'portable-cloud-mobile-viewer',
        connectionStage,
        connectionType,
        iceState,
        iceGatheringState,
        localCandidateType,
        remoteCandidateType,
        transportProtocol,
        rttMs,
        connectDurationMs,
        failureCount,
        dataChannelState,
        turnActive,
        configValid: configValidation.valid,
        recoveryAttempt,
        lastTransferSpeedBps: Math.round(lastTransferSpeedBps),
        lastActivityAt: lastActivityAt ? new Date(lastActivityAt).toISOString() : null,
        remoteDriveCount: remoteDevices.length
      },
      null,
      2
    )
  }, [
    configValidation.valid,
    connectDurationMs,
    connectionStage,
    connectionType,
    dataChannelState,
    failureCount,
    iceGatheringState,
    iceState,
    lastActivityAt,
    lastTransferSpeedBps,
    localCandidateType,
    recoveryAttempt,
    remoteCandidateType,
    remoteDevices.length,
    rttMs,
    transportProtocol,
    turnActive
  ])

  useEffect(() => {
    void cleanupStaleOpfsTempFiles()
    return () => {
      cleanupConnections()
    }
  }, [cleanupConnections])

  return (
    <P2PContext.Provider
      value={{
        isConnected,
        isConnecting,
        dataChannelReady,
        connectionStage,
        connectionType,
        iceState,
        iceGatheringState,
        localCandidateType,
        remoteCandidateType,
        transportProtocol,
        rttMs,
        connectDurationMs,
        failureCount,
        dataChannelState,
        recoveryAttempt,
        turnActive,
        passwordRequired,
        roomCode,
        remoteDevices,
        signalingUrl,
        setSignalingUrl,
        configValidation,
        statusText,
        errorText,
        lastTransferSpeedBps,
        lastActivityAt,
        activeDownloads,
        transferHistory,
        clearTransferHistory,
        recentFiles,
        recordRecentFile,
        favoriteKeys,
        isFavorite,
        toggleFavorite,
        cancelDownload,
        exportSanitizedDiagnostics,
        joinRoom,
        reconnectNow,
        leaveRoom,
        browseRemoteDirectory,
        probeRemoteVideo,
        prepareRemoteVideoPreview,
        getRemoteVideoThumbnail,
        getRemotePhotoThumbnail,
        getRemoteFileRange,
        getRemoteFileBlob,
        downloadRemoteFile
      }}
    >
      {children}
    </P2PContext.Provider>
  )
}

export function useP2P(): P2PContextType {
  const ctx = useContext(P2PContext)
  if (!ctx) {
    throw new Error('useP2P must be used within a P2PProvider')
  }
  return ctx
}
