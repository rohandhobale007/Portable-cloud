import { useState } from 'react'
import { Network, Copy, Check, Activity, ShieldCheck, Globe, Wifi, AlertTriangle } from 'lucide-react'
import { useP2P } from '../p2p/useP2P'
import { validateCrossNetworkReadiness } from '../p2p/config'
import styles from './NasPages.module.css'

export default function NetworkCenterPage(): JSX.Element {
  const {
    isOnline,
    signalingUrl,
    publicViewerUrl,
    configValidation,
    signalingStatus,
    turnActive,
    viewerSessions,
    uploadThroughputBps,
    errorText,
    exportSanitizedDiagnostics
  } = useP2P()

  const readiness = validateCrossNetworkReadiness(signalingUrl, publicViewerUrl, turnActive)

  const [latencyMs, setLatencyMs] = useState<number | null>(null)
  const [probing, setProbing] = useState(false)
  const [diagCopied, setDiagCopied] = useState(false)

  const measureLatency = async (): Promise<void> => {
    setProbing(true)
    const t0 = performance.now()
    try {
      const res = await fetch(`${signalingUrl}/health`, { cache: 'no-store' })
      if (res.ok) {
        setLatencyMs(Math.round(performance.now() - t0))
      } else {
        setLatencyMs(-1)
      }
    } catch {
      setLatencyMs(-1)
    } finally {
      setProbing(false)
    }
  }

  const copyDiagnostics = (): void => {
    void navigator.clipboard.writeText(exportSanitizedDiagnostics())
    setDiagCopied(true)
    window.setTimeout(() => setDiagCopied(false), 2000)
  }

  const hasRelayedViewer = viewerSessions.some((v) => v.connectionType === 'relayed')
  const hasDirectViewer = viewerSessions.some((v) => v.connectionType === 'direct')

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Network &amp; Diagnostics Center</h1>
          <span className={styles.subtitle}>
            Inspect WebSocket signaling, WebRTC ICE transport, TURN relay fallback, and export scrubbed diagnostic logs
          </span>
        </div>
        <div className={styles.headerActions}>
          <button type="button" className={styles.btn} onClick={() => void measureLatency()} disabled={probing}>
            <Activity size={13} /> {probing ? 'Measuring…' : 'Ping Signaling Server'}
          </button>
          <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={copyDiagnostics}>
            {diagCopied ? <Check size={13} /> : <Copy size={13} />}
            <span>{diagCopied ? 'Diagnostics Copied' : 'Copy Sanitized Report'}</span>
          </button>
        </div>
      </header>

      <section className={styles.grid4}>
        <div className={styles.card}>
          <span className={styles.statMeta}>Signaling Status</span>
          <span className={styles.statValue} style={{ textTransform: 'capitalize' }}>{signalingStatus}</span>
          <span className={styles.statMeta}>{configValidation.valid ? 'Endpoint valid' : configValidation.warning}</span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>Peer Transport</span>
          <span className={styles.statValue}>
            {hasRelayedViewer ? 'TURN Relay' : hasDirectViewer ? 'Direct P2P' : isOnline ? 'Waiting' : 'Idle'}
          </span>
          <span className={styles.statMeta}>
            {turnActive ? 'Cloudflare TURN available' : 'STUN Direct P2P'}
          </span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>Signaling Latency</span>
          <span className={styles.statValue}>
            {latencyMs === null ? '--' : latencyMs >= 0 ? `${latencyMs} ms` : 'Unreachable'}
          </span>
          <span className={styles.statMeta}>{latencyMs === null ? 'Click Ping to test' : 'Roundtrip to /health'}</span>
        </div>
        <div className={styles.card}>
          <span className={styles.statMeta}>Encrypted Outbound</span>
          <span className={styles.statValue}>
            {uploadThroughputBps > 1024 * 1024
              ? `${(uploadThroughputBps / (1024 * 1024)).toFixed(1)} MB/s`
              : `${Math.round(uploadThroughputBps / 1024)} KB/s`}
          </span>
          <span className={styles.statMeta}>DTLS 1.2 + AES-256-GCM</span>
        </div>
      </section>

      {!readiness.ready && (
        <div className={styles.noticeBanner} style={{ borderColor: 'rgba(245,158,11,0.4)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <AlertTriangle size={14} color="#f59e0b" />
            <span>
              <strong>Cross-Network Readiness:</strong> {readiness.warnings[0]}
            </span>
          </span>
        </div>
      )}

      {errorText && (
        <div className={styles.noticeBanner} style={{ borderColor: 'rgba(220,38,38,0.35)' }}>
          <span><strong>Last Connection Error:</strong> {errorText}</span>
        </div>
      )}

      <section className={styles.grid2}>
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <Network size={15} color="var(--accent-blue)" />
              Active Peer ICE States ({viewerSessions.length})
            </span>
          </div>
          {viewerSessions.length === 0 ? (
            <div className={styles.empty}>No active WebRTC peer connections.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {viewerSessions.map((v) => (
                <div key={v.peerId} className={styles.listRow}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
                      {v.connectionType === 'relayed' ? <Globe size={13} /> : <Wifi size={13} />}
                      <strong>Viewer #{v.peerId.slice(-6)}</strong>
                    </span>
                    <span className={styles.statMeta}>
                      Local: {v.localCandidateType || 'pending'} · Remote: {v.remoteCandidateType || 'pending'}
                      {v.transportProtocol ? ` (${v.transportProtocol.toUpperCase()})` : ''}
                      {typeof v.rttMs === 'number' ? ` · RTT ${v.rttMs} ms` : ''}
                      {typeof v.connectDurationMs === 'number' ? ` · Setup ${v.connectDurationMs} ms` : ''}
                    </span>
                  </div>
                  <span className={styles.statMeta}>
                    ICE: {v.iceState} · Gather: {v.iceGatheringState || 'unknown'} · {v.connectionType}
                    {v.failureCount ? ` · Failures: ${v.failureCount}` : ''}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>
              <ShieldCheck size={15} color="var(--status-green)" />
              How Portable Cloud Connects
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.55 }}>
            <p>
              <strong>1. Direct P2P (Fastest):</strong> When both devices are on the same Wi-Fi or compatible routers, file chunks flow directly device-to-device without relay overhead.
            </p>
            <p>
              <strong>2. TURN Relay (Cross-Network):</strong> If mobile carrier NAT blocks direct peer links, encrypted chunks automatically relay through TURN — Cloudflare never holds your room encryption key.
            </p>
            <p>
              <strong>3. Scrubbed Diagnostics:</strong> Diagnostic exports exclude tokens, passwords, private keys, TURN secrets, and local OS drive paths.
            </p>
          </div>
        </div>
      </section>
    </div>
  )
}
