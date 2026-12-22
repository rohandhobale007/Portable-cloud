import { useEffect, useState } from 'react'
import { ArchiveRestore, Play, XCircle, Trash2, FolderPlus, RotateCcw, ShieldAlert, CheckCircle2 } from 'lucide-react'
import { useDevices } from '../context/useDevices'
import { useP2P } from '../p2p/useP2P'
import { formatFileSize } from '../data/FileItem'
import styles from './NasPages.module.css'

interface BackupJob {
  id: string
  name: string
  sourceDir: string
  destDir: string
  schedule: 'manual' | 'hourly' | 'daily'
  includePatterns: string[]
  excludePatterns: string[]
  createdAt: string
  lastRunAt?: string
  lastResult?: string
}

interface BackupHistoryEntry {
  id: string
  jobId: string
  jobName: string
  startedAt: string
  finishedAt: string
  durationMs: number
  filesCopied: number
  filesSkipped: number
  bytesCopied: number
  status: string
  errors: string[]
}

export default function BackupCenterPage(): JSX.Element {
  const { activeDevice } = useDevices()
  const { pushToast, appendActivity } = useP2P()

  const [jobs, setJobs] = useState<BackupJob[]>([])
  const [history, setHistory] = useState<BackupHistoryEntry[]>([])
  const [jobName, setJobName] = useState('Drive Backup')
  const [sourceDir, setSourceDir] = useState('')
  const [destDir, setDestDir] = useState('')
  const [schedule, setSchedule] = useState<'manual' | 'hourly' | 'daily'>('manual')
  const [excludeText, setExcludeText] = useState('*.tmp, node_modules')
  const [runningJobId, setRunningJobId] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ currentFile?: string; filesProcessed: number; totalFiles: number; bytesCopied: number; phase: string } | null>(null)

  const [restoreJob, setRestoreJob] = useState<BackupJob | null>(null)
  const [restoreFiles, setRestoreFiles] = useState<Array<{ relPath: string; size: number; modified: string }>>([])
  const [selectedRelPaths, setSelectedRelPaths] = useState<string[]>([])
  const [restoreDestDir, setRestoreDestDir] = useState('')
  const [restoreConflicts, setRestoreConflicts] = useState<string[]>([])

  const loadBackups = async (): Promise<void> => {
    const res = await window.nasApi?.listBackups().catch(() => {
      pushToast('Backup history could not be read.', 'error')
      return null
    })
    if (res) {
      setJobs(res.jobs || [])
      setHistory(res.history || [])
    }
  }

  useEffect(() => {
    void loadBackups()
    const unsub = window.nasApi?.onBackupProgress(p => {
      setRunningJobId(p.phase === 'done' ? null : p.jobId)
      setProgress(p.phase === 'done' ? null : p)
      if (p.phase === 'done') void loadBackups()
    })
    return () => unsub?.()
  }, [])

  useEffect(() => {
    if (!sourceDir && activeDevice && activeDevice.source !== 'remote') {
      setSourceDir(activeDevice.rootPath || activeDevice.id)
    }
  }, [activeDevice, sourceDir])

  const handleCreateJob = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    if (!sourceDir || !destDir || !window.nasApi?.createBackupJob) {
      pushToast('Choose both source and destination folders.', 'warning')
      return
    }
    try {
      await window.nasApi.createBackupJob({
        name: jobName,
        sourceDir,
        destDir,
        schedule,
        excludePatterns: excludeText.split(',').map((s) => s.trim()).filter(Boolean)
      })
      pushToast(`Created backup job "${jobName}".`, 'success')
      appendActivity('storage', `Created backup job "${jobName}"`, 'info')
      await loadBackups()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Failed to create backup job', 'error')
    }
  }

  const handleRunJob = async (job: BackupJob): Promise<void> => {
    if (!window.nasApi?.runBackupJob || runningJobId) return
    setRunningJobId(job.id)
    setProgress({ phase: 'scanning', filesProcessed: 0, totalFiles: 0, bytesCopied: 0 })
    appendActivity('storage', `Started incremental backup "${job.name}"`, 'info')
    try {
      const result = await window.nasApi.runBackupJob(job.id)
      pushToast(
        `Backup "${job.name}" finished (${result.status}): ${result.filesCopied} copied, ${result.filesSkipped} skipped.`,
        result.status === 'success' ? 'success' : 'warning'
      )
      appendActivity(
        'storage',
        `Backup "${job.name}" ${result.status} (${result.filesCopied} copied, ${result.filesSkipped} unchanged)`,
        result.status === 'success' ? 'success' : 'warning'
      )
      await loadBackups()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Backup failed', 'error')
    } finally {
      setRunningJobId(null)
      setProgress(null)
    }
  }

  const openRestoreModal = async (job: BackupJob): Promise<void> => {
    setRestoreJob(job)
    setRestoreDestDir(job.sourceDir)
    setSelectedRelPaths([])
    setRestoreConflicts([])
    setRestoreFiles([])
    try {
      setRestoreFiles((await window.nasApi?.listBackupFiles(job.destDir)) || [])
    } catch {
      setRestoreJob(null)
      pushToast('Reconnect the backup destination to restore files.', 'error')
    }
  }

  const runRestore = async (overwriteExisting: boolean): Promise<void> => {
    if (!restoreJob || !restoreDestDir || selectedRelPaths.length === 0 || !window.nasApi?.restoreBackupFiles) return
    const res = await window.nasApi.restoreBackupFiles({
      backupDir: restoreJob.destDir,
      relPaths: selectedRelPaths,
      restoreDestDir,
      overwriteExisting
    }).catch(() => {
      pushToast('Restore failed. Check that both folders are connected.', 'error')
      return null
    })
    if (!res) return
    if (res.errors.length) {
      pushToast(`Restored ${res.restored}. ${res.errors[0]}`, 'error')
      return
    }
    if (res.conflicts.length > 0 && !overwriteExisting) {
      setRestoreConflicts(res.conflicts)
      return
    }
    setRestoreConflicts([])
    setRestoreJob(null)
    pushToast(`Restored ${res.restored} SHA-256 verified file(s).`, 'success')
    appendActivity('storage', `Restored ${res.restored} file(s) from "${restoreJob.name}"`, 'success')
  }

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.titleBlock}>
          <h1 className={styles.title}>Backup Center</h1>
          <span className={styles.subtitle}>
            Scheduled jobs catch up once when Portable Cloud opens. Changed destination files are kept beside the new copy with a .previous suffix.
          </span>
        </div>
      </header>

      <div className={styles.noticeBanner}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
          <ShieldAlert size={16} color="var(--status-amber)" />
          <span>
            <strong>Sharing is NOT backup.</strong> Keep backups on a separate physical drive or destination folder — single-drive systems have no hardware redundancy.
          </span>
        </span>
      </div>

      {/* Create Backup Job */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>
            <ArchiveRestore size={15} color="var(--accent-blue)" />
            Create Backup Job
          </span>
        </div>
        <form onSubmit={(e) => void handleCreateJob(e)} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div className={styles.grid3}>
            <input className={styles.input} value={jobName} onChange={(e) => setJobName(e.target.value)} placeholder="Job Name" />
            <div style={{ display: 'flex', gap: 6 }}>
              <input className={styles.input} style={{ flex: 1 }} value={sourceDir} onChange={(e) => setSourceDir(e.target.value)} placeholder="Source (mounted drive)" />
              <button
                type="button"
                className={styles.btn}
                onClick={async () => {
                  const chosen = await window.deviceApi.pickFolder?.('Choose Backup Source Folder')
                  if (chosen) setSourceDir(chosen)
                }}
              >
                <FolderPlus size={13} />
              </button>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className={styles.input} style={{ flex: 1 }} value={destDir} onChange={(e) => setDestDir(e.target.value)} placeholder="Destination folder" />
              <button
                type="button"
                className={styles.btn}
                onClick={async () => {
                  const chosen = await window.deviceApi.pickFolder?.('Choose Backup Destination Folder')
                  if (chosen) setDestDir(chosen)
                }}
              >
                Browse
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <select className={styles.select} value={schedule} onChange={(e) => setSchedule(e.target.value as 'manual' | 'hourly' | 'daily')}>
              <option value="manual">Schedule: Manual</option>
              <option value="hourly">Schedule: Hourly (while app runs)</option>
              <option value="daily">Schedule: Daily (while app runs)</option>
            </select>
            <input
              className={styles.input}
              style={{ flex: 1, minWidth: 200 }}
              value={excludeText}
              onChange={(e) => setExcludeText(e.target.value)}
              placeholder="Exclude patterns (comma separated, e.g. *.tmp)"
            />
            <button type="submit" className={`${styles.btn} ${styles.btnPrimary}`}>
              Create Backup Job
            </button>
          </div>
        </form>
      </section>

      {runningJobId && progress && (
        <section className={styles.card}>
          <div className={styles.cardHeader}>
            <span className={styles.cardTitle}>Running Backup ({progress.phase})…</span>
            <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={() => void window.nasApi?.cancelBackupJob(runningJobId)}>
              <XCircle size={13} /> Cancel
            </button>
          </div>
          <div className={styles.statMeta}>
            {progress.filesProcessed} / {progress.totalFiles} files · {formatFileSize(String(progress.bytesCopied))} copied
            {progress.currentFile ? ` · ${progress.currentFile}` : ''}
          </div>
          <div className={styles.barTrack}>
            <div className={styles.barFill} style={{ width: `${progress.totalFiles > 0 ? Math.round((progress.filesProcessed / progress.totalFiles) * 100) : 10}%` }} />
          </div>
        </section>
      )}

      {/* Configured Jobs */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>Configured Jobs ({jobs.length})</span>
        </div>
        {jobs.length === 0 ? (
          <div className={styles.empty}>No backup jobs created yet.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {jobs.map((job) => (
              <div key={job.id} className={styles.listRow} style={{ flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{job.name}</div>
                  <div className={styles.statMeta}>
                    {job.sourceDir} → {job.destDir} · {job.schedule}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  {job.lastResult && (
                    <span className={`${styles.pill} ${job.lastResult === 'success' ? styles.pillGreen : styles.pillAmber}`}>
                      <CheckCircle2 size={11} /> {job.lastResult}
                    </span>
                  )}
                  <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={Boolean(runningJobId)} onClick={() => void handleRunJob(job)}>
                    <Play size={12} /> Run Now
                  </button>
                  <button type="button" className={styles.btn} onClick={() => void openRestoreModal(job)}>
                    <RotateCcw size={12} /> Restore
                  </button>
                  <button
                    type="button"
                    className={styles.btn}
                    onClick={() => void window.nasApi?.deleteBackupJob(job.id).then(loadBackups)}
                    aria-label="Delete backup job"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Execution History */}
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardTitle}>Execution History ({history.length})</span>
        </div>
        {history.length === 0 ? (
          <div className={styles.empty}>No backup runs executed yet.</div>
        ) : (
          <div className={styles.tableWrap}>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Finished</th>
                  <th>Copied</th>
                  <th>Skipped</th>
                  <th>Bytes</th>
                  <th>Duration</th>
                  <th>Result</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td><strong>{h.jobName}</strong></td>
                    <td className={styles.statMeta}>{new Date(h.finishedAt).toLocaleString()}</td>
                    <td>{h.filesCopied}</td>
                    <td>{h.filesSkipped}</td>
                    <td>{formatFileSize(String(h.bytesCopied))}</td>
                    <td className={styles.statMeta}>{(h.durationMs / 1000).toFixed(1)}s</td>
                    <td>
                      <span className={`${styles.pill} ${h.status === 'success' ? styles.pillGreen : h.status === 'partial' ? styles.pillAmber : styles.pillRed}`}>
                        {h.status}
                      </span>
                      {h.errors.length > 0 && <details><summary>Details</summary>{h.errors.map((error, i) => <div key={i}>{error}</div>)}</details>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Restore Modal */}
      {restoreJob && (
        <div
          onClick={() => setRestoreJob(null)}
          style={{ position: 'fixed', inset: 0, zIndex: 2100, background: 'var(--bg-overlay)', display: 'grid', placeItems: 'center', padding: 24 }}
        >
          <div onClick={(e) => e.stopPropagation()} className={styles.card} style={{ width: 'min(640px, 94vw)', maxHeight: '82vh', overflow: 'hidden' }}>
            <div className={styles.cardHeader}>
              <span className={styles.cardTitle}>Restore from "{restoreJob.name}"</span>
              <button type="button" className={styles.btn} onClick={() => setRestoreJob(null)}>Close</button>
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <input className={styles.input} style={{ flex: 1 }} value={restoreDestDir} onChange={(e) => setRestoreDestDir(e.target.value)} />
              <button
                type="button"
                className={styles.btn}
                onClick={async () => {
                  const chosen = await window.deviceApi.pickFolder?.('Choose Restore Destination')
                  if (chosen) setRestoreDestDir(chosen)
                }}
              >
                Choose Target
              </button>
            </div>
            <div style={{ maxHeight: 280, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {restoreFiles.map((f) => {
                const checked = selectedRelPaths.includes(f.relPath)
                return (
                  <label key={f.relPath} className={styles.listRow} style={{ cursor: 'pointer' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedRelPaths((prev) => (checked ? prev.filter((x) => x !== f.relPath) : [...prev, f.relPath]))
                        }
                      />
                      {f.relPath}
                    </span>
                    <span className={styles.statMeta}>{formatFileSize(String(f.size))}</span>
                  </label>
                )
              })}
              {restoreFiles.length === 0 && <div className={styles.empty}>Backup directory is empty.</div>}
            </div>
            {restoreConflicts.length > 0 && (
              <div className={styles.noticeBanner}>
                <span>{restoreConflicts.length} file(s) already exist at destination. Overwrite?</span>
                <button type="button" className={`${styles.btn} ${styles.btnDanger}`} onClick={() => void runRestore(true)}>
                  Confirm Overwrite
                </button>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={selectedRelPaths.length === 0} onClick={() => void runRestore(false)}>
                Restore Selected ({selectedRelPaths.length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
