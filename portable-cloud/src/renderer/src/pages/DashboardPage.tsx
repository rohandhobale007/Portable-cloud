import { useEffect, useState } from 'react'
import {
  HardDrive,
  Radio,
  Copy,
  Check,
  QrCode,
  Power,
  Cpu,
  Activity,
  ShieldAlert,
  FolderOpen,
  ArchiveRestore,
  ArrowUpRight,
  RefreshCw,
  Usb
} from 'lucide-react'
import { useDevices } from '../context/useDevices'
import { useP2P } from '../p2p/useP2P'
import { useNas } from '../context/NasContext'
import type { Page } from '../components/Layout/Sidebar'
import styles from './NasPages.module.css'

interface DashboardPageProps {
  onNavigate: (page: Page) => void
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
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
  const { devices, activeDevice, refreshDevices, isScanning, setActiveDevice } = useDevices()
  const {
    isOnline,
    role,
    shortCode,
    shareUrl,
    expiresAt,
    neverExpire,
    connectedPeers,
    totalBytesTransferred,
    completedTransfersCount,
    failedTransfersCount,
    uploadThroughputBps,
    desktopDownloads,
    activityLog,
    goOffline,
    pushToast
  } = useP2P()
  const { storageBreakdown, indexEntries } = useNas()

  const [metrics, setMetrics] = useState<{
    cpuPercent: number | null
    memoryUsedBytes: number
    memoryTotalBytes: number
    memoryPercent: number
    appRssBytes: number
    diskReadBps: number | null
    diskWriteBps: number | null
  } | null>(null)
  const [copiedLink, setCopiedLink] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())

  const localDrives = devices.filter((d) => d.source !== 'remote')
  const activeTransfersCount =
    desktopDownloads.filter((d) => d.status === 'downloading').length + (uploadThroughputBps > 0 ? 1 : 0)
  const isHosting = isOnline && role === 'host'

  useEffect(() => {
    let active = true
    const load = (): void => {
      void window.nasApi?.getSystemMetrics?.().then((res) => {
        if (active && res) setMetrics(res)
      })
    }
    load()
    const timer = window.setInterval(() => {
      setNowMs(Date.now())
      load()
    }, 3000)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  const copyShareLink = (): void => {
    const target = shareUrl || shortCode
    if (!target) return
    void navigator.clipboard.writeText(target)
    setCopiedLink(true)
    pushToast('Sharing link copied to clipboard.', 'success')
    window.setTimeout(() => setCopiedLink(false), 2000)
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>NAS Dashboard</h1>
          <span className={styles.subtitle}>
            Real-time storage, encrypted sharing, transfer throughput, and host system telemetry
          </span>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.btn} onClick={() => void refreshDevices()} disabled={isScanning}>
            <RefreshCw size={13} />
            <span>{isScanning ? 'Scanning…' : 'Rescan Drives'}</span>
          </button>
          <button type="button" className={styles.btn} onClick={() => onNavigate('files')}>
            <FolderOpen size={13} />
            <span>Open Files</span>
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            onClick={() => onNavigate('sharing')}
          >
            <Radio size={13} />
            <span>{isHosting ? 'Manage LIVE' : 'Start Sharing'}</span>
          </button>
        </div>
      </header>

      {/* Top KPI Row */}
      <section className={styles.grid4}>
        <div className={styles.card}>
          <span className={styles.statMeta}>Selected Storage</span>
          <span className={styles.statValue}>{activeDevice?.name || 'None'}</span>
          <span className={styles.statMeta}>
            {activeDevice?.status === 'online'
              ? `${activeDevice.freeCapacity || '--'} free of ${activeDevice.capacity}`
              : 'Connect a drive or add a folder'}
          </span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>Sharing Status</span>
          <span className={styles.statValue}>{isHosting ? 'LIVE' : 'Offline'}</span>
          <span className={styles.statMeta}>
            {isHosting ? `${connectedPeers} viewer(s) connected` : 'Click Start Sharing to publish'}
          </span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>Outbound Throughput</span>
          <span className={styles.statValue}>{fmtBytes(uploadThroughputBps)}/s</span>
          <span className={styles.statMeta}>Total transferred: {fmtBytes(totalBytesTransferred)}</span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>Indexed Items</span>
          <span className={styles.statValue}>{indexEntries.length.toLocaleString()}</span>
          <span className={styles.statMeta}>
            {fmtBytes(storageBreakdown.totalBytes)} across {storageBreakdown.totalFiles.toLocaleString()} files
          </span>
        </div>
      </section>

      {/* Storage Cards + Sharing Status Card */}
      <section className={styles.grid2}>
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <HardDrive size={15} color="var(--accent-blue)" />
              Connected Storage ({localDrives.length})
            </span>
            <button type="button" className={styles.btn} onClick={() => onNavigate('drives')}>
              Manage <ArrowUpRight size={12} />
            </button>
          </div>
          {localDrives.length === 0 ? (
            <div className={styles.empty}>No physical USB drives or custom storage folders detected.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {localDrives.map((drive) => (
                <div
                  key={drive.id}
                  onClick={() => drive.status === 'online' && setActiveDevice(drive)}
                  style={{
                    padding: 12,
                    borderRadius: 'var(--radius-md)',
                    border: `1px solid ${activeDevice?.id === drive.id ? 'var(--accent-blue)' : 'var(--border-secondary)'}`,
                    background: 'var(--bg-secondary)',
                    cursor: drive.status === 'online' ? 'pointer' : 'default',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontWeight: 600, fontSize: 13 }}>
                      <Usb size={14} /> {drive.name}
                    </span>
                    <span className={`${styles.pill} ${drive.status === 'online' ? styles.pillGreen : styles.pillRed}`}>
                      {drive.status === 'online' ? drive.health || 'Healthy' : 'Offline'}
                    </span>
                  </div>
                  <div className={styles.barTrack}>
                    <div
                      className={styles.barFill}
                      style={{
                        width: `${Math.min(100, Math.max(0, drive.usedPercent || 0))}%`,
                        background: (drive.usedPercent || 0) > 90 ? 'var(--status-red)' : 'var(--accent-blue)'
                      }}
                    />
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                    <span>
                      Used: {drive.used} ({drive.usedPercent || 0}%) · Free: {drive.freeCapacity || '--'}
                    </span>
                    <span>
                      Total: {drive.capacity}
                      {drive.filesystem ? ` · ${drive.filesystem}` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <Radio size={15} color={isHosting ? 'var(--status-green)' : 'var(--text-tertiary)'} />
              Cloud Sharing Control
            </span>
            <span className={`${styles.pill} ${isHosting ? styles.pillGreen : ''}`}>
              {isHosting ? 'LIVE' : 'OFFLINE'}
            </span>
          </div>

          {isHosting ? (
            <>
              <div className={styles.listRow}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Short Code</span>
                <strong style={{ fontSize: 15, letterSpacing: '0.06em' }}>{shortCode || '--'}</strong>
              </div>
              <div className={styles.listRow}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Session Expiry</span>
                <strong style={{ fontSize: 12.5 }}>
                  {neverExpire
                    ? 'Active until stopped'
                    : expiresAt
                    ? fmtRemaining(expiresAt * 1000 - nowMs)
                    : '--'}
                </strong>
              </div>
              <div className={styles.listRow}>
                <span style={{ fontSize: 12, color: 'var(--text-secondary)' }}>Connected Viewers</span>
                <strong style={{ fontSize: 12.5 }}>{connectedPeers}</strong>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                <button type="button" className={styles.btn} onClick={copyShareLink}>
                  {copiedLink ? <Check size={13} color="var(--status-green)" /> : <Copy size={13} />}
                  <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
                </button>
                <button type="button" className={styles.btn} onClick={() => onNavigate('sharing')}>
                  <QrCode size={13} />
                  <span>Show QR</span>
                </button>
                <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={() => void goOffline()}>
                  <Power size={13} />
                  <span>Stop Sharing</span>
                </button>
              </div>
            </>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p className={styles.statMeta} style={{ lineHeight: 1.55 }}>
                Make your selected drive accessible from phones, tablets, or remote browsers over end-to-end encrypted WebRTC without uploading files to third-party servers.
              </p>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={() => onNavigate('sharing')}>
                  <Radio size={13} /> Go to Live Sharing
                </button>
                <button type="button" className={styles.btn} onClick={() => onNavigate('analytics')}>
                  Storage Analytics
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Transfers + Real System Metrics */}
      <section className={styles.grid2}>
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <Activity size={15} color="var(--accent-blue)" />
              Transfer Overview
            </span>
            <button type="button" className={styles.btn} onClick={() => onNavigate('downloads')}>
              Open Queue
            </button>
          </div>
          <div className={styles.grid2}>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>Active</span>
              <strong>{activeTransfersCount}</strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>Completed</span>
              <strong>{completedTransfersCount}</strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>Failed</span>
              <strong>{failedTransfersCount}</strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>Throughput</span>
              <strong>{fmtBytes(uploadThroughputBps)}/s</strong>
            </div>
          </div>
        </div>

        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <Cpu size={15} color="var(--accent-blue)" />
              Host System Telemetry
            </span>
            <button type="button" className={styles.btn} onClick={() => onNavigate('monitor')}>
              Details
            </button>
          </div>
          <div className={styles.grid2}>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>CPU Usage</span>
              <strong>{metrics?.cpuPercent !== null && metrics?.cpuPercent !== undefined ? `${metrics.cpuPercent}%` : 'Sampling…'}</strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>System RAM</span>
              <strong>
                {metrics ? `${metrics.memoryPercent}% (${fmtBytes(metrics.memoryUsedBytes)})` : 'Unavailable'}
              </strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>App Memory (RSS)</span>
              <strong>{metrics ? fmtBytes(metrics.appRssBytes) : 'Unavailable'}</strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>Disk Read / Write</span>
              <strong>
                {metrics?.diskReadBps !== null && metrics?.diskReadBps !== undefined
                  ? `${fmtBytes(metrics.diskReadBps)}/s`
                  : 'Unavailable'}
              </strong>
            </div>
          </div>
        </div>
      </section>

      {/* Sharing Is Not Backup Notice + Recent Activity */}
      <div className={styles.noticeBanner}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <ShieldAlert size={16} color="var(--status-amber)" />
          <span>
            <strong>Sharing is NOT backup.</strong> Portable Cloud serves files directly from your drive without automatic redundancy. Use Backup Center for verified incremental copies.
          </span>
        </span>
        <button type="button" className={styles.btn} onClick={() => onNavigate('backup')}>
          <ArchiveRestore size={13} /> Open Backup Center
        </button>
      </div>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>Recent Activity</span>
          <button type="button" className={styles.btn} onClick={() => onNavigate('activity')}>
            View All ({activityLog.length})
          </button>
        </div>
        {activityLog.length === 0 ? (
          <div className={styles.empty}>No host, transfer, or storage events recorded in this session yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {activityLog.slice(0, 7).map((item) => (
              <div key={item.id} className={styles.listRow}>
                <span style={{ fontSize: 12.5 }}>{item.message}</span>
                <span className={styles.statMeta}>{new Date(item.ts).toLocaleTimeString()}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
