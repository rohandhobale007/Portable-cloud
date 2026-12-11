import { useState } from 'react'
import { History, Trash2, Lock, Download } from 'lucide-react'
import { useP2P } from '../p2p/useP2P'
import styles from './NasPages.module.css'

export default function SharingHistoryPage(): JSX.Element {
  const { sessionHistory, clearSessionHistory } = useP2P()
  const [confirmClear, setConfirmClear] = useState(false)

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Sharing History ({sessionHistory.length})</h1>
          <span className={styles.subtitle}>
            Local audit log of sharing sessions (tokens, keys, and secrets are never persisted)
          </span>
        </div>
        <div className={styles.headerActions}>
          {sessionHistory.length > 0 && (
            confirmClear ? (
              <div style={{ display: 'inline-flex', gap: 6 }}>
                <button
                  type="button"
                  className={`${styles.btn} ${styles.btnDanger}`}
                  onClick={() => {
                    clearSessionHistory()
                    setConfirmClear(false)
                  }}
                >
                  Confirm Clear History
                </button>
                <button type="button" className={styles.btn} onClick={() => setConfirmClear(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className={styles.btn} onClick={() => setConfirmClear(true)}>
                <Trash2 size={13} /> Clear History
              </button>
            )
          )}
        </div>
      </header>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <History size={15} color="var(--accent-blue)" />
            Recent Sharing Sessions
          </span>
        </div>

        {sessionHistory.length === 0 ? (
          <div className={styles.empty}>No sharing sessions recorded yet. Start a LIVE session from Dashboard or Live Sharing.</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Shared Drives</th>
                  <th>Code Prefix</th>
                  <th>Security &amp; Permissions</th>
                  <th>Duration</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {sessionHistory.map((sess) => (
                  <tr key={sess.id}>
                    <td className={styles.statMeta}>{new Date(sess.startedAt).toLocaleString()}</td>
                    <td><strong>{sess.driveNames.join(', ')}</strong></td>
                    <td><code>{sess.shortCodePrefix || 'Full Code'}</code></td>
                    <td>
                      <div style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap' }}>
                        {sess.passwordProtected && (
                          <span className={`${styles.pill} ${styles.pillAmber}`}>
                            <Lock size={10} /> Password
                          </span>
                        )}
                        <span className={`${styles.pill} ${sess.allowDownloads ? styles.pillBlue : ''}`}>
                          <Download size={10} /> {sess.allowDownloads ? 'Read + Download' : 'Preview Only'}
                        </span>
                      </div>
                    </td>
                    <td className={styles.statMeta}>
                      {sess.endedAt
                        ? `${Math.max(1, Math.round((sess.endedAt - sess.startedAt) / 1000))}s`
                        : sess.neverExpire
                        ? 'Never Expire'
                        : 'Timed'}
                    </td>
                    <td>
                      <span className={`${styles.pill} ${sess.status === 'active' ? styles.pillGreen : ''}`}>
                        {sess.status}
                      </span>
                    </td>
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
