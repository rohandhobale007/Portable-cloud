import { createContext, useState, useRef, useCallback, useEffect, ReactNode } from 'react'
import { Device } from '../data/Device'
import { FileItem } from '../data/FileItem'
import { SignalingClient } from './signaling'
import { PeerManager } from './peers'
import type { FileRequest } from './browse-protocol'
import { BrowseProtocol } from './browse-protocol'
import {
  createRoomSession,
  resolveJoinInput,
  revokeRoomSession,
  extendRoomSession,
  RoomSessionInfo
} from './room-code'
import {
  getCloudflareSignalingUrl,
  setCloudflareSignalingUrl as saveSignalingUrl,
  fetchIceServersWithStatus,
  buildSharingUrl,
  getPublicViewerUrl,
  setPublicViewerUrl as savePublicViewerUrl,
  validateSignalingConfig,
  SignalingConfigValidation
} from './config'
import { PublicHostDevice } from './types'

export interface ViewerSessionInfo {
  peerId: string
  connectedAt: number
  connectionType: 'direct' | 'relayed' | 'unknown'
  iceState: string
  iceGatheringState?: string
  localCandidateType?: string
  remoteCandidateType?: string
  transportProtocol?: string
  rttMs?: number | null
  connectDurationMs?: number | null
  failureCount?: number
  bytesTransferred: number
  lastActivity: number
  currentFile?: string
}

export interface ToastItem {
  id: string
  level: 'info' | 'success' | 'warning' | 'error'
  message: string
  ts: number
}

export interface ActivityLogItem {
  id: string
  ts: number
  kind: 'peer' | 'transfer' | 'storage' | 'session'
  level: 'info' | 'success' | 'warning' | 'error'
  message: string
}

export interface SessionHistoryEntry {
  id: string
  startedAt: number
  endedAt?: number
  driveNames: string[]
  shortCodePrefix?: string
  neverExpire: boolean
  passwordProtected: boolean
  allowDownloads: boolean
  status: 'active' | 'stopped' | 'expired'
}

export interface HistoricalDeviceEntry {
  peerId: string
  firstSeen: number
  lastSeen: number
  bytesTransferred: number
  connectionType: 'direct' | 'relayed' | 'unknown'
}

export interface DesktopDownloadEntry {
  id: string
  name: string
  path: string
  size: number
  progress: number
  status: 'downloading' | 'completed' | 'failed'
  ts: number
  savedPath?: string
  error?: string
}

export interface GoOnlineOptions {
  ttlSeconds?: number
  neverExpire?: boolean
  password?: string
  approveRequests?: boolean
  allowDownloads?: boolean
  scopedFile?: {
    deviceId: string
    virtualPath: string
    name: string
  }
}

export interface P2PContextType {
  isOnline: boolean
  role: 'idle' | 'host' | 'viewer'
  roomCode: string | null
  shortCode: string | null
  shareUrl: string | null
  shareUrlLoopbackWarning: boolean
  lanIps: string[]
  expiresAt: number | null
  neverExpire: boolean
  passwordProtected: boolean
  allowDownloads: boolean
  fileRequests: FileRequest[]
  decideRequest: (peerId: string, reqId: number, accept: boolean) => void
  setAllowDownloads: (allow: boolean) => void
  scopedShareName: string | null
  turnActive: boolean
  hostedDriveId: string | null
  hostedDriveIds: string[]
  connectedPeers: number
  viewerSessions: ViewerSessionInfo[]
  historicalDevices: HistoricalDeviceEntry[]
  sessionHistory: SessionHistoryEntry[]
  desktopDownloads: DesktopDownloadEntry[]
  totalBytesTransferred: number
  completedTransfersCount: number
  failedTransfersCount: number
  uploadThroughputBps: number
  activityLog: ActivityLogItem[]
  clearActivityLog: () => void
  clearSessionHistory: () => void
  clearDesktopDownloads: () => void
  remoteDevices: Device[]
  signalingUrl: string
  setSignalingUrl: (url: string) => void
  publicViewerUrl: string
  setPublicViewerUrl: (url: string) => void
  configValidation: SignalingConfigValidation
  signalingStatus: 'offline' | 'connected' | 'reconnecting' | 'disconnected'
  storagePausedWarning: string | null
  lastActivityAt: number | null
  statusText: string
  errorText: string | null
  toasts: ToastItem[]
  dismissToast: (id: string) => void
  pushToast: (message: string, level?: ToastItem['level']) => void
  appendActivity: (kind: ActivityLogItem['kind'], message: string, level?: ActivityLogItem['level']) => void
  syncAvailableLocalDrives: (onlineLocalDevices: Device[]) => void
  goOnline: (selectedDriveIdOrIds?: string | string[], options?: GoOnlineOptions) => Promise<string>
  extendSession: (options: { addSeconds?: number; ttlSeconds?: number; neverExpire?: boolean }) => Promise<void>
  goOffline: () => Promise<void>
  disconnectViewer: (peerId: string) => void
  disconnectAllViewers: () => void
  exportSanitizedDiagnostics: () => string
  joinRoom: (code: string, password?: string) => Promise<void>
  leaveRoom: () => void
  browseRemoteDirectory: (device: Device, dirPath: string) => Promise<FileItem[]>
  probeRemoteVideo: (device: Device, filePath: string) => Promise<import('./types').BrowseVideoProbeResponse>
  prepareRemoteVideoPreview: (device: Device, filePath: string) => Promise<import('./types').BrowseVideoPreviewResponse>
  getRemoteVideoThumbnail: (device: Device, filePath: string, signal?: AbortSignal) => Promise<string | null>
  getRemotePhotoThumbnail: (device: Device, filePath: string, size?: 'sm' | 'md', signal?: AbortSignal) => Promise<string | null>
  getRemoteFileRange: (
    device: Device,
    filePath: string,
    offset: number,
    length: number,
    mimeType?: string,
    signal?: AbortSignal,
    preview?: boolean
  ) => Promise<Blob>
  getRemoteFileBlob: (
    device: Device,
    filePath: string,
    mimeType?: string,
    onProgress?: (p: number) => void,
    signal?: AbortSignal,
    preview?: boolean
  ) => Promise<Blob>
  downloadRemoteFile: (device: Device, file: FileItem, onProgress?: (p: number) => void) => Promise<string>
}

export const P2PContext = createContext<P2PContextType | undefined>(undefined)

interface SharedDriveDescriptor {
  publicId: string
  rootPath: string
  serial?: string
  customFolder?: boolean
  meta: PublicHostDevice
}

