import { useState, useEffect, useMemo } from 'react'
import {
  Cloud,
  Radio,
  Plus,
  RefreshCw,
  Settings,
  Copy,
  Check,
  QrCode as QrIcon,
  Shield,
  Usb,
  HardDrive,
  CircuitBoard,
  Folder,
  Link2,
  Power,
  Users,
  Lock,
  Loader2,
  AlertTriangle,
  ArrowRight,
  Globe,
  Download,
  Share2,
  Clock
} from 'lucide-react'
import { useDevices } from '../context/useDevices'
import { useP2P } from '../p2p/useP2P'
import { Device } from '../data/Device'
import QrCode, { downloadQrPng } from '../components/QrCode/QrCode'
import styles from './HomePage.module.css'

const ONBOARDING_KEY = 'portable_cloud_onboarding_done'
const DEFAULT_TTL_KEY = 'portable_cloud_default_ttl_seconds'
const DEFAULT_DRIVE_KEY = 'portable_cloud_default_drive_id'

type DurationChoice = '900' | '1800' | '3600' | '10800' | '21600' | '43200' | '86400' | 'custom' | 'never'

interface HomePageProps {
  onOpenFiles: () => void
  onOpenSettings: () => void
}

function getStorageIcon(device: Device): JSX.Element {
  if (device.customFolder) return <Folder size={16} />
  if (device.type === 'usb') return <Usb size={16} />
  if (device.type === 'ssd') return <CircuitBoard size={16} />
  return <HardDrive size={16} />
}

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function formatDuration(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(totalSec / 3600)
  const m = Math.floor((totalSec % 3600) / 60)
  const s = totalSec % 60
  if (h > 0) return `${h}h ${m}m ${String(s).padStart(2, '0')}s`
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`
  return `${s}s`
}

function HomePage({ onOpenFiles, onOpenSettings }: HomePageProps): JSX.Element {
  const {
    devices,
    onlineDevices,
    activeDevice,
    setActiveDevice,
    refreshDevices,
    addStorageFolder,
    removeStorageFolder,
    isScanning
  } = useDevices()

  const {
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
    scopedShareName,
    turnActive,
    hostedDriveIds,
    connectedPeers,
    viewerSessions,
    totalBytesTransferred,
    uploadThroughputBps,
    activityLog,
    signalingStatus,
    storagePausedWarning,
    configValidation,
    goOnline,
    extendSession,
    goOffline,
    disconnectViewer,
    disconnectAllViewers,
    joinRoom,
    pushToast
  } = useP2P()

  const localDevices = useMemo(() => devices.filter((d) => d.source !== 'remote'), [devices])
  const onlineLocal = useMemo(
    () => onlineDevices.filter((d) => d.source !== 'remote'),
    [onlineDevices]
  )

  const [selectedDriveIds, setSelectedDriveIds] = useState<string[]>(() => {
    const saved = localStorage.getItem(DEFAULT_DRIVE_KEY)
    return saved ? [saved] : []
  })
  const [durationChoice, setDurationChoice] = useState<DurationChoice>(() => {
    const saved = localStorage.getItem(DEFAULT_TTL_KEY) || '3600'
    if (saved === 'never') return 'never'
    if (['900', '1800', '3600', '10800', '21600', '43200', '86400'].includes(saved)) {
      return saved as DurationChoice
    }
    return '3600'
  })
  const [customMinutes, setCustomMinutes] = useState('45')
  const [password, setPassword] = useState('')
  const [approveRequests, setApproveRequests] = useState(false)
  const [allowDownloadsPref, setAllowDownloadsPref] = useState(
    () => localStorage.getItem('portable_cloud_default_allow_downloads') !== 'false'
  )
  const [startingLive, setStartingLive] = useState(false)
  const [stoppingLive, setStoppingLive] = useState(false)
  const [extending, setExtending] = useState(false)
  const [confirmStop, setConfirmStop] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const [copiedType, setCopiedType] = useState<'code' | 'link' | 'full' | null>(null)
  const [showQr, setShowQr] = useState(true)
  const [showLegacyCode, setShowLegacyCode] = useState(false)
  const [showJoinRemote, setShowJoinRemote] = useState(false)
  const [joinCode, setJoinCode] = useState('')
  const [joining, setJoining] = useState(false)
  const [joinError, setJoinError] = useState<string | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [showOnboarding, setShowOnboarding] = useState(
    () => !localStorage.getItem(ONBOARDING_KEY)
  )

  useEffect(() => {
    if (!isOnline) return
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [isOnline])

  useEffect(() => {
    if (onlineLocal.length === 0) return
    setSelectedDriveIds((prev) => {
      const valid = prev.filter((id) => onlineLocal.some((d) => d.id === id))
      if (valid.length > 0) return valid
      const preferred =
        (activeDevice && activeDevice.source !== 'remote' && activeDevice.status === 'online'
          ? activeDevice.id
          : null) ||
        localStorage.getItem(DEFAULT_DRIVE_KEY) ||
        onlineLocal[0].id
      return onlineLocal.some((d) => d.id === preferred) ? [preferred] : [onlineLocal[0].id]
    })
  }, [onlineLocal, activeDevice])

  const toggleDriveSelection = (device: Device): void => {
    if (device.status !== 'online' || isOnline) return
    setActiveDevice(device)
    setSelectedDriveIds((prev) => {
      if (prev.includes(device.id)) {
        return prev.length > 1 ? prev.filter((id) => id !== device.id) : prev
      }
      return [...prev, device.id]
    })
  }

  const handleGoLive = async (): Promise<void> => {
    setLocalError(null)

    let ttlSeconds = 3600
    let isNeverExpire = false
    if (durationChoice === 'never') {
      isNeverExpire = true
    } else if (durationChoice === 'custom') {
      const mins = Math.round(Number(customMinutes))
      if (!Number.isFinite(mins) || mins < 5 || mins > 1440) {
        setLocalError('Custom duration must be between 5 and 1440 minutes (24 hours).')
        return
      }
      ttlSeconds = mins * 60
    } else {
      ttlSeconds = Number(durationChoice)
    }

    setStartingLive(true)
    setConfirmStop(false)
    setShowQr(true)
    try {
      await goOnline(selectedDriveIds, {
        ttlSeconds,
        neverExpire: isNeverExpire,
        password: password.trim() || undefined,
        approveRequests: approveRequests && allowDownloadsPref,
        allowDownloads: allowDownloadsPref
      })
      setPassword('')
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to start sharing session.')
    } finally {
      setStartingLive(false)
    }
  }

  const handleStopLive = async (): Promise<void> => {
    if (connectedPeers > 0 && !confirmStop) {
      setConfirmStop(true)
      return
    }
    setStoppingLive(true)
    setConfirmStop(false)
    try {
      await goOffline()
    } finally {
      setStoppingLive(false)
    }
  }

  const handleExtend = async (opts: { addSeconds?: number; neverExpire?: boolean }): Promise<void> => {
    setExtending(true)
    try {
      await extendSession(opts)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not extend session.', 'error')
    } finally {
      setExtending(false)
    }
  }

  const copyValue = (text: string | null, kind: 'code' | 'link' | 'full'): void => {
    if (!text) return
    void navigator.clipboard.writeText(text)
    setCopiedType(kind)
    window.setTimeout(() => setCopiedType(null), 2000)
  }

  const handleNativeShare = async (): Promise<void> => {
    const shareTarget = shareUrl || shortCode || roomCode
    if (!shareTarget) return
    if (typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: 'Portable Cloud — Access Shared Drive',
          text: shortCode ? `Join my Portable Cloud drive with code: ${shortCode}` : 'Join my Portable Cloud drive',
          url: shareUrl || undefined
        })
        return
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
      }
    }
    copyValue(shareUrl || shortCode || roomCode, 'link')
    pushToast('Sharing link copied to clipboard.', 'success')
  }

  const handleJoinRemote = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!joinCode.trim()) return
    setJoining(true)
    setJoinError(null)
    try {
      await joinRoom(joinCode.trim())
      setJoinCode('')
      onOpenFiles()
    } catch (err) {
      setJoinError(err instanceof Error ? err.message : 'Unable to connect to remote room.')
    } finally {
      setJoining(false)
    }
  }

  const finishOnboarding = (): void => {
    localStorage.setItem(ONBOARDING_KEY, '1')
    setShowOnboarding(false)
  }

  const expiresRemainingMs = expiresAt ? Math.max(0, expiresAt * 1000 - nowMs) : 0
  const nearExpiryCritical = !neverExpire && expiresAt !== null && expiresRemainingMs > 0 && expiresRemainingMs <= 60_000
  const nearExpiryWarn = !neverExpire && expiresAt !== null && expiresRemainingMs > 60_000 && expiresRemainingMs <= 300_000
  const isHosting = isOnline && role === 'host'

  return (
    <div className={styles.home}>
      {/* Hero */}
      <header className={styles.hero}>
        <div className={styles.brandGroup}>
          <div className={styles.logoBox}>
            <Cloud size={22} />
          </div>
          <div>
            <div className={styles.brandTitle}>Portable Cloud</div>
            <div className={styles.brandSubtitle}>
              Your personal cloud. Files stay on your device — accessible anywhere.
            </div>
          </div>
        </div>
        <div className={styles.heroRight}>
          <div className={`${styles.statusPill} ${isOnline ? styles.statusPillLive : ''}`}>
            <span className={styles.statusDot} />
            <span>{isHosting ? 'LIVE' : isOnline ? 'Viewer Online' : 'Offline'}</span>
          </div>
          <button className={styles.iconBtn} onClick={onOpenSettings} title="Open Settings">
            <Settings size={14} />
            <span>Settings</span>
          </button>
        </div>
      </header>

      {!configValidation.valid && configValidation.warning && (
        <div className={styles.warningBanner}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} color="#f59e0b" />
            <span>{configValidation.warning}</span>
          </div>
          <button className={styles.iconBtn} onClick={onOpenSettings}>
            Configure
          </button>
        </div>
      )}

      {storagePausedWarning && (
        <div className={styles.warningBanner}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <AlertTriangle size={16} color="#ef4444" />
            <span>{storagePausedWarning}</span>
          </div>
          <button className={styles.iconBtn} onClick={() => void refreshDevices()}>
            Rescan
          </button>
        </div>
      )}

      {/* Active LIVE Session Panel */}
      {isHosting && (
        <section className={`${styles.card} ${styles.livePanel}`}>
          <div className={styles.cardHeader}>
            <div className={styles.cardTitle}>
              LIVE — Your Cloud Is Online {scopedShareName ? `(${scopedShareName})` : ''}
            </div>
            <div className={styles.headerActions}>
              <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                Signaling: {signalingStatus === 'reconnecting' ? 'Reconnecting…' : signalingStatus}
                {' · '}
                {turnActive ? 'Direct P2P + TURN Relay Ready' : 'Direct P2P / STUN'}
              </span>
            </div>
          </div>

          {(nearExpiryWarn || nearExpiryCritical) && (
            <div className={styles.warningBanner}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Clock size={15} color={nearExpiryCritical ? '#ef4444' : '#f59e0b'} />
                <span>
                  {nearExpiryCritical
                    ? 'Session expires in less than 1 minute!'
                    : 'Session expires in under 5 minutes.'}
                </span>
              </div>
              <button
                className={`${styles.btn} ${styles.btnPrimary}`}
                onClick={() => void handleExtend({ addSeconds: 1800 })}
                disabled={extending}
              >
                {extending ? 'Extending…' : 'Extend +30m'}
              </button>
            </div>
          )}

          {shareUrlLoopbackWarning && (
            <div className={styles.warningBanner}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <AlertTriangle size={15} color="#f59e0b" />
                <span>
                  Sharing link uses <code>localhost</code>, which other devices cannot reach.
                  {lanIps.length > 0
                    ? ` Detected LAN IP: ${lanIps[0]}`
                    : ' Connect to Wi-Fi or set your Public Web Viewer URL in Settings.'}
                </span>
              </div>
              <button className={styles.iconBtn} onClick={onOpenSettings}>
                Settings
              </button>
            </div>
          )}

          <div className={styles.codeShowcase}>
            <div style={{ minWidth: 0, flex: '1 1 260px' }}>
              <div className={styles.codeLabel}>Sharing Code</div>
              <div className={styles.shortCodeValue}>{shortCode || 'Direct Code Only'}</div>
              <div className={styles.codeMeta}>
                <span>
                  {neverExpire
                    ? 'No expiry — Active until stopped'
                    : `Expires in ${formatDuration(expiresRemainingMs)}`}
                </span>
                <span>•</span>
                <span>{hostedDriveIds.length} storage active</span>
                {passwordProtected && (
                  <>
                    <span>•</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Lock size={11} /> Password protected
                    </span>
                  </>
                )}
              </div>
              {shareUrl && (
                <div className={styles.shareLinkPreview} title={shareUrl}>
                  {shareUrl}
                </div>
              )}
            </div>

            <div className={styles.actionRow}>
              {shortCode && (
                <button className={styles.btn} onClick={() => copyValue(shortCode, 'code')}>
                  {copiedType === 'code' ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
                  <span>{copiedType === 'code' ? 'Copied' : 'Copy Code'}</span>
                </button>
              )}
              {shareUrl && (
                <button className={styles.btn} onClick={() => copyValue(shareUrl, 'link')}>
                  {copiedType === 'link' ? <Check size={14} color="#10b981" /> : <Link2 size={14} />}
                  <span>{copiedType === 'link' ? 'Copied' : 'Copy Link'}</span>
                </button>
              )}
              {shareUrl && (
                <button className={styles.btn} onClick={() => void handleNativeShare()}>
                  <Share2 size={14} />
                  <span>Share</span>
                </button>
              )}
              {shareUrl && (
                <button className={styles.btn} onClick={() => setShowQr((s) => !s)}>
                  <QrIcon size={14} />
                  <span>{showQr ? 'Hide QR' : 'Show QR'}</span>
                </button>
              )}
              {!neverExpire && (
                <button
                  className={styles.btn}
                  onClick={() => void handleExtend({ addSeconds: 3600 })}
                  disabled={extending}
                  title="Add 1 hour to session"
                >
                  <Clock size={14} />
                  <span>+1h</span>
                </button>
              )}
              {!neverExpire && (
                <button
                  className={styles.btn}
                  onClick={() => void handleExtend({ neverExpire: true })}
                  disabled={extending}
                  title="Keep active until stopped"
                >
                  <span>No Expiry</span>
                </button>
              )}
              <button
                className={styles.btn}
                onClick={() => {
                  setAllowDownloads(!allowDownloads)
                  pushToast(!allowDownloads ? 'Viewer downloads enabled.' : 'Session switched to preview-only (downloads blocked).', 'info')
                }}
                title="Toggle whether viewers can download full files or only browse/preview"
              >
                <Download size={14} />
                <span>{allowDownloads ? 'Downloads: Allowed' : 'Preview Only'}</span>
              </button>
              <button
                className={styles.btn}
                onClick={async () => {
                  await goOffline()
                  await handleGoLive()
                }}
                disabled={stoppingLive || startingLive}
                title="Revoke current code and create a fresh sharing code"
              >
                <RefreshCw size={14} />
                <span>Regenerate</span>
              </button>
              <button
                className={`${styles.btn} ${styles.btnDanger}`}
                onClick={() => void handleStopLive()}
                disabled={stoppingLive}
              >
                <Power size={14} />
                <span>
                  {stoppingLive
                    ? 'Stopping…'
                    : confirmStop
                    ? `Confirm Stop (${connectedPeers} active)`
                    : 'Stop Sharing'}
                </span>
              </button>
            </div>
          </div>

          {showQr && shareUrl && (
            <div className={styles.qrBox}>
              <QrCode value={shareUrl} size={156} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12 }}>
                <strong style={{ color: 'var(--text-primary)' }}>
                  Scan with phone camera to open &amp; connect automatically
                </strong>
                <span style={{ color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                  Viewer credentials stay in the URL fragment; your encryption key is negotiated
                  peer-to-peer over DTLS/WebRTC using ephemeral X25519 key exchange.
                </span>
                <div className={styles.actionRow}>
                  <button
                    className={styles.btn}
                    onClick={() =>
                      downloadQrPng(shareUrl, `portable-cloud-${shortCode || 'share'}.png`)
                    }
                  >
                    <Download size={13} />
                    <span>Save QR PNG</span>
                  </button>
                  {roomCode && (
                    <button
                      className={styles.btn}
                      onClick={() => setShowLegacyCode((s) => !s)}
                    >
                      {showLegacyCode ? 'Hide Full Token' : 'Show Full PORT Code'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {showLegacyCode && roomCode && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <input className={styles.input} style={{ flex: 1 }} readOnly value={roomCode} />
              <button className={styles.btn} onClick={() => copyValue(roomCode, 'full')}>
                {copiedType === 'full' ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
                <span>Copy Full</span>
              </button>
            </div>
          )}

          {/* Connected Devices Dashboard */}
          <div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
                fontSize: 12,
                color: 'var(--text-secondary)'
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
                <Users size={14} /> Connected Devices: {connectedPeers}
              </span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span>
                  Total Sent: {formatBytesShort(totalBytesTransferred)}
                  {uploadThroughputBps > 0 ? ` · ${formatBytesShort(uploadThroughputBps)}/s` : ''}
                </span>
                {viewerSessions.length > 0 && (
                  <button
                    type="button"
                    className={`${styles.btn} ${styles.btnDanger}`}
                    onClick={disconnectAllViewers}
                  >
                    Disconnect All
                  </button>
                )}
              </div>
            </div>

            {viewerSessions.length === 0 ? (
              <div className={styles.emptyHint}>
                Scan the QR code above or enter <strong>{shortCode}</strong> on any device to connect…
              </div>
            ) : (
              <div className={styles.viewerList}>
                {viewerSessions.map((viewer) => (
                  <div key={viewer.peerId} className={styles.viewerRow}>
                    <div className={styles.viewerDetails}>
                      <div className={styles.viewerId}>
                        <span>Device {viewer.peerId.slice(-6)}</span>
                        <span
                          className={
                            viewer.connectionType === 'relayed' ? styles.badgeRelayed : styles.badgeDirect
                          }
                        >
                          {viewer.connectionType === 'relayed'
                            ? 'TURN Relayed'
                            : viewer.connectionType === 'direct'
                            ? 'Direct P2P'
                            : 'Connected'}
                        </span>
                      </div>
                      <div className={styles.viewerSub}>
                        Connected {formatDuration(nowMs - viewer.connectedAt)} •{' '}
                        {formatBytesShort(viewer.bytesTransferred)} transferred
                        {viewer.currentFile ? ` • Sending: ${viewer.currentFile}` : ''}
                      </div>
                    </div>
                    <button
                      className={`${styles.btn} ${styles.btnDanger}`}
                      onClick={() => disconnectViewer(viewer.peerId)}
                    >
                      Disconnect
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Storage Selection & Go LIVE */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitle}>Storage Locations</div>
          <div className={styles.headerActions}>
            <button
              className={styles.iconBtn}
              onClick={() => void addStorageFolder()}
              disabled={isOnline}
              title="Add a local folder to share"
            >
              <Plus size={14} />
              <span>Add Storage</span>
            </button>
            <button
              className={styles.iconBtn}
              onClick={() => void refreshDevices()}
              disabled={isScanning}
              title="Rescan connected drives"
            >
              <RefreshCw size={14} className={isScanning ? 'spinning' : ''} />
              <span>{isScanning ? 'Scanning…' : 'Rescan'}</span>
            </button>
          </div>
        </div>

        <div className={styles.storageList}>
          {localDevices.map((device) => {
            const isSelected = selectedDriveIds.includes(device.id)
            const isMounted = device.status === 'online'
            const isSharedLive = isHosting && hostedDriveIds.includes(device.id)
            const healthLabel =
              device.health === 'Low Free Space'
                ? 'Low Space'
                : device.status === 'online'
                ? 'Healthy'
                : 'Disconnected'

            return (
              <div
                key={device.id}
                className={`${styles.storageCard} ${isSelected ? styles.storageCardSelected : ''} ${
                  !isMounted ? styles.storageCardOffline : ''
                }`}
                onClick={() => toggleDriveSelection(device)}
              >
                <div className={styles.storageTop}>
                  <div className={styles.storageIdentity}>
                    <div className={styles.storageIcon}>{getStorageIcon(device)}</div>
                    <div style={{ minWidth: 0 }}>
                      <div className={styles.storageName}>{device.name}</div>
                      <div className={styles.storageMeta}>
                        {isMounted
                          ? `${device.capacity} Total | ${device.used || '0 GB'} Used${device.freeCapacity ? ` | ${device.freeCapacity} Free` : ''}${device.filesystem ? ` | ${device.filesystem}` : ''}${device.serial ? ` | SN ${device.serial}` : ''}`
                          : 'Drive disconnected'}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`${styles.healthBadge} ${
                      healthLabel === 'Disconnected'
                        ? styles.healthOff
                        : healthLabel === 'Low Space'
                        ? styles.healthWarn
                        : ''
                    }`}
                  >
                    {isSharedLive ? 'LIVE' : healthLabel}
                  </span>
                </div>

                {isMounted && (
                  <div className={styles.barTrack}>
                    <div
                      className={styles.barFill}
                      style={{ width: `${Math.min(100, Math.max(2, device.usedPercent || 0))}%` }}
                    />
                  </div>
                )}

                <div className={styles.storageFooter}>
                  <span>
                    {device.customFolder
                      ? 'Custom Folder'
                      : isSelected
                      ? 'Selected for cloud sharing'
                      : isMounted
                      ? 'Click to select'
                      : 'Reconnect drive to restore'}
                    {device.lastScannedAt ? ` · Scanned ${new Date(device.lastScannedAt).toLocaleTimeString()}` : ''}
                  </span>
                  {device.customFolder && !isOnline && (
                    <button
                      type="button"
                      className={styles.removeFolderBtn}
                      onClick={(e) => {
                        e.stopPropagation()
                        void removeStorageFolder(device.rootPath || device.id)
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            )
          })}

          {localDevices.length === 0 && (
            <div className={styles.emptyHint}>
              No external drives or folders added yet. Plug in a USB drive or click{' '}
              <strong>+ Add Storage</strong> to choose a folder.
            </div>
          )}
        </div>

        {localError && <div className={styles.errorBox}>{localError}</div>}

        {!isHosting && (
          <div className={styles.liveSetupRow}>
            <div className={styles.optionsGroup}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Session Duration</span>
                <select
                  className={styles.select}
                  value={durationChoice}
                  onChange={(e) => setDurationChoice(e.target.value as DurationChoice)}
                >
                  <option value="900">15 minutes</option>
                  <option value="1800">30 minutes</option>
                  <option value="3600">1 hour (Default)</option>
                  <option value="10800">3 hours</option>
                  <option value="21600">6 hours</option>
                  <option value="43200">12 hours</option>
                  <option value="86400">24 hours</option>
                  <option value="custom">Custom duration…</option>
                  <option value="never">Never expire — Until I stop sharing</option>
                </select>
              </label>

              {durationChoice === 'custom' && (
                <label className={styles.field}>
                  <span className={styles.fieldLabel}>Minutes (5–1440)</span>
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    className={styles.input}
                    style={{ width: 96 }}
                    value={customMinutes}
                    onChange={(e) => setCustomMinutes(e.target.value)}
                  />
                </label>
              )}

              <label className={styles.field}>
                <span className={styles.fieldLabel}>Viewer Permissions</span>
                <select
                  className={styles.select}
                  value={allowDownloadsPref ? (approveRequests ? 'request' : 'download') : 'preview'}
                  onChange={e => { setAllowDownloadsPref(e.target.value !== 'preview'); setApproveRequests(e.target.value === 'request') }}
                >
                  <option value="download">Read-Only + Download Allowed</option>
                  <option value="request">Ask me before each full file transfer</option>
                  <option value="preview">Read-Only Preview Only (No Full Downloads)</option>
                </select>
              </label>

              <label className={styles.field}>
                <span className={styles.fieldLabel}>Access Password (Optional)</span>
                <input
                  type="password"
                  className={styles.input}
                  placeholder="Optional password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {onlineLocal.length > 0 && (
                <button className={styles.btn} onClick={onOpenFiles}>
                  Browse Files
                </button>
              )}
              <button
                className={styles.liveButton}
                onClick={() => void handleGoLive()}
                disabled={startingLive || selectedDriveIds.length === 0 || onlineLocal.length === 0}
              >
                {startingLive ? <Loader2 size={16} className="spinning" /> : <Radio size={16} />}
                <span>{startingLive ? 'STARTING…' : 'LIVE'}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Secondary: Connect to another device */}
      {!isHosting && (
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <div className={styles.cardTitle} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Globe size={14} /> Connect to Another Device
            </div>
            <button className={styles.iconBtn} onClick={() => setShowJoinRemote((v) => !v)}>
              {showJoinRemote ? 'Hide' : 'Enter Sharing Code'}
            </button>
          </div>
          {showJoinRemote && (
            <form onSubmit={handleJoinRemote} className={styles.joinRow}>
              <input
                type="text"
                className={styles.input}
                style={{ flex: 1 }}
                placeholder="Enter PC-XXXX-XXXX, sharing link, or PORT- code"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value)}
                disabled={joining}
              />
              <button
                type="submit"
                className={`${styles.btn} ${styles.btnPrimary}`}
                disabled={joining || !joinCode.trim()}
              >
                {joining ? <Loader2 size={14} className="spinning" /> : <ArrowRight size={14} />}
                <span>{joining ? 'Connecting…' : 'Connect'}</span>
              </button>
            </form>
          )}
          {joinError && <div className={styles.errorBox}>{joinError}</div>}
        </section>
      )}

      {/* Storage Reliability & Real Activity */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <div className={styles.cardTitle}>Storage Reliability &amp; Activity</div>
          <span style={{ fontSize: 11, fontWeight: 600, color: '#f59e0b' }}>
            SHARING IS NOT BACKUP
          </span>
        </div>
        <div style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5, marginBottom: activityLog.length > 0 ? 10 : 0 }}>
          Portable Cloud streams existing files directly from your drive peer-to-peer and does not create redundant RAID or cloud backups. Keep independent backups of important data.
        </div>
        {activityLog.length > 0 ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 140, overflowY: 'auto' }}>
            {activityLog.slice(0, 8).map((item) => (
              <div
                key={item.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  gap: 10,
                  fontSize: 12,
                  color: item.level === 'error' ? '#ef4444' : item.level === 'warning' ? '#f59e0b' : 'var(--text-secondary)'
                }}
              >
                <span>{item.message}</span>
                <span style={{ color: 'var(--text-tertiary)', flexShrink: 0 }}>
                  {new Date(item.ts).toLocaleTimeString()}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--text-tertiary)' }}>
            No session activity yet in this launch.
          </div>
        )}
      </section>

      {/* First-Time Onboarding Modal */}
      {showOnboarding && (
        <div className={styles.onboardingOverlay}>
          <div className={styles.onboardingCard}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div className={styles.logoBox}>
                <Shield size={20} />
              </div>
              <div>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                  Welcome to Portable Cloud
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>
                  Private peer-to-peer storage without uploading files to any server.
                </div>
              </div>
            </div>

            <div className={styles.onboardingStep}>
              <div className={styles.stepNum}>1</div>
              <div>
                <strong>Select a drive or folder</strong> — Plug in an external USB/SSD drive or click{' '}
                <strong>+ Add Storage</strong> to share a folder.
              </div>
            </div>
            <div className={styles.onboardingStep}>
              <div className={styles.stepNum}>2</div>
              <div>
                <strong>Click LIVE</strong> — Portable Cloud creates an encrypted session and
                generates a QR code, link, and short sharing code.
              </div>
            </div>
            <div className={styles.onboardingStep}>
              <div className={styles.stepNum}>3</div>
              <div>
                <strong>Scan or enter code</strong> — Any device scans the QR code or enters the
                short code to browse, preview, and download directly from your drive.
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                className={styles.btn}
                onClick={async () => {
                  await addStorageFolder()
                }}
              >
                <Plus size={14} /> Add Folder
              </button>
              <button className={`${styles.btn} ${styles.btnPrimary}`} onClick={finishOnboarding}>
                Get Started
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

export default HomePage
