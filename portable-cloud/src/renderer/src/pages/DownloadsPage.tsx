import { ArrowDownToLine, Trash2, CheckCircle2, AlertCircle, Loader2, ExternalLink } from 'lucide-react'
import { useP2P } from '../p2p/useP2P'
import { formatFileSize } from '../data/FileItem'
import styles from './NasPages.module.css'

export default function DownloadsPage(): JSX.Element {
  const { desktopDownloads, clearDesktopDownloads } = useP2P()

  const active = desktopDownloads.filter((d) => d.status === 'downloading')
  const finished = desktopDownloads.filter((d) => d.status !== 'downloading')

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Downloads & Transfer Queue</h1>
          <span className={styles.subtitle}>
            End-to-end SHA-256 verified desktop P2P downloads ({active.length} active · {finished.length} completed/failed)
          </span>
        </div>
        <div className={styles.headerActions}>
          {finished.length > 0 && (
            <button type="button" className={styles.btn} onClick={clearDesktopDownloads}>
              <Trash2 size={13} /> Clear Finished
            </button>
          )}
        </div>
      </header>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <ArrowDownToLine size={15} color="var(--accent-blue)" />
            Active & Recent Transfers
          </span>
        </div>

        {desktopDownloads.length === 0 ? (
          <div className={styles.empty}>
            No P2P downloads queued yet. Connect to a remote Portable Cloud room and save files to monitor verified progress here.
          </div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>File Name</th>
                  <th>Size</th>
                  <th>Progress</th>
                  <th>Status</th>
                  <th>Time</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {desktopDownloads.map((dl) => (
                  <tr key={dl.id}>
                    <td>
                      <strong>{dl.name}</strong>
                    </td>
                    <td>{formatFileSize(String(dl.size))}</td>
                    <td style={{ minWidth: 140 }}>
                      <div className={styles.barTrack}>
                        <div className={styles.barFill} style={{ width: `${Math.round(dl.progress * 100)}%` }} />
                      </div>
                    </td>
                    <td>
                      {dl.status === 'downloading' ? (
                        <span className={`${styles.pill} ${styles.pillBlue}`}>
                          <Loader2 size={11} className="spinning" /> {Math.round(dl.progress * 100)}%
                        </span>
                      ) : dl.status === 'completed' ? (
                        <span className={`${styles.pill} ${styles.pillGreen}`}>
                          <CheckCircle2 size={11} /> SHA-256 Verified
                        </span>
                      ) : (
                        <span className={`${styles.pill} ${styles.pillRed}`} title={dl.error}>
                          <AlertCircle size={11} /> Failed
                        </span>
                      )}
                    </td>
                    <td className={styles.statMeta}>{new Date(dl.ts).toLocaleTimeString()}</td>
                    <td>
                      {dl.savedPath && (
                        <button
                          type="button"
                          className={styles.btn}
                          onClick={() => void window.p2pApi.viewerOpenDownloaded(dl.savedPath!)}
                        >
                          <ExternalLink size={12} /> Show in Folder
                        </button>
                      )}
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