export function P2PProvider({ children }: { children: ReactNode }): JSX.Element {
  const [isOnline, setIsOnline] = useState(false)
  const [role, setRole] = useState<'idle' | 'host' | 'viewer'>('idle')
  const [roomCode, setRoomCode] = useState<string | null>(null)
  const [shortCode, setShortCode] = useState<string | null>(null)
  const [shareUrl, setShareUrl] = useState<string | null>(null)
  const [shareUrlLoopbackWarning, setShareUrlLoopbackWarning] = useState(false)
  const [lanIps, setLanIps] = useState<string[]>([])
  const [expiresAt, setExpiresAt] = useState<number | null>(null)
  const [neverExpire, setNeverExpire] = useState(false)
  const [passwordProtected, setPasswordProtected] = useState(false)
  const [fileRequests, setFileRequests] = useState<FileRequest[]>([])
  const [allowDownloads, setAllowDownloadsState] = useState(true)
  const [scopedShareName, setScopedShareName] = useState<string | null>(null)
  const [turnActive, setTurnActive] = useState(false)
  const [hostedDriveId, setHostedDriveId] = useState<string | null>(null)
  const [hostedDriveIds, setHostedDriveIds] = useState<string[]>([])
  const [connectedPeers, setConnectedPeers] = useState(0)
  const [viewerSessions, setViewerSessions] = useState<ViewerSessionInfo[]>([])
  const [historicalDevices, setHistoricalDevices] = useState<HistoricalDeviceEntry[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('portable_cloud_device_history') || '[]')
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const [sessionHistory, setSessionHistory] = useState<SessionHistoryEntry[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('portable_cloud_sharing_history') || '[]')
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const [desktopDownloads, setDesktopDownloads] = useState<DesktopDownloadEntry[]>([])
  const [completedTransfersCount, setCompletedTransfersCount] = useState(0)
  const [failedTransfersCount, setFailedTransfersCount] = useState(0)
  const [totalBytesTransferred, setTotalBytesTransferred] = useState(0)
  const [uploadThroughputBps, setUploadThroughputBps] = useState(0)
  const [activityLog, setActivityLog] = useState<ActivityLogItem[]>(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('portable_cloud_activity_log') || '[]')
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const activeSessionHistoryIdRef = useRef<string | null>(null)
  const [remoteDevices, setRemoteDevices] = useState<Device[]>([])
  const throughputWindowRef = useRef<{ windowStart: number; bytes: number }>({ windowStart: Date.now(), bytes: 0 })
  const [signalingUrl, setSignalingUrlState] = useState<string>(getCloudflareSignalingUrl())
  const [publicViewerUrl, setPublicViewerUrlState] = useState<string>(getPublicViewerUrl())
  const [signalingStatus, setSignalingStatus] = useState<'offline' | 'connected' | 'reconnecting' | 'disconnected'>('offline')
  const [storagePausedWarning, setStoragePausedWarning] = useState<string | null>(null)
  const [lastActivityAt, setLastActivityAt] = useState<number | null>(null)
  const [statusText, setStatusText] = useState('Offline')
  const [errorText, setErrorText] = useState<string | null>(null)
  const [toasts, setToasts] = useState<ToastItem[]>([])

  const signalingRef = useRef<SignalingClient | null>(null)
  const peerManagerRef = useRef<PeerManager | null>(null)
  const browseProtocolRef = useRef<BrowseProtocol | null>(null)
  const currentKeyRef = useRef<CryptoKey | null>(null)
  const activeSessionRef = useRef<RoomSessionInfo | null>(null)
  const sharedDriveRootsRef = useRef<Map<string, string>>(new Map())
  const advertisedDrivesRef = useRef<PublicHostDevice[]>([])
  const originallySharedRef = useRef<SharedDriveDescriptor[]>([])
  const hostedDriveIdRef = useRef<string | null>(null)
  const expiryTimerRef = useRef<number | null>(null)
  const reconnectTimerRef = useRef<number | null>(null)
  const hostReconnectAttemptsRef = useRef(0)
  const manualStopRef = useRef(false)
  const roleRef = useRef<'idle' | 'host' | 'viewer'>('idle')

  const configValidation = validateSignalingConfig(signalingUrl)

  useEffect(() => {
    void window.deviceApi?.getLanIps?.().then((ips) => {
      if (Array.isArray(ips) && ips.length > 0) {
        setLanIps(ips)
        setPublicViewerUrlState(getPublicViewerUrl(ips[0], signalingUrl))
      }
    }).catch(() => {})
  }, [signalingUrl])

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id))
  }, [])

  const appendActivity = useCallback(
    (kind: ActivityLogItem['kind'], message: string, level: ActivityLogItem['level'] = 'info') => {
      const entry: ActivityLogItem = {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ts: Date.now(),
        kind,
        level,
        message
      }
      setActivityLog((prev) => {
        const next = [entry, ...prev].slice(0, 120)
        try {
          localStorage.setItem('portable_cloud_activity_log', JSON.stringify(next))
        } catch {
          // ignore quota error
        }
        return next
      })
    },
    []
  )

  const clearActivityLog = useCallback(() => {
    setActivityLog([])
    try {
      localStorage.removeItem('portable_cloud_activity_log')
    } catch {
      // ignore
    }
  }, [])

  const clearSessionHistory = useCallback(() => {
    setSessionHistory([])
    try {
      localStorage.removeItem('portable_cloud_sharing_history')
    } catch {
      // ignore
    }
  }, [])

  const clearDesktopDownloads = useCallback(() => {
    setDesktopDownloads((prev) => prev.filter((d) => d.status === 'downloading'))
  }, [])

  const setAllowDownloads = useCallback((allow: boolean) => {
    setAllowDownloadsState(allow)
    browseProtocolRef.current?.setAllowDownloads(allow)
  }, [])

  const pushToast = useCallback((message: string, level: ToastItem['level'] = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    const item: ToastItem = { id, level, message, ts: Date.now() }
    setToasts((prev) => [...prev.slice(-4), item])
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((entry) => entry.id !== id))
    }, 5000)
  }, [])

  const setSignalingUrl = useCallback((url: string) => {
    const normalized = saveSignalingUrl(url)
    setSignalingUrlState(normalized)
  }, [])

  const setPublicViewerUrl = useCallback(
    (url: string) => {
      const normalized = savePublicViewerUrl(url, lanIps[0])
      setPublicViewerUrlState(normalized)
      if (shortCode || roomCode) {
        const built = buildSharingUrl({ shortCode, roomCode, viewerBaseUrl: normalized, lanIp: lanIps[0] })
        setShareUrl(built.url)
        setShareUrlLoopbackWarning(built.isLoopbackWarning)
      }
    },
    [lanIps, roomCode, shortCode]
  )

  const updatePeerCount = useCallback(() => {
    if (peerManagerRef.current) {
      setConnectedPeers(peerManagerRef.current.getConnectedPeerCount())
    }
  }, [])

  const cleanupConnections = useCallback(() => {
    manualStopRef.current = true
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current)
      reconnectTimerRef.current = null
    }
    hostReconnectAttemptsRef.current = 0
    if (expiryTimerRef.current !== null) {
      window.clearTimeout(expiryTimerRef.current)
      expiryTimerRef.current = null
    }
    browseProtocolRef.current?.cancelAll()
    if (peerManagerRef.current) {
      peerManagerRef.current.closeAll()
      peerManagerRef.current = null
    }
    if (signalingRef.current) {
      signalingRef.current.close()
      signalingRef.current = null
    }
    browseProtocolRef.current = null
    currentKeyRef.current = null
    activeSessionRef.current = null
    sharedDriveRootsRef.current.clear()
    advertisedDrivesRef.current = []
    originallySharedRef.current = []
    hostedDriveIdRef.current = null
    roleRef.current = 'idle'
    setHostedDriveId(null)
    setHostedDriveIds([])
    setIsOnline(false)
    setRole('idle')
    setRoomCode(null)
    setShortCode(null)
    setShareUrl(null)
    setShareUrlLoopbackWarning(false)
    setExpiresAt(null)
    setNeverExpire(false)
    setPasswordProtected(false)
    setScopedShareName(null)
    setTurnActive(false)
    setConnectedPeers(0)
    setViewerSessions([])
    setTotalBytesTransferred(0)
    setRemoteDevices([])
    setSignalingStatus('offline')
    setStoragePausedWarning(null)
    setLastActivityAt(null)
    setStatusText('Offline')
  }, [])

  const refreshViewerDiagnostics = useCallback(async (peerId: string) => {
    const pm = peerManagerRef.current
    if (!pm) return
    const diag = await pm.getConnectionDiagnostics(peerId)
    setViewerSessions((prev) =>
      prev.map((v) =>
        v.peerId === peerId
          ? {
              ...v,
              connectionType: diag.connectionType,
              iceState: diag.iceState,
              iceGatheringState: diag.iceGatheringState,
              localCandidateType: diag.localCandidateType,
              remoteCandidateType: diag.remoteCandidateType,
              transportProtocol: diag.transportProtocol,
              rttMs: diag.rttMs,
              connectDurationMs: diag.connectDurationMs,
              failureCount: diag.failureCount
            }
          : v
      )
    )
  }, [])

  const syncAvailableLocalDrives = useCallback(
    (onlineLocalDevices: Device[]) => {
      if (roleRef.current !== 'host' || !browseProtocolRef.current || originallySharedRef.current.length === 0) {
        return
      }

      const mountedByRoot = new Map<string, Device>()
      for (const dev of onlineLocalDevices) {
        if (dev.source !== 'remote' && dev.status === 'online') {
          mountedByRoot.set((dev.rootPath || dev.id).toLowerCase(), dev)
        }
      }

      const nextRoots = new Map<string, string>()
      const nextAdvertised: PublicHostDevice[] = []
      const removed: Array<{ id: string; name: string; reason?: string }> = []
      const reconnected: string[] = []
      let identityMismatchMsg: string | null = null

      for (const spec of originallySharedRef.current) {
        const mounted = mountedByRoot.get(spec.rootPath.toLowerCase())
        const wasPresent = sharedDriveRootsRef.current.has(spec.publicId)
        const identityMatches = Boolean(
          mounted &&
            (!spec.serial || !mounted.serial || spec.serial.toUpperCase() === mounted.serial.toUpperCase())
        )
        if (mounted && identityMatches) {
          nextRoots.set(spec.publicId, mounted.rootPath || mounted.id)
          nextAdvertised.push({
            id: spec.publicId,
            name: mounted.name,
            type: mounted.type,
            capacity: mounted.capacity,
            used: mounted.used,
            usedPercent: mounted.usedPercent
          })
          if (!wasPresent) {
            reconnected.push(mounted.name)
          }
        } else if (mounted && !identityMatches) {
          identityMismatchMsg = `A different storage drive (${mounted.name}) was detected at ${spec.rootPath}. Remote access remains paused for security.`
          if (wasPresent) {
            removed.push({
              id: spec.publicId,
              name: spec.meta.name,
              reason: 'Storage device disconnected. File access has been paused.'
            })
          }
        } else if (wasPresent) {
          removed.push({
            id: spec.publicId,
            name: spec.meta.name,
            reason: 'Storage device disconnected. File access has been paused.'
          })
        }
      }

      if (removed.length > 0 || reconnected.length > 0) {
        sharedDriveRootsRef.current = nextRoots
        advertisedDrivesRef.current = nextAdvertised
        setHostedDriveIds(
          originallySharedRef.current
            .filter((spec) => nextRoots.has(spec.publicId))
            .map((spec) => spec.rootPath)
        )
        void browseProtocolRef.current.updateSharedDrives(nextRoots, nextAdvertised, removed)

        if (nextRoots.size === 0) {
          setStoragePausedWarning(
            identityMismatchMsg || 'Storage device disconnected. File access has been paused.'
          )
        } else if (reconnected.length > 0) {
          setStoragePausedWarning(null)
        }

        for (const rem of removed) {
          pushToast(`${rem.name}: Storage device disconnected. File access paused.`, 'warning')
          appendActivity('storage', `${rem.name} disconnected — access paused`, 'warning')
        }
        for (const rec of reconnected) {
          pushToast(`${rec} verified & reconnected — file access restored.`, 'success')
          appendActivity('storage', `${rec} verified & reconnected`, 'success')
        }
      } else if (identityMismatchMsg) {
        setStoragePausedWarning(identityMismatchMsg)
        appendActivity('storage', identityMismatchMsg, 'error')
      }
    },
    [pushToast]
  )

  // HOST: Share drives online
  const goOnline = useCallback(
    async (selectedDriveIdOrIds?: string | string[], options: GoOnlineOptions = {}): Promise<string> => {
      cleanupConnections()
      manualStopRef.current = false
      setErrorText(null)
      setStoragePausedWarning(null)
      setStatusText('Starting cloud session…')

      try {
        const detectedDrives = (await window.deviceApi.scanDevices()) as Device[]
        const onlineLocal = detectedDrives.filter((d) => d.status === 'online' && d.source !== 'remote')
        const requestedIds = Array.isArray(selectedDriveIdOrIds)
          ? selectedDriveIdOrIds
          : selectedDriveIdOrIds
          ? [selectedDriveIdOrIds]
          : []

        const drivesToShare =
          requestedIds.length > 0
            ? onlineLocal.filter((drive) => requestedIds.includes(drive.id) || requestedIds.includes(drive.rootPath || ''))
            : onlineLocal.slice(0, 1)

        if (drivesToShare.length === 0) {
          throw new Error('Select at least one mounted drive or folder before going LIVE.')
        }

        const session = await createRoomSession(signalingUrl, {
          ttlSeconds: options.ttlSeconds,
          neverExpire: options.neverExpire,
          password: options.password
        })
        activeSessionRef.current = session

        sharedDriveRootsRef.current.clear()
        originallySharedRef.current = []
        advertisedDrivesRef.current = drivesToShare.map((drive) => {
          const random = window.crypto.getRandomValues(new Uint8Array(12))
          const publicId = `d_${Array.from(random, (value) => value.toString(16).padStart(2, '0')).join('')}`
          const realRoot = drive.rootPath || drive.id
          sharedDriveRootsRef.current.set(publicId, realRoot)
          const publicDevice: PublicHostDevice = {
            id: publicId,
            name: drive.name,
            type: drive.type,
            capacity: drive.capacity,
            used: drive.used,
            usedPercent: drive.usedPercent
          }
          originallySharedRef.current.push({
            publicId,
            rootPath: realRoot,
            serial: drive.serial,
            customFolder: drive.customFolder,
            meta: publicDevice
          })
          return publicDevice
        })

        currentKeyRef.current = session.key
        const primaryDrive = drivesToShare[0].id
        hostedDriveIdRef.current = primaryDrive
        setHostedDriveId(primaryDrive)
        setHostedDriveIds(drivesToShare.map((d) => d.id))

        let scopedConfig: { deviceId: string; virtualPath: string } | null = null
        if (options.scopedFile) {
          const matchedIndex = drivesToShare.findIndex(
            (d) => d.id === options.scopedFile?.deviceId || d.rootPath === options.scopedFile?.deviceId
          )
          const publicTargetId =
            matchedIndex >= 0 ? advertisedDrivesRef.current[matchedIndex].id : advertisedDrivesRef.current[0].id
          scopedConfig = {
            deviceId: publicTargetId,
            virtualPath: options.scopedFile.virtualPath
          }
          setScopedShareName(options.scopedFile.name)
        } else {
          setScopedShareName(null)
        }

        const iceResult = await fetchIceServersWithStatus(signalingUrl, {
          roomId: session.roomId,
          token: session.hostToken,
          expiresAt: session.expiresAt,
          keyCommitment: session.keyCommitment,
          role: 'host'
        })
        setTurnActive(iceResult.turnActive)

        const signaling = new SignalingClient(
          signalingUrl,
          session.roomId,
          session.hostToken,
          session.expiresAt,
          session.keyCommitment,
          'host',
          session.neverExpire
        )
        signalingRef.current = signaling

        const peerManager = new PeerManager(signaling, iceResult.iceServers, {
          onDataChannelReady: async (peerId, _channel) => {
            updatePeerCount()
            setStatusText(`Viewer connecting (${peerManager.getConnectedPeerCount()})`)
            try {
              await browseProtocolRef.current?.initiatePeerAuth(peerId)
              void refreshViewerDiagnostics(peerId)
            } catch {
              // Unauthenticated peers cannot access host files
            }
          },
          onDataChannelClose: (peerId) => {
            browseProtocolRef.current?.cancelPeerTransfers(peerId)
            updatePeerCount()
            setViewerSessions((prev) => {
              const existed = prev.some((v) => v.peerId === peerId)
              if (existed) {
                pushToast(`Viewer ${peerId.slice(-6)} disconnected.`, 'info')
              }
              return prev.filter((v) => v.peerId !== peerId)
            })
            setStatusText(`LIVE — ${peerManager.getConnectedPeerCount()} viewer(s)`)
          },
          onBinaryChunk: (peerId, chunk) => {
            browseProtocolRef.current?.handleBinaryChunk(peerId, chunk)
          },
          onControlMessage: (peerId, text) => {
            browseProtocolRef.current?.handleControlMessage(peerId, text)
          },
          onIceGatheringStateChange: (peerId) => {
            void refreshViewerDiagnostics(peerId)
          },
          onIceConnectionStateChange: (peerId) => {
            void refreshViewerDiagnostics(peerId)
          },
          onConnectionStateChange: (peerId) => {
            void refreshViewerDiagnostics(peerId)
          }
        })
        peerManagerRef.current = peerManager

        const browseProtocol = new BrowseProtocol(
          peerManager,
          session.key,
          null,
          sharedDriveRootsRef.current,
          'host',
          session.roomId,
          session.keyHex,
          session.shortCode
        )
        browseProtocol.setHostDevices(advertisedDrivesRef.current)
        browseProtocol.setScopedFile(scopedConfig)
        const allowDl = options.allowDownloads !== false
        setAllowDownloadsState(allowDl)
        browseProtocol.setAllowDownloads(allowDl)
        if (options.approveRequests) browseProtocol.onFileRequests(setFileRequests)
        browseProtocol.setActivityCallback((event) => {
          const now = Date.now()
          setLastActivityAt(now)
            if (event.type === 'peer-authed') {
            appendActivity('peer', `Viewer connected (${event.peerId.slice(-6)})`, 'success')
            pushToast(`Viewer connected (${event.peerId.slice(-6)}).`, 'success')
            setHistoricalDevices((prev) => {
              const existing = prev.find((h) => h.peerId === event.peerId)
              const next = existing
                ? prev.map((h) => (h.peerId === event.peerId ? { ...h, lastSeen: now } : h))
                : [
                    {
                      peerId: event.peerId,
                      firstSeen: now,
                      lastSeen: now,
                      bytesTransferred: 0,
                      connectionType: 'unknown' as const
                    },
                    ...prev
                  ].slice(0, 40)
              try {
                localStorage.setItem('portable_cloud_device_history', JSON.stringify(next))
              } catch {
                // ignore
              }
              return next
            })
            setViewerSessions((prev) => {
              if (prev.some((v) => v.peerId === event.peerId)) return prev
              return [
                ...prev,
                {
                  peerId: event.peerId,
                  connectedAt: now,
                  connectionType: 'unknown',
                  iceState: 'connected',
                  bytesTransferred: 0,
                  lastActivity: now
                }
              ]
            })
            void refreshViewerDiagnostics(event.peerId)
          } else if (event.type === 'transfer-start') {
            if (event.fileName) {
              appendActivity('transfer', `Started sending "${event.fileName}"`, 'info')
              pushToast(`Sending "${event.fileName}" to viewer.`, 'info')
            }
            setViewerSessions((prev) =>
              prev.map((v) =>
                v.peerId === event.peerId
                  ? { ...v, currentFile: event.fileName, lastActivity: now }
                  : v
              )
            )
          } else if (event.type === 'bytes-sent') {
            const delta = event.bytes || 0
            setTotalBytesTransferred((prev) => prev + delta)
            const tw = throughputWindowRef.current
            if (now - tw.windowStart > 2000) {
              tw.windowStart = now
              tw.bytes = delta
            } else {
              tw.bytes += delta
              const elapsedSec = Math.max(0.25, (now - tw.windowStart) / 1000)
              setUploadThroughputBps(Math.round(tw.bytes / elapsedSec))
            }
            setViewerSessions((prev) =>
              prev.map((v) =>
                v.peerId === event.peerId
                  ? { ...v, bytesTransferred: v.bytesTransferred + delta, lastActivity: now }
                  : v
              )
            )
          } else if (event.type === 'transfer-end') {
            setUploadThroughputBps(0)
            setCompletedTransfersCount((c) => c + 1)
            if (event.fileName) {
              appendActivity('transfer', `Finished sending "${event.fileName}"`, 'success')
            }
            setHistoricalDevices((prev) => {
              const next = prev.map((h) =>
                h.peerId === event.peerId
                  ? { ...h, lastSeen: now, bytesTransferred: h.bytesTransferred + (event.bytes || 0) }
                  : h
              )
              try {
                localStorage.setItem('portable_cloud_device_history', JSON.stringify(next))
              } catch {
                // ignore
              }
              return next
            })
            setViewerSessions((prev) =>
              prev.map((v) =>
                v.peerId === event.peerId ? { ...v, currentFile: undefined, lastActivity: now } : v
              )
            )
          }
        })
        browseProtocolRef.current = browseProtocol

        const attachSignalingHandlers = (sig: SignalingClient): void => {
          sig.onMessage(async (msg) => {
            if (msg.t === 'welcome' && msg.peers.length > 0) {
              setSignalingStatus('connected')
              for (const peerId of msg.peers) {
                try {
                  await peerManager.initiateConnection(peerId)
                } catch (err) {
                  console.error('Failed to initiate connection to existing peer', peerId, err)
                }
              }
            } else if (msg.t === 'peer-joined') {
              try {
                await peerManager.initiateConnection(msg.id)
              } catch (err) {
                console.error('Failed to initiate connection to peer', msg.id, err)
              }
            } else if (msg.t === 'signal') {
              try {
                await peerManager.handleSignal(msg)
              } catch (err) {
                console.error('Failed to handle WebRTC signal from peer', msg.from, err)
              }
            } else if (msg.t === 'peer-left') {
              browseProtocolRef.current?.cancelPeerTransfers(msg.id)
              peerManager.closePeer(msg.id)
              updatePeerCount()
              setViewerSessions((prev) => prev.filter((v) => v.peerId !== msg.id))
            } else if (msg.t === 'close' && !manualStopRef.current && roleRef.current === 'host') {
              const reason = (msg.reason || '').toLowerCase()
              if (reason.includes('revoked') || reason.includes('expired') || reason.includes('host')) {
                setSignalingStatus('disconnected')
                pushToast('Signaling session ended by server.', 'warning')
                cleanupConnections()
                return
              }
              if (hostReconnectAttemptsRef.current >= 3) {
                setSignalingStatus('disconnected')
                setStatusText('Signaling connection lost')
                return
              }
              hostReconnectAttemptsRef.current += 1
              const delayMs = 1500 * Math.pow(2, hostReconnectAttemptsRef.current - 1)
              setSignalingStatus('reconnecting')
              setStatusText('Signaling interrupted — reconnecting…')
              reconnectTimerRef.current = window.setTimeout(async () => {
                reconnectTimerRef.current = null
                const currentSess = activeSessionRef.current
                if (!currentSess || manualStopRef.current || roleRef.current !== 'host') return
                try {
                  const nextSig = new SignalingClient(
                    signalingUrl,
                    currentSess.roomId,
                    currentSess.hostToken,
                    currentSess.expiresAt,
                    currentSess.keyCommitment,
                    'host',
                    currentSess.neverExpire
                  )
                  signalingRef.current = nextSig
                  attachSignalingHandlers(nextSig)
                  await nextSig.connect()
                  hostReconnectAttemptsRef.current = 0
                  setSignalingStatus('connected')
                  setStatusText('LIVE — Your Cloud Is Online')
                  pushToast('Reconnected to signaling server.', 'success')
                } catch {
                  setSignalingStatus('disconnected')
                }
              }, delayMs)
            }
          })
        }

        attachSignalingHandlers(signaling)

        await signaling.connect()
        setSignalingStatus('connected')
        setLastActivityAt(Date.now())

        const resolvedViewerBase = getPublicViewerUrl(lanIps[0], signalingUrl)
        const builtShare = buildSharingUrl({
          shortCode: session.shortCode,
          roomCode: session.code,
          viewerBaseUrl: resolvedViewerBase,
          lanIp: lanIps[0]
        })

        roleRef.current = 'host'
        setIsOnline(true)
        setRole('host')
        setRoomCode(session.code)
        setShortCode(session.shortCode)
        setShareUrl(builtShare.url)
        setShareUrlLoopbackWarning(builtShare.isLoopbackWarning)
        setExpiresAt(session.expiresAt)
        setNeverExpire(session.neverExpire)
        setPasswordProtected(session.passwordProtected)
        setStatusText('LIVE — Your Cloud Is Online')
        appendActivity('session', `Started LIVE session (${drivesToShare.map((d) => d.name).join(', ')})`, 'success')
        const histId = `sess_${Date.now().toString(36)}`
        activeSessionHistoryIdRef.current = histId
        setSessionHistory((prev) => {
          const next: SessionHistoryEntry[] = [
            {
              id: histId,
              startedAt: Date.now(),
              driveNames: drivesToShare.map((d) => d.name),
              shortCodePrefix: session.shortCode ? `${session.shortCode.slice(0, 7)}••••` : undefined,
              neverExpire: session.neverExpire,
              passwordProtected: session.passwordProtected,
              allowDownloads: allowDl,
              status: 'active' as const
            },
            ...prev
          ].slice(0, 30)
          try {
            localStorage.setItem('portable_cloud_sharing_history', JSON.stringify(next))
          } catch {
            // ignore
          }
          return next
        })
        pushToast(
          session.shortCode ? `Cloud is LIVE! Share code: ${session.shortCode}` : 'Cloud is LIVE!',
          'success'
        )

        if (!session.neverExpire) {
          const msUntilExpiry = Math.max(5000, session.expiresAt * 1000 - Date.now())
          expiryTimerRef.current = window.setTimeout(() => {
            pushToast('Sharing session expired automatically.', 'warning')
            void revokeRoomSession(signalingUrl, session)
            cleanupConnections()
          }, Math.min(msUntilExpiry, 2147483000))
        }

        return session.shortCode || session.code
      } catch (err: any) {
        cleanupConnections()
        const msg = err?.message || 'Could not connect to Portable Cloud service'
        setErrorText(msg)
        setStatusText('Error')
        pushToast(msg, 'error')
        throw err
      }
    },
    [cleanupConnections, lanIps, pushToast, refreshViewerDiagnostics, signalingUrl, updatePeerCount]
  )

  const extendSession = useCallback(
    async (options: { addSeconds?: number; ttlSeconds?: number; neverExpire?: boolean }) => {
      const current = activeSessionRef.current
      if (!current || roleRef.current !== 'host') {
        throw new Error('No active host session to extend.')
      }
      const updated = await extendRoomSession(signalingUrl, current, options)
      activeSessionRef.current = updated
      setRoomCode(updated.code)
      setExpiresAt(updated.expiresAt)
      setNeverExpire(updated.neverExpire)
      if (expiryTimerRef.current !== null) {
        window.clearTimeout(expiryTimerRef.current)
        expiryTimerRef.current = null
      }
      if (!updated.neverExpire) {
        const msUntilExpiry = Math.max(5000, updated.expiresAt * 1000 - Date.now())
        expiryTimerRef.current = window.setTimeout(() => {
          pushToast('Sharing session expired automatically.', 'warning')
          void revokeRoomSession(signalingUrl, updated)
          cleanupConnections()
        }, Math.min(msUntilExpiry, 2147483000))
      }
      pushToast(
        updated.neverExpire ? 'Session set to Never Expire until stopped.' : 'Session duration updated.',
        'success'
      )
    },
    [cleanupConnections, pushToast, signalingUrl]
  )

  const goOffline = useCallback(async () => {
    const active = activeSessionRef.current
    if (active) {
      await revokeRoomSession(signalingUrl, active)
    }
    const histId = activeSessionHistoryIdRef.current
    if (histId) {
      activeSessionHistoryIdRef.current = null
      setSessionHistory((prev) => {
        const next = prev.map((s) => (s.id === histId ? { ...s, status: 'stopped' as const, endedAt: Date.now() } : s))
        try {
          localStorage.setItem('portable_cloud_sharing_history', JSON.stringify(next))
        } catch {
          // ignore
        }
        return next
      })
    }
    appendActivity('session', 'Cloud sharing stopped and room revoked', 'info')
    cleanupConnections()
    pushToast('Cloud sharing stopped and session revoked.', 'info')
  }, [appendActivity, cleanupConnections, pushToast, signalingUrl])

  const disconnectViewer = useCallback(
    (peerId: string) => {
      browseProtocolRef.current?.cancelPeerTransfers(peerId, 'Disconnected by host')
      signalingRef.current?.send({ t: 'kick', to: peerId })
      peerManagerRef.current?.closePeer(peerId)
      updatePeerCount()
      setViewerSessions((prev) => prev.filter((v) => v.peerId !== peerId))
      pushToast(`Disconnected viewer ${peerId.slice(-6)}.`, 'info')
    },
    [pushToast, updatePeerCount]
  )

  // VIEWER: Connect to remote host with short code, sharing URL, or full PORT code
  const disconnectAllViewers = useCallback(() => {
    const ids = viewerSessions.map((v) => v.peerId)
    for (const peerId of ids) {
      browseProtocolRef.current?.cancelPeerTransfers(peerId, 'Disconnected by host')
      signalingRef.current?.send({ t: 'kick', to: peerId })
      peerManagerRef.current?.closePeer(peerId)
    }
    updatePeerCount()
    setViewerSessions([])
    if (ids.length > 0) {
      pushToast(`Disconnected all ${ids.length} viewer(s).`, 'info')
    }
  }, [pushToast, updatePeerCount, viewerSessions])

  const exportSanitizedDiagnostics = useCallback((): string => {
    return JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        app: 'portable-cloud-desktop',
        role: roleRef.current,
        isOnline,
        signalingStatus,
        configValid: configValidation.valid,
        isLocalDev: configValidation.isLocalDev,
        turnActive,
        neverExpire,
        passwordProtected,
        hostedDriveCount: hostedDriveIds.length,
        connectedPeers,
        totalBytesTransferred,
        lastActivityAt: lastActivityAt ? new Date(lastActivityAt).toISOString() : null,
        reconnectionAttempts: hostReconnectAttemptsRef.current,
        viewers: viewerSessions.map((v) => ({
          idSuffix: v.peerId.slice(-4),
          connectionType: v.connectionType,
          iceState: v.iceState,
          iceGatheringState: v.iceGatheringState ?? 'unknown',
          localCandidateType: v.localCandidateType ?? null,
          remoteCandidateType: v.remoteCandidateType ?? null,
          transportProtocol: v.transportProtocol ?? null,
          rttMs: v.rttMs ?? null,
          connectDurationMs: v.connectDurationMs ?? null,
          failureCount: v.failureCount ?? 0,
          bytesTransferred: v.bytesTransferred
        }))
      },
      null,
      2
    )
  }, [
    configValidation.isLocalDev,
    configValidation.valid,
    connectedPeers,
    hostedDriveIds.length,
    isOnline,
    lastActivityAt,
    neverExpire,
    passwordProtected,
    signalingStatus,
    totalBytesTransferred,
    turnActive,
    viewerSessions
  ])
  const joinRoomInternal = useCallback(
    async (code: string, password?: string, forceRelay = false): Promise<void> => {
      cleanupConnections()
      setErrorText(null)
      setStatusText(forceRelay ? 'Trying secure TURN relay…' : 'Connecting…')

      let handshakeTimer: number | null = null
      const clearHandshakeTimer = (): void => {
        if (handshakeTimer !== null) {
          window.clearTimeout(handshakeTimer)
          handshakeTimer = null
        }
      }

      try {
        const resolved = await resolveJoinInput(signalingUrl, code, password)
        currentKeyRef.current = resolved.mode === 'full' ? resolved.key : null

        const iceResult = await fetchIceServersWithStatus(signalingUrl, {
          roomId: resolved.roomId,
          token: resolved.token,
          expiresAt: resolved.expiresAt,
          keyCommitment: resolved.keyCommitment,
          role: 'viewer'
        })
        setTurnActive(iceResult.turnActive)

        const signaling = new SignalingClient(
          signalingUrl,
          resolved.roomId,
          resolved.token,
          resolved.expiresAt,
          resolved.keyCommitment,
          'viewer'
        )
        signalingRef.current = signaling

        let dcOpened = false
        let sawHostInfo = false
        let closedOrLeft = false

        const peerManager = new PeerManager(
          signaling,
          iceResult.iceServers,
          {
            onDataChannelReady: (_peerId) => {
              dcOpened = true
              clearHandshakeTimer()
              updatePeerCount()
              setStatusText('Connected to remote drive!')
            },
            onDataChannelClose: (peerId) => {
              browseProtocolRef.current?.cancelPeerTransfers(peerId)
              updatePeerCount()
              setStatusText('Disconnected from host')
            },
            onBinaryChunk: (peerId, chunk) => {
              browseProtocolRef.current?.handleBinaryChunk(peerId, chunk)
            },
            onControlMessage: (peerId, text) => {
              try {
                const frame = JSON.parse(text) as {
                  t?: string
                  devices?: PublicHostDevice[]
                  deviceId?: string
                  deviceName?: string
                  reason?: string
                }
                if (frame.t === 'host-info' && Array.isArray(frame.devices)) {
                  sawHostInfo = true
                  clearHandshakeTimer()
                  const drives: Device[] = frame.devices.map((drive) => ({
                    ...drive,
                    id: `remote_${peerId}_${drive.id}`,
                    remoteDeviceId: drive.id,
                    name: `${drive.name} (Remote)`,
                    source: 'remote',
                    peerId,
                    status: 'online',
                    health: 'Healthy',
                    rootPath: '/'
                  }))
                  setRemoteDevices(drives)
                  setStatusText(`Online: ${drives.length} remote drive(s) available`)
                  return
                }
                if (frame.t === 'drive-removed' && frame.deviceId) {
                  setRemoteDevices((prev) => prev.filter((d) => d.remoteDeviceId !== frame.deviceId))
                  pushToast(frame.reason || `${frame.deviceName || 'Remote drive'} was disconnected.`, 'warning')
                  return
                }
              } catch {
                // ignore non-JSON or malformed frame
              }
              void browseProtocolRef.current?.handleControlMessage(peerId, text)
            },
            onConnectionStateChange: (peerId, state) => {
              if (state === 'connected') {
                void peerManager.getConnectionDiagnostics(peerId).then((diag) => {
                  if (diag.connectionType === 'relayed') {
                    setStatusText('Connected through secure relay.')
                  }
                })
              } else if (state === 'failed') {
                clearHandshakeTimer()
                if (!dcOpened && !forceRelay && iceResult.turnActive && !closedOrLeft) {
                  closedOrLeft = true
                  void joinRoomInternal(code, password, true).catch(() => {})
                  return
                }
                closedOrLeft = true
                cleanupConnections()
                setErrorText(
                  iceResult.turnActive
                    ? 'Direct P2P and TURN relay both failed. Check both networks and try again.'
                    : 'Direct peer-to-peer connection failed (free STUN only; no TURN relay configured). Both devices may be behind strict NATs or firewalls.'
                )
                setStatusText('Connection failed.')
              }
            }
          },
          forceRelay ? 'relay' : 'all'
        )
        peerManagerRef.current = peerManager

        const browseProtocol = new BrowseProtocol(
          peerManager,
          resolved.mode === 'full' ? resolved.key : null,
          null,
          new Map(),
          'viewer',
          resolved.roomId,
          null,
          resolved.mode === 'shortcode' ? resolved.shortCode : null,
          resolved.keyCommitment
        )
        browseProtocolRef.current = browseProtocol

        signaling.onMessage(async (msg) => {
          if (msg.t === 'signal') {
            await peerManager.handleSignal(msg)
          } else if (msg.t === 'peer-left' && msg.id === 'host') {
            if (msg.temporary) {
              setStatusText('Host connection interrupted — waiting for reconnection…')
              return
            }
            setStatusText('Host went offline')
            setRemoteDevices([])
          } else if (msg.t === 'close') {
            closedOrLeft = true
            clearHandshakeTimer()
            browseProtocol.cancelPeerTransfers('host', msg.reason || 'Sharing session ended')
            cleanupConnections()
            setStatusText(msg.reason || 'Sharing session ended')
          }
        })

        await signaling.connect()

        roleRef.current = 'viewer'
        setIsOnline(true)
        setRole('viewer')
        setRoomCode(resolved.normalizedCode)
        setStatusText(forceRelay ? 'Connecting via secure relay…' : 'Connecting to host…')

        if (!dcOpened) {
          handshakeTimer = window.setTimeout(() => {
            if (sawHostInfo || closedOrLeft || signalingRef.current !== signaling) return
            if (!forceRelay && iceResult.turnActive) {
              closedOrLeft = true
              void joinRoomInternal(code, password, true).catch(() => {})
              return
            }
            closedOrLeft = true
            cleanupConnections()
            setErrorText(
              iceResult.turnActive
                ? 'Connection timed out: unable to reach host directly or via TURN relay.'
                : 'Direct P2P connection timed out (free STUN only; no TURN relay configured). Try the same Wi-Fi network or add a TURN provider later.'
            )
            setStatusText('Connection failed.')
          }, 22000)
        }
      } catch (err: any) {
        clearHandshakeTimer()
        cleanupConnections()
        const msg = err?.message || 'Could not connect to room'
        setErrorText(msg)
        setStatusText('Error')
        throw err
      }
    },
    [cleanupConnections, pushToast, signalingUrl, updatePeerCount]
  )

  const joinRoom = useCallback(
    async (code: string, password?: string): Promise<void> => {
      return joinRoomInternal(code, password, false)
    },
    [joinRoomInternal]
  )

  const leaveRoom = useCallback(() => {
    cleanupConnections()
  }, [cleanupConnections])

  // Browse remote directory
  const browseRemoteDirectory = useCallback(async (device: Device, dirPath: string): Promise<FileItem[]> => {
    if (!browseProtocolRef.current) {
      throw new Error('Not connected to remote drive')
    }
    const peerId = device.peerId || 'host'
    const targetPath = dirPath || device.rootPath || '/'
    return browseProtocolRef.current.listDirectory(peerId, device.remoteDeviceId || device.id, targetPath)
  }, [])

  const getRemoteFileRange = useCallback(
    async (
      device: Device,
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
      const peerId = device.peerId || 'host'
      return browseProtocolRef.current.getFileRange(
        peerId,
        device.remoteDeviceId || device.id,
        filePath,
        offset,
        length,
        mimeType,
        signal,
        preview
      )
    },
    []
  )

  const thumbCacheRef = useRef<Map<string, string | null>>(new Map())
  const thumbInflightRef = useRef<Map<string, Promise<string | null>>>(new Map())

  const probeRemoteVideo = useCallback(
    async (device: Device, filePath: string) => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }
      const peerId = device.peerId || 'host'
      return browseProtocolRef.current.probeRemoteVideo(peerId, device.remoteDeviceId || device.id, filePath)
    },
    []
  )

  const prepareRemoteVideoPreview = useCallback(
    async (device: Device, filePath: string) => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }
      const peerId = device.peerId || 'host'
      return browseProtocolRef.current.prepareRemoteVideoPreview(peerId, device.remoteDeviceId || device.id, filePath)
    },
    []
  )

  const getRemotePhotoThumbnail = useCallback(
    async (device: Device, filePath: string, size: 'sm' | 'md' = 'sm', signal?: AbortSignal): Promise<string | null> => {
      const cacheKey = `photo:${size}:${device.id}:${filePath}`
      if (thumbCacheRef.current.has(cacheKey)) {
        return thumbCacheRef.current.get(cacheKey) ?? null
      }
      if (!browseProtocolRef.current) return null
      let inflight = thumbInflightRef.current.get(cacheKey)
      if (!inflight) {
        const peerId = device.peerId || 'host'
        inflight = browseProtocolRef.current
          .getRemotePhotoThumbnail(peerId, device.remoteDeviceId || device.id, filePath, size, signal)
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
    async (device: Device, filePath: string, signal?: AbortSignal): Promise<string | null> => {
      const cacheKey = `${device.id}:${filePath}`
      if (thumbCacheRef.current.has(cacheKey)) {
        return thumbCacheRef.current.get(cacheKey) ?? null
      }
      if (!browseProtocolRef.current) return null
      let inflight = thumbInflightRef.current.get(cacheKey)
      if (!inflight) {
        const peerId = device.peerId || 'host'
        inflight = browseProtocolRef.current
          .getRemoteVideoThumbnail(peerId, device.remoteDeviceId || device.id, filePath, signal)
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

  // Stream remote file as in-memory Blob for preview
  const getRemoteFileBlob = useCallback(
    async (
      device: Device,
      filePath: string,
      mimeType = 'application/octet-stream',
      onProgress?: (p: number) => void,
      signal?: AbortSignal,
      preview = false
    ): Promise<Blob> => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }
      const peerId = device.peerId || 'host'
      return browseProtocolRef.current.getFileBlob(
        peerId,
        device.remoteDeviceId || device.id,
        filePath,
        mimeType,
        (p) => {
          if (onProgress) onProgress(p)
        },
        signal,
        preview
      )
    },
    []
  )

  // Download remote file to local Downloads folder
  const downloadRemoteFile = useCallback(
    async (device: Device, file: FileItem, onProgress?: (p: number) => void): Promise<string> => {
      if (!browseProtocolRef.current) {
        throw new Error('Not connected to remote drive')
      }
      const dlId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
      const sizeNum = Number(file.size || 0) || 0
      setDesktopDownloads((prev) => [
        { id: dlId, name: file.name, path: file.path, size: sizeNum, progress: 0, status: 'downloading', ts: Date.now() },
        ...prev.slice(0, 39)
      ])
      const peerId = device.peerId || 'host'
      try {
        const savedPath = await browseProtocolRef.current.downloadFileToDisk(
          peerId,
          device.remoteDeviceId || device.id,
          file.path,
          file.name,
          (p) => {
            setDesktopDownloads((prev) => prev.map((d) => (d.id === dlId ? { ...d, progress: p } : d)))
            if (onProgress) onProgress(p)
          }
        )
        setCompletedTransfersCount((c) => c + 1)
        setDesktopDownloads((prev) =>
          prev.map((d) => (d.id === dlId ? { ...d, progress: 1, status: 'completed', savedPath } : d))
        )
        appendActivity('transfer', `Downloaded "${file.name}"`, 'success')
        return savedPath
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Download failed'
        setFailedTransfersCount((c) => c + 1)
        setDesktopDownloads((prev) => prev.map((d) => (d.id === dlId ? { ...d, status: 'failed', error: msg } : d)))
        appendActivity('transfer', `Download failed for "${file.name}": ${msg}`, 'error')
        throw err
      }
    },
    [appendActivity]
  )

  useEffect(() => {
    const onUnload = (): void => {
      const active = activeSessionRef.current
      if (active && roleRef.current === 'host') {
        void revokeRoomSession(signalingUrl, active)
      }
    }
    window.addEventListener('beforeunload', onUnload)
    return () => {
      window.removeEventListener('beforeunload', onUnload)
      cleanupConnections()
    }
  }, [cleanupConnections, signalingUrl])

  return (
    <P2PContext.Provider
      value={{
        isOnline,
        role,
        roomCode,
        shortCode,
        shareUrl,
        shareUrlLoopbackWarning,
        lanIps,
        expiresAt,
        neverExpire,
        passwordProtected,
        allowDownloads,
        setAllowDownloads,
        fileRequests,
        decideRequest: (peerId, reqId, accept) => browseProtocolRef.current?.decideRequest(peerId, reqId, accept),
        scopedShareName,
        turnActive,
        hostedDriveId,
        hostedDriveIds,
        connectedPeers,
        viewerSessions,
        historicalDevices,
        sessionHistory,
        desktopDownloads,
        totalBytesTransferred,
        completedTransfersCount,
        failedTransfersCount,
        uploadThroughputBps,
        activityLog,
        clearActivityLog,
        clearSessionHistory,
        clearDesktopDownloads,
        remoteDevices,
        signalingUrl,
        setSignalingUrl,
        publicViewerUrl,
        setPublicViewerUrl,
        configValidation,
        signalingStatus,
        storagePausedWarning,
        lastActivityAt,
        statusText,
        errorText,
        toasts,
        dismissToast,
        pushToast,
        appendActivity,
        syncAvailableLocalDrives,
        goOnline,
        extendSession,
        goOffline,
        disconnectViewer,
        disconnectAllViewers,
        exportSanitizedDiagnostics,
        joinRoom,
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
