import { useEffect, useState } from 'react'
import { Cpu, Activity, HardDrive } from 'lucide-react'
import { useP2P } from '../p2p/useP2P'
import { useNas } from '../context/NasContext'
import styles from './NasPages.module.css'

interface MetricsState {
  cpuPercent: number | null
  memoryUsedBytes: number
  memoryTotalBytes: number
  memoryPercent: number
  appRssBytes: number
  appHeapUsedBytes: number
  uptimeSec: number
  activeMediaJobs: number
  diskReadBps: number | null
  diskWriteBps: number | null
  ffprobeAvailable: boolean
}

function fmtBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export default function SystemMonitorPage(): JSX.Element {
  const { uploadThroughputBps, desktopDownloads } = useP2P()
  const { indexEntries } = useNas()
  const [metrics, setMetrics] = useState<MetricsState | null>(null)
  const [cpuHistory, setCpuHistory] = useState<number[]>([])

  useEffect(() => {
    let active = true
    const poll = (): void => {
      void window.nasApi?.getSystemMetrics().then((res) => {
        if (!active || !res) return
        setMetrics(res)
        if (typeof res.cpuPercent === 'number') {
          setCpuHistory((prev) => [...prev.slice(-29), res.cpuPercent!])
        }
      })
    }
    poll()
    const timer = window.setInterval(poll, 2500)
    return () => {
      active = false
      window.clearInterval(timer)
    }
  }, [])

  const sparklinePoints = cpuHistory
    .map((val, idx) => {
      const x = cpuHistory.length > 1 ? (idx / (cpuHistory.length - 1)) * 280 : 0
      const y = 52 - (Math.min(100, Math.max(0, val)) / 100) * 46
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>System Monitor</h1>
          <span className={styles.subtitle}>
            Bounded real-time OS CPU/RAM, Electron process memory, transfer concurrency, and FFmpeg worker activity
          </span>
        </div>
      </header>

      <section className={styles.grid4}>
        <div className={styles.card}>
          <span className={styles.statMeta}>Host CPU Usage</span>
          <span className={styles.statValue}>
            {metrics?.cpuPercent !== null && metrics?.cpuPercent !== undefined ? `${metrics.cpuPercent}%` : 'Sampling…'}
          </span>
          <span className={styles.statMeta}>Real OS CPU delta</span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>System RAM</span>
          <span className={styles.statValue}>{metrics ? `${metrics.memoryPercent}%` : 'Unavailable'}</span>
          <span className={styles.statMeta}>
            {metrics ? `${fmtBytes(metrics.memoryUsedBytes)} / ${fmtBytes(metrics.memoryTotalBytes)}` : 'Unavailable'}
          </span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>Portable Cloud RAM</span>
          <span className={styles.statValue}>{metrics ? fmtBytes(metrics.appRssBytes) : 'Unavailable'}</span>
          <span className={styles.statMeta}>
            {metrics ? `JS Heap: ${fmtBytes(metrics.appHeapUsedBytes)}` : ''}
          </span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>P2P Network Throughput</span>
          <span className={styles.statValue}>{fmtBytes(uploadThroughputBps)}/s</span>
          <span className={styles.statMeta}>Active downloads: {desktopDownloads.filter((d) => d.status === 'downloading').length}</span>
        </div>
      </section>

      <section className={styles.grid2}>
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <Activity size={15} color="var(--accent-blue)" />
              CPU Utilization History (2.5s interval)
            </span>
          </div>
          {cpuHistory.length < 2 ? (
            <div className={styles.empty}>Collecting real CPU samples…</div>
          ) : (
            <svg viewBox="0 0 280 56" style={{ width: '100%', height: 90, background: 'var(--bg-secondary)', borderRadius: 'var(--radius-md)' }}>
              <polyline
                fill="none"
                stroke="var(--accent-blue)"
                strokeWidth="2"
                points={sparklinePoints}
              />
            </svg>
          )}
        </div>

        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <Cpu size={15} color="var(--accent-blue)" />
              Background Services &amp; Hardware I/O
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>Thumbnail / FFmpeg Jobs</span>
              <strong>{metrics ? `${metrics.activeMediaJobs} active (max 2)` : 'Unavailable'}</strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}>Indexed Metadata Entries</span>
              <strong>{indexEntries.length.toLocaleString()}</strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}><HardDrive size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />OS Disk Read Throughput</span>
              <strong>{metrics?.diskReadBps !== null && metrics?.diskReadBps !== undefined ? `${fmtBytes(metrics.diskReadBps)}/s` : 'Unavailable'}</strong>
            </div>
            <div className={styles.listRow}>
              <span className={styles.statMeta}><HardDrive size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />OS Disk Write Throughput</span>
              <strong>{metrics?.diskWriteBps !== null && metrics?.diskWriteBps !== undefined ? `${fmtBytes(metrics.diskWriteBps)}/s` : 'Unavailable'}</strong>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}
