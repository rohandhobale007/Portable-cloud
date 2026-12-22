import { useEffect, useState } from 'react'
import {
  HardDrive,
  Radio,
  Copy,
  Check,
  Power,
  FolderOpen,
  MonitorSmartphone,
  Download,
  Maximize2,
  X,
  Clock,
  Loader2,
  Wifi,
  Globe
} from 'lucide-react'
import { useDevices } from '../context/useDevices'
import { useP2P } from '../p2p/useP2P'
import QrCode, { downloadQrPng } from '../components/QrCode/QrCode'
import type { Page } from '../components/Layout/Sidebar'
import styles from './NasPages.module.css'

interface DashboardPageProps {
  onNavigate: (page: Page) => void
}

function fmtRemaining(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = sec % 60
  if (h > 0) return `${h}h ${m}m`
  if (m > 0) return `${m}m ${s}s`
  return `${s}s`
}

export default function DashboardPage({ onNavigate }: DashboardPageProps): JSX.Element {
  const { devices, activeDevice } = useDevices()
  const {
    isOnline,
    role,
    shortCode,
    roomCode,
    shareUrl,
    expiresAt,
    neverExpire,
    connectedPeers,
    viewerSessions,
    goOnline,
    goOffline,
    extendSession,
    pushToast
  } = useP2P()

  const [starting, setStarting] = useState(false)
  const [stopping, setStopping] = useState(false)
  const [extending, setExtending] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [copiedLink, setCopiedLink] = useState(false)
  const [qrLargeOpen, setQrLargeOpen] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const localDrives = devices.filter((d) => d.source !== 'remote')
  const displayDrive = (activeDevice?.source !== 'remote' ? activeDevice : null) || localDrives[0] || null
  const isHosting = isOnline && role === 'host'
  const shareTarget = shareUrl || shortCode || roomCode || ''

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const handleGoLive = async (): Promise<void> => {
    if (starting) return
    setStarting(true)
    try {
      await goOnline(displayDrive?.id)
    } catch {
      // P2PContext already pushes friendly toast/errorText
    } finally {
      setStarting(false)
    }
  }

  const handleStop = async (): Promise<void> => {
    setStopping(true)
    try {
      await goOffline()
    } finally {
      setStopping(false)
    }
  }

  const handleExtend = async (): Promise<void> => {
    setExtending(true)
    try {
      await extendSession({ addSeconds: 3600 })
    } finally {
      setExtending(false)
    }
  }

  const copyText = (text: string, which: 'code' | 'link'): void => {
    if (!text) return
    void navigator.clipboard.writeText(text)
    if (which === 'code') {
      setCopiedCode(true)
      pushToast('Sharing code copied.', 'success')
      window.setTimeout(() => setCopiedCode(false), 1800)
    } else {
      setCopiedLink(true)
      pushToast('Sharing link copied.', 'success')
      window.setTimeout(() => setCopiedLink(false), 1800)
    }
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Host Dashboard</h1>
          <span className={styles.subtitle}>Your personal cloud, ready when you are.</span>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.btn} onClick={() => onNavigate('files')}>
            <FolderOpen size={13} />
            <span>Open Files</span>
          </button>
          <button type="button" className={styles.btn} onClick={() => onNavigate('drives')}>
            <HardDrive size={13} />
            <span>Manage Drives</span>
          </button>
          <button type="button" className={styles.btn} onClick={() => onNavigate('devices')}>
            <MonitorSmartphone size={13} />
            <span>View Connected Devices</span>
          </button>
        </div>
      </header>

      <section className={styles.grid2}>
        {/* B. Connected Drive Card */}
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <HardDrive size={15} color="var(--accent-blue)" />
              Connected Drive
            </span>
            <span className={`${styles.pill} ${displayDrive?.status === 'online' ? styles.pillGreen : ''}`}>
              {displayDrive?.status === 'online' ? 'Connected' : 'No drive'}
            </span>
          </div>

          {displayDrive ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
                <span className={styles.statValue}>{displayDrive.name}</span>
                <span className={styles.statMeta}>{displayDrive.rootPath || displayDrive.id}</span>
              </div>
              <div className={styles.barTrack}>
                <div className={styles.barFill} style={{ width: `${Math.min(100, displayDrive.usedPercent || 0)}%` }} />
              </div>
              <div className={styles.grid3}>
                <div>
                  <div className={styles.statMeta}>Total Capacity</div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{displayDrive.capacity}</div>
                </div>
                <div>
                  <div className={styles.statMeta}>Used Storage</div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{displayDrive.used}</div>
                </div>
                <div>
                  <div className={styles.statMeta}>Available</div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{displayDrive.freeCapacity || '--'}</div>
                </div>
              </div>
            </>
          ) : (
            <div className={styles.empty} style={{ padding: '20px 8px' }}>
              Connect a USB drive or select a storage folder to start sharing.
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 'auto' }}>
            <button type="button" className={styles.btn} onClick={() => onNavigate('drives')}>
              Select Drive
            </button>
          </div>
        </div>

        {/* C. Cloud Sharing Card */}
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <Radio size={15} color={isHosting ? 'var(--status-green)' : 'var(--text-tertiary)'} />
              Cloud Sharing
            </span>
            <span className={`${styles.pill} ${isHosting ? styles.pillGreen : ''}`}>
              {isHosting ? 'LIVE' : 'Not sharing'}
            </span>
          </div>

          {!isHosting ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, paddingTop: 6, marginTop: 'auto' }}>
              <span className={styles.statMeta}>
                Start sharing to generate a QR code, link, and short sharing code for your drive.
              </span>
              <button
                type="button"
                className={`${styles.btn} ${styles.btnPrimary}`}
                style={{ height: 40, fontSize: 13.5 }}
                disabled={starting || !displayDrive || displayDrive.status !== 'online'}
                onClick={() => void handleGoLive()}
              >
                {starting ? <Loader2 size={15} /> : <Radio size={15} />}
                <span>{starting ? 'Starting LIVE…' : 'GO LIVE'}</span>
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
                {shareTarget && (
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                    <QrCode value={shareTarget} size={112} />
                    <div style={{ display: 'flex', gap: 6 }}>
                      <button type="button" className={styles.btn} style={{ height: 26, padding: '0 8px', fontSize: 11 }} onClick={() => setQrLargeOpen(true)}>
                        <Maximize2 size={11} /> Enlarge
                      </button>
                      <button type="button" className={styles.btn} style={{ height: 26, padding: '0 8px', fontSize: 11 }} onClick={() => downloadQrPng(shareTarget, shortCode || 'portable-cloud-qr')}>
                        <Download size={11} /> Save
                      </button>
                    </div>
                  </div>
                )}

                <div style={{ flex: 1, minWidth: 180, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {shortCode && (
                    <div>
                      <div className={styles.statMeta}>Sharing Code</div>
                      <div style={{ fontSize: 18, fontWeight: 600, letterSpacing: '0.04em' }}>{shortCode}</div>
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, color: 'var(--text-secondary)' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Clock size={12} />
                      {neverExpire ? 'No expiry' : expiresAt ? fmtRemaining(expiresAt * 1000 - nowMs) : '--'}
                    </span>
                    <span>{connectedPeers} connected user{connectedPeers === 1 ? '' : 's'}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {shortCode && (
                      <button type="button" className={styles.btn} onClick={() => copyText(shortCode, 'code')}>
                        {copiedCode ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedCode ? 'Copied' : 'Copy Code'}</span>
                      </button>
                    )}
                    {shareTarget && (
                      <button type="button" className={styles.btn} onClick={() => copyText(shareTarget, 'link')}>
                        {copiedLink ? <Check size={12} /> : <Copy size={12} />}
                        <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {shareUrl && (
                <div className={styles.listRow} style={{ fontSize: 11.5 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{shareUrl}</span>
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {!neverExpire && (
                  <button type="button" className={styles.btn} disabled={extending} onClick={() => void handleExtend()}>
                    <Clock size={13} />
                    <span>{extending ? 'Extending…' : 'Extend Session'}</span>
                  </button>
                )}
                <button type="button" className={`${styles.btn} ${styles.btnDanger}`} disabled={stopping} onClick={() => void handleStop()}>
                  <Power size={13} />
                  <span>{stopping ? 'Stopping…' : 'Stop Sharing'}</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* D. Connected Devices (compact) */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <MonitorSmartphone size={15} color="var(--accent-blue)" />
            Connected Devices ({viewerSessions.length})
          </span>
          <button type="button" className={styles.btn} onClick={() => onNavigate('devices')}>
            View Connected Devices
          </button>
        </div>

        {viewerSessions.length === 0 ? (
          <div className={styles.empty} style={{ padding: '18px 12px' }}>
            {isHosting ? 'Waiting for a viewer to scan your QR code or enter your sharing code.' : 'No devices connected.'}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {viewerSessions.map((v) => (
              <div key={v.peerId} className={styles.listRow}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
                  {v.connectionType === 'relayed' ? <Globe size={13} /> : <Wifi size={13} />}
                  <strong>Viewer #{v.peerId.slice(-6)}</strong>
                  <span className={styles.pill}>{v.connectionType === 'relayed' ? 'Relay' : 'Direct'}</span>
                </span>
                <span className={styles.statMeta}>
                  Connected · {fmtRemaining(nowMs - v.connectedAt)}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {qrLargeOpen && shareTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Enlarged QR Code"
          onClick={() => setQrLargeOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 1100,
            background: 'var(--bg-overlay)',
            display: 'grid',
            placeItems: 'center',
            padding: 20
          }}
        >
          <div className={styles.card} style={{ padding: 24, alignItems: 'center', gap: 14 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
              <span className={styles.cardTitle}>Scan to Access Shared Files</span>
              <button type="button" className={styles.btn} style={{ width: 30, padding: 0 }} onClick={() => setQrLargeOpen(false)}>
                <X size={14} />
              </button>
            </div>
            <QrCode value={shareTarget} size={240} />
            {shortCode && <strong style={{ fontSize: 18, letterSpacing: '0.06em' }}>{shortCode}</strong>}
          </div>
        </div>
      )}
    </div>
  )
}
