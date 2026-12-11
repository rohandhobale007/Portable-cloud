import { MonitorSmartphone, UserX, Power, Globe, Wifi, History } from 'lucide-react'
import { useP2P } from '../p2p/useP2P'
import { formatFileSize } from '../data/FileItem'
import styles from './NasPages.module.css'

export default function DevicesPage(): JSX.Element {
  const { isOnline, viewerSessions, historicalDevices, disconnectViewer, disconnectAllViewers, goOffline } = useP2P()

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Connected Devices ({viewerSessions.length})</h1>
          <span className={styles.subtitle}>
            Active WebRTC viewers and sanitized historical peer sessions (tokens &amp; OS paths are never displayed)
          </span>
        </div>
        <div className={styles.headerActions}>
          {viewerSessions.length > 0 && (
            <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={disconnectAllViewers}>
              <UserX size={13} /> Disconnect All Viewers
            </button>
          )}
          {isOnline && (
            <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={() => void goOffline()}>
              <Power size={13} /> Stop All Sharing
            </button>
          )}
        </div>
      </header>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <MonitorSmartphone size={15} color="var(--accent-blue)" />
            Active Remote Viewers
          </span>
          <span className={`${styles.pill} ${viewerSessions.length > 0 ? styles.pillGreen : ''}`}>
            {viewerSessions.length} active
          </span>
        </div>

        {viewerSessions.length === 0 ? (
          <div className={styles.empty}>No remote browsers or viewers connected right now.</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Viewer</th>
                  <th>Transport</th>
                  <th>ICE State</th>
                  <th>Connected Since</th>
                  <th>Last Activity</th>
                  <th>Transferred</th>
                  <th>Current File</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {viewerSessions.map((v) => (
                  <tr key={v.peerId}>
                    <td><strong>Viewer #{v.peerId.slice(-6)}</strong></td>
                    <td>
                      <span className={`${styles.pill} ${v.connectionType === 'relayed' ? styles.pillAmber : styles.pillGreen}`}>
                        {v.connectionType === 'relayed' ? <Globe size={11} /> : <Wifi size={11} />}
                        {v.connectionType === 'relayed' ? 'TURN Relay' : 'Direct P2P'}
                      </span>
                    </td>
                    <td>{v.iceState}</td>
                    <td className={styles.statMeta}>{new Date(v.connectedAt).toLocaleTimeString()}</td>
                    <td className={styles.statMeta}>{new Date(v.lastActivity).toLocaleTimeString()}</td>
                    <td>{formatFileSize(String(v.bytesTransferred))}</td>
                    <td className={styles.statMeta}>{v.currentFile || 'Idle'}</td>
                    <td>
                      <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={() => disconnectViewer(v.peerId)}>
                        <UserX size={12} /> Revoke
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <History size={15} color="var(--accent-blue)" />
            Historical Viewer Peers ({historicalDevices.length})
          </span>
        </div>
        {historicalDevices.length === 0 ? (
          <div className={styles.empty}>No historical peer records yet.</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Peer Identifier</th>
                  <th>First Connection</th>
                  <th>Last Activity</th>
                  <th>Total Transferred</th>
                </tr>
              </thead>
              <tbody>
                {historicalDevices.map((d) => (
                  <tr key={d.peerId}>
                    <td><strong>Viewer #{d.peerId.slice(-6)}</strong></td>
                    <td className={styles.statMeta}>{new Date(d.firstSeen).toLocaleString()}</td>
                    <td className={styles.statMeta}>{new Date(d.lastSeen).toLocaleString()}</td>
                    <td>{formatFileSize(String(d.bytesTransferred))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  )
}
